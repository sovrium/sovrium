/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { designSystemBundleManifestSchema } from '@/domain/models/api/admin/design-system'
import {
  formatColorValue,
  type DtcgColorValue,
} from '@/domain/models/app/design/token-value-dtcg-service'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { instantOf } from '@/specs/fixtures/settled-values'
import { ZIP_PATH, downloadBundle, isText, readZip, sha256Of } from './_bundle'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the Design System export surfaces
 *
 * User Story: US-ADMIN-DESIGN-SYSTEM-EXPORT
 *
 * Two projections of ONE generator, `buildDesignSystem(app)`:
 *
 *   GET /api/admin/design-system.json — a W3C DTCG 2025.10 token document
 *   GET /api/admin/design-system.md   — an llms.txt-shaped markdown brief
 *
 * A single generator is the point. Three surfaces (these two plus the CLI)
 * projecting from one source is what makes it impossible for them to disagree
 * about what the app's design system IS.
 *
 * ─── THE FORMAT IS THE PUBLISHED DRAFT'S --
 *
 * DTCG 2025.10 defines a colour `$value` as an OBJECT
 * (`{colorSpace, components, alpha?, hex?}`), NOT the bare `"#6b7f5e"` string
 * many token files use. A document that carries the bare string looks like DTCG and
 * fails every conformant consumer.
 *
 * Likewise `dimension` and `duration` are `{value, unit}` objects with closed
 * unit sets (`px|rem`, `ms|s`), and token names MUST NOT contain `$`, `{`, `}`
 * or `.`.
 *
 * ─── ONE DELIBERATE DEVIATION FROM llms.txt ─────────────────────────────────
 *
 * llms.txt specifies H2 sections containing "file lists" of URL links. This
 * export is not a directory — it is the content itself, written to be pasted
 * into an agent's context. So it takes the llms.txt SHAPE (H1, blockquote
 * summary, flat H2 sections, high density, no chrome) and not its link
 * semantics. `API-ADMIN-DESIGN-SYSTEM-010` asserts the shape and deliberately
 * does not assert link lists.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Design System Admin' }

const JSON_PATH = '/api/admin/design-system.json'
const MARKDOWN_PATH = '/api/admin/design-system.md'

/**
 * The reserved name the catalogue's fixture is bindable under.
 *
 * `API-ADMIN-DESIGN-SYSTEM-021` requires it: `record-picker` and `comments` can bind a
 * table and nothing else, so the fixture needs an address in that vocabulary. The name
 * is feature-prefixed so it cannot shadow an operator's own table — the console must
 * not become reachable by declaring a table that happens to be called the right thing.
 */
const SPECIMEN_TABLE = 'design_system_specimens'

/**
 * A page small enough to be one page under BOTH transports.
 *
 * The two page differently on purpose — the endpoint caps with `?rows=`, the
 * records API windows with `limit`/`offset` — so comparing their whole outputs
 * would compare their paging rather than their content. Asking each for the
 * same small page compares the rows, which is the half that must not diverge.
 */
const SPECIMEN_PAGE = 3

/** The fixture graph's path (API-ADMIN-DESIGN-SYSTEM-023). */
const SPECIMEN_GRAPH_PATH = '/api/admin/design-system/specimen-graph'

/** A `lat,lng` place, read the way a map reads a text location. */
const placeOf = (value: unknown): { readonly lat: number; readonly lng: number } | undefined => {
  if (typeof value !== 'string') return undefined
  const [lat, lng] = value.split(',').map((part) => Number(part.trim()))
  return Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat: lat ?? Number.NaN, lng: lng ?? Number.NaN }
    : undefined
}

/** How deep a row sits under its roots, or `-1` when its parents loop. */
const depthOf = (id: string, parentOf: ReadonlyMap<string, string>): number => {
  const seen = new Set<string>()
  let current: string | undefined = id
  let depth = 1
  while (current !== undefined && parentOf.has(current)) {
    if (seen.has(current)) return -1
    seen.add(current)
    current = parentOf.get(current)
    depth += 1
  }
  return depth
}

/**
 * Asserts the fixture rows carry a place on every row and a parent on every
 * row but the roots, forming a loop-free forest at least three levels deep.
 */
const expectRowsPlacedAndNested = (rows: readonly Record<string, unknown>[]): void => {
  const ids = new Set(rows.map((row) => String(row['id'])))
  const places = rows.map((row) => placeOf(row['location']))
  for (const [index, place] of places.entries()) {
    const where = `row ${String(rows[index]?.['id'])}`
    expect(place, `${where} has no lat,lng location`).toBeDefined()
    expect(Math.abs(place?.lat ?? 999), `${where} latitude is off the globe`).toBeLessThanOrEqual(
      90
    )
    expect(Math.abs(place?.lng ?? 999), `${where} longitude is off the globe`).toBeLessThanOrEqual(
      180
    )
  }
  expect(
    new Set(places.map((place) => `${String(place?.lat)},${String(place?.lng)}`)).size,
    'two rows share a pin'
  ).toBe(rows.length)

  const parentOf = new Map(
    rows
      .filter((row) => row['parentId'] !== undefined)
      .map((row) => [String(row['id']), String(row['parentId'])] as const)
  )
  const roots = rows.filter((row) => row['parentId'] === undefined)
  expect(roots.length, 'the fixture has no root').toBeGreaterThan(0)
  expect(parentOf.size, 'no row nests under another').toBeGreaterThan(0)
  for (const [child, parent] of parentOf) {
    expect(ids.has(parent), `row ${child} nests under ${parent}, which is no row`).toBe(true)
    expect(parent, `row ${child} nests under itself`).not.toBe(child)
  }
  const depths = rows.map((row) => depthOf(String(row['id']), parentOf))
  expect(depths, 'the parents loop').not.toContain(-1)
  expect(Math.max(...depths), 'the nesting is shallower than three levels').toBeGreaterThanOrEqual(
    3
  )
}

/** The fixture graph, as the endpoint answers it. */
interface SpecimenGraphBody {
  readonly nodes: readonly { readonly id: string; readonly kind: string; readonly label: string }[]
  readonly edges: readonly {
    readonly id: string
    readonly from: string
    readonly to: string
    readonly kind: string
    readonly ops?: string
  }[]
}

/**
 * Asserts the fixture graph holds people, teams and projects joined by the
 * three edge kinds, every edge naming two of its nodes and every access edge
 * carrying its letters.
 */
const expectSpecimenGraphShape = (graph: SpecimenGraphBody, rowNames: readonly string[]): void => {
  expect(new Set(graph.nodes.map((node) => node.kind))).toEqual(
    new Set(['person', 'team', 'project'])
  )
  expect(new Set(graph.edges.map((edge) => edge.kind))).toEqual(
    new Set(['member', 'owns', 'access'])
  )
  const ids = new Set(graph.nodes.map((node) => node.id))
  for (const edge of graph.edges) {
    expect(ids.has(edge.from), `edge ${edge.id} starts at no node`).toBe(true)
    expect(ids.has(edge.to), `edge ${edge.id} ends at no node`).toBe(true)
  }
  for (const edge of graph.edges.filter((candidate) => candidate.kind === 'access')) {
    expect(edge.ops ?? '', `access edge ${edge.id} carries no letters`).toMatch(/^[RCUDWAI]+$/)
  }
  for (const person of graph.nodes.filter((node) => node.kind === 'person')) {
    expect(rowNames, `${person.label} is not a specimen person`).toContain(person.label)
  }
}

/** The DTCG-recommended reverse-domain key the Sovrium guidance layer rides under. */
const EXTENSION_KEY = 'com.sovrium.design-system'

/**
 * Every type the registry publishes — DERIVED, so a type added to the domain is
 * one the catalogue is expected to carry on the next run. A copied list of names would
 * go stale silently, which is the failure the catalogue itself exists to prevent for
 * its consumers.
 */
const ALL_CATALOGUED_TYPES: readonly string[] = CATALOG_COMPONENT_CATEGORIES.flatMap((category) =>
  catalogedTypesOf(category)
)

/** The accent the fidelity specs follow end to end. Chromatic, so no platform default can produce it. */
const SIGNATURE_HEX = '#6b7f5e'

/**
 * A declared easing curve and the duration declared beside it.
 *
 * The DURATION is the positive control for `API-ADMIN-DESIGN-SYSTEM-014`, and
 * it is not decoration. `theme.animations` is one config object with two
 * sub-records; the generator reads `duration` (`durationTokensOf`) and `easing`. A spec
 * about the easing alone would pass identically against a build that dropped the whole
 * `animations` key, so it first proves `animations` IS read.
 *
 * The value is a `cubic-bezier(...)`, which DTCG's four-number `cubicBezier` carries.
 */
const DECLARED_DURATION = '240ms'
const DECLARED_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)'

/**
 * A declared curve DTCG cannot carry.
 *
 * A parseable curve lands in the `easing` token group. A CSS keyword has no four-number
 * form at all, so it is recorded under `unmappable`: the export RECORDS what it cannot
 * express.
 */
const UNPARSEABLE_EASING = 'ease-in-out'

/**
 * The path an unmappable `theme.animations.easing` entry has to land under.
 *
 * `atPath` prefixes every unmappable entry with the CONFIG PATH it was
 * declared at — `design.elevation.md`, `design.darkColors.primary`.
 * An easing recorded under a bare `smooth` would collide with any other token
 * of that name and would not tell its author where to go and delete it.
 */
const EASING_UNMAPPABLE_PATH = 'design.motion.easings.stepped'

/**
 * The font families the runtime ships.
 *
 * There is no serif family (ADR-024 A2): the runtime paints none, so the export
 * publishes none.
 */
const SHIPPED_FONT_FAMILIES = ['sans', 'mono'] as const

/**
 * The first name in a serif stack the engine does not ship — distinctive enough that finding it is
 * never a coincidence.
 */
const WITHDRAWN_SERIF_FACE = 'Source Serif'

/**
 * A fully-declared design system across the `design` token keys.
 *
 * Carries a deliberately INERT `typeScale.families.body.lineHeight` (DEC-086)
 * and two deliberately UNMAPPABLE values — an `elevation` box-shadow and an
 * easing keyword — so the two honesty specs have something real to assert on.
 *
 * A spacing step is a length, so a `clamp(...)` there is refused at DECODE rather than
 * reported at export (DEC-128).
 */
const buildFullDesignApp = () => ({
  name: 'design-system-export-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  env: [{ key: 'STRIPE_KEY', description: 'Payment provider key', required: false }],
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
  components: [
    {
      name: 'section-header',
      type: 'container' as const,
      guidance: { usage: 'A titled band introducing a page section.' },
      children: [{ type: 'text' as const, element: 'h2' as const, content: '$title' }],
    },
  ],
  design: {
    colors: { signature: SIGNATURE_HEX, 'signature-fg': '#4a5c3f' },
    spacing: { section: '4rem' },
    typeScale: { families: { body: { family: 'Inter', lineHeight: '1.9' } } },
    elevation: { md: '0 4px 6px -1px rgb(0 0 0 / 0.1)' },
    motion: {
      durations: { swift: DECLARED_DURATION },
      easings: { smooth: DECLARED_EASING, stepped: UNPARSEABLE_EASING },
    },
    principles: ['Restraint over ornament', 'Colour is spent on error, and nowhere else'],
    voice: {
      personality: ['warm', 'direct', 'never condescending'],
      pronoun: 'tu',
      prefer: ['Lead a CTA with its verb.'],
      avoid: ['No exclamation marks in product chrome.'],
      tone: {
        empty: 'Say what this is, then the one next action.',
        error: 'State the constraint, then offer two ways forward. Never accuse.',
        destructive: 'Name what is deleted, how many, and whether it is reversible.',
      },
    },
    colorRoles: { signature: { usage: 'One accent per viewport.', pairsWith: 'signature-fg' } },
    /**
     * Two zones, one of which departs from the base voice.
     *
     * Both projections of the generator carry them (`API-ADMIN-DESIGN-SYSTEM-012`), so
     * the two agree about what this app's design system IS.
     *
     * The `/docs/*` entry overrides `prefer` and leaves `avoid` alone, so the markdown
     * has to carry a PER-FIELD override rather than a whole-object replacement.
     */
    zones: [
      { pattern: '/*', zone: 'marketing' },
      {
        pattern: '/docs/*',
        zone: 'documentation',
        voice: {
          prefer: ['Imperative for steps; a manual that sells has stopped being a manual.'],
        },
      },
    ],
  },
})

/** The same palette, and nothing else — the minimum a design system can be. */
const buildPaletteOnlyApp = () => ({
  name: 'design-system-palette-only-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: { colors: { signature: SIGNATURE_HEX } },
})

/** An app declaring NOTHING about design — the common case, and the interesting one. */
const buildBareApp = () => ({
  name: 'design-system-bare-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
})

/** The bundle paths (`US-CLI-DESIGN-SYSTEM-BUNDLE`, served). */
const BUNDLE_PATH = '/api/admin/design-system/bundle'
const BUNDLE_FILE_PATH = '/api/admin/design-system/bundle/file'
const CSS_PATH = '/api/admin/design-system.css'
const BUNDLE_PATHS = [ZIP_PATH, BUNDLE_PATH, `${BUNDLE_FILE_PATH}?path=css/theme.css`, CSS_PATH]

/** The dark background the dark-mode specs follow. Chromatic, so no inherited value can produce it. */
const DARK_BACKGROUND = '#0b0b0c'
const DARK_SIGNATURE = '#a3b899'

/** The fully-declared design system, with a dark palette declared over it. */
const buildDarkDesignApp = () => {
  const app = buildFullDesignApp()
  return {
    ...app,
    name: 'design-system-dark-export-app',
    design: {
      ...app.design,
      darkColors: { background: DARK_BACKGROUND, signature: DARK_SIGNATURE },
    },
  }
}

/** A token document's colour group, keyed by token name. */
type ColourGroup = Record<string, { readonly $value: { readonly hex?: string } }>

/** The same group read with its full DTCG colour value, for formatting a brief cell. */
type ColourValueGroup = Record<string, { readonly $value: DtcgColorValue }>

/**
 * The rows of the brief's "Colour tokens" table, keyed by token, with the two
 * value cells read by POSITION under the `Token | Light | Dark | …` header.
 * Answers an empty map when the section or that header is absent, so a brief
 * still on the one-value table fails on the header assertion rather than here.
 */
const colourTableRows = (
  brief: string
): ReadonlyMap<string, { readonly light: string; readonly dark: string }> => {
  const lines = brief.split('\n')
  const start = lines.indexOf('## Colour tokens')
  if (start === -1) return new Map()
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  const table = lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((line) => line.startsWith('|'))
  if (table[0] !== '| Token | Light | Dark | Usage | Pairs with |') return new Map()
  return new Map(
    table.slice(2).map((row) => {
      const cells = row
        .slice(1, -1)
        .split(' | ')
        .map((value) => value.trim())
      return [cells[0] ?? '', { light: cells[1] ?? '', dark: cells[2] ?? '' }] as const
    })
  )
}

/** The flat `selector { declarations }` blocks of a stylesheet, nested at-rules unwrapped. */
const cssBlocks = (css: string): readonly { readonly selector: string; readonly body: string }[] =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: (match[1] ?? '').trim(),
    body: match[2] ?? '',
  }))

/** Parse a JSON export response, failing loudly if it is not 200 JSON. */
const readDocument = async (response: APIResponse): Promise<Record<string, never>> => {
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/json')
  return (await response.json()) as Record<string, never>
}

/**
 * An app whose colours reach dark three different ways: a light brand
 * `primary` the dark cascade keeps, a light `background` the platform repaints
 * in dark, and a `muted` declared only in `darkColors`.
 */
const buildDarkCascadeApp = () => ({
  name: 'design-system-dark-cascade-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { primary: '#7c3aed', background: '#fbfaf7' },
    darkColors: { muted: '#1f2a1d' },
  },
})

/** One row of `?flat=1`, as the console's palette table reads it. */
interface FlatTokenRow {
  readonly path: string
  readonly inherited: boolean
  readonly overridden: boolean
}

/** The colour rows of a `?flat=1` answer, keyed by path. */
const readFlatColourRows = async (
  pending: Promise<APIResponse>
): Promise<ReadonlyMap<string, FlatTokenRow>> => {
  const response = await pending
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as { readonly items: readonly FlatTokenRow[] }
  return new Map(
    items.filter((row) => row.path.startsWith('color.')).map((row) => [row.path, row] as const)
  )
}

/** The id of the signed-in caller. */
const sessionUserId = async (request: APIRequestContext): Promise<string> => {
  const session = (await (await request.get('/api/auth/get-session')).json()) as {
    readonly user: { readonly id: string }
  }
  return session.user.id
}

/** The design read events attributed to one caller, as the audit log lists them. */
const designReadsOf = async (
  request: APIRequestContext,
  actorId: string
): Promise<readonly { readonly action: string; readonly transport: string }[]> => {
  const response = await request.get(
    `/api/admin/audit-log?actorId=${encodeURIComponent(actorId)}&limit=200`
  )
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as {
    readonly items: readonly {
      readonly action: string
      readonly transport: string
      readonly actor: { readonly id: string | null }
    }[]
  }
  return items.filter(
    (entry) => entry.actor.id === actorId && entry.action === 'config.design.queried'
  )
}

test.describe('US-ADMIN-DESIGN-SYSTEM-EXPORT: one generator, two projections', () => {
  test(
    'API-ADMIN-DESIGN-SYSTEM-001: should produce a COMPLETE design system for an app declaring no design at all',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with no `design` block and no `theme` block.
      //
      // THIS IS THE MOST INTERESTING CASE, not the degenerate one. Per ADR-024
      // D2 the shipped default IS "the opinion every downstream Sovrium app
      // inherits" — the app inherited `V1_TOKEN_LAYER`, so it HAS a design
      // system and its author needs to see it. An empty export here is a
      // defect, not a faithful reflection of an empty config.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: It describes a real design system, not an empty shell
      const colors = document['color'] as unknown as Record<string, unknown>
      expect(Object.keys(colors).length).toBeGreaterThan(0)

      // AND: The inherited role tokens are the ones present — `background` and
      // `foreground` are v1 roles every app gets for free, so their presence
      // is what distinguishes "inherited the default system" from "emitted an
      // empty object because the config was empty".
      expect(Object.keys(colors)).toContain('background')
      expect(Object.keys(colors)).toContain('foreground')

      // AND: The document still carries the Sovrium extension namespace, even
      // with nothing authored to put in it
      expect(document['$extensions']).toHaveProperty([EXTENSION_KEY])
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-002: should read a palette-only design, exporting the declared accent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a palette and nothing else — the smallest
      // design a config can carry, and the one an author reaches first. The
      // export must not need the rest of the key to produce a colour row.
      await startServerWithSchema(buildPaletteOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: The declared accent is present, with its declared value
      const colors = document['color'] as unknown as Record<string, { $value: { hex?: string } }>
      expect(colors['signature']).toBeDefined()
      expect(colors['signature']?.$value.hex).toBe(SIGNATURE_HEX)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-003: should emit DTCG 2025.10 value shapes, not the legacy string forms',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a colour, a spacing step and a font
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: A colour token's `$value` is an OBJECT with the required
      // `colorSpace` + `components` pair — never the bare hex string.
      const colour = (document['color'] as unknown as Record<string, Record<string, unknown>>)[
        'signature'
      ]
      expect(colour?.['$type']).toBe('color')
      expect(typeof colour?.['$value']).toBe('object')
      const colourValue = colour?.['$value'] as { colorSpace?: string; components?: number[] }
      expect(colourValue.colorSpace).toBeTruthy()
      expect(Array.isArray(colourValue.components)).toBe(true)

      // AND: A dimension is `{value, unit}` with a DTCG-legal unit, never a
      // raw CSS string
      const spacing = (document['spacing'] as unknown as Record<string, Record<string, unknown>>)[
        'section'
      ]
      expect(spacing?.['$type']).toBe('dimension')
      expect(spacing?.['$value']).toEqual({ value: 4, unit: 'rem' })

      // AND: Every token and group name is DTCG-legal — no `$`, `{`, `}` or `.`
      const tokenNames = ['color', 'spacing', 'radius', 'breakpoint', 'font', 'duration'].flatMap(
        (group) => Object.keys((document[group] ?? {}) as unknown as Record<string, unknown>)
      )
      expect(tokenNames.length).toBeGreaterThan(0)
      for (const name of tokenNames) {
        expect(name).not.toMatch(/[${}.]/)
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-004: should round-trip a declared token value into the export',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring `signature: '#6b7f5e'`
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: The declared value survives verbatim in the standard `hex` field.
      //
      // THIS IS THE ASSERTION THAT STOPS THE GENERATOR AND THE RENDERER
      // DRIFTING APART. If the export ever describes a value the app does not
      // actually paint, an agent handed this file builds off-brand and is
      // right to, because the file said so.
      const colours = document['color'] as unknown as Record<string, { $value: { hex?: string } }>
      expect(colours['signature']?.$value.hex).toBe(SIGNATURE_HEX)
      expect(colours['signature-fg']?.$value.hex).toBe('#4a5c3f')
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-005: should carry principles, voice and usage rules in the `$extensions` namespace',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a full guidance layer
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: The guidance rides under the DTCG-recommended reverse-domain
      // key. DTCG requires tools to PRESERVE extension data they do not
      // understand, which is exactly the contract that lets Sovrium's voice
      // layer travel inside a standard token document without corrupting it.
      const extension = (
        document['$extensions'] as unknown as Record<string, Record<string, unknown>>
      )[EXTENSION_KEY]
      expect(extension).toBeDefined()
      expect(extension?.['principles']).toEqual([
        'Restraint over ornament',
        'Colour is spent on error, and nowhere else',
      ])

      const voice = extension?.['voice'] as { pronoun?: string; tone?: Record<string, string> }
      expect(voice.pronoun).toBe('tu')
      expect(voice.tone?.['destructive']).toContain('reversible')

      const colorRoles = extension?.['colorRoles'] as Record<string, { pairsWith?: string }>
      expect(colorRoles['signature']?.pairsWith).toBe('signature-fg')

      const components = extension?.['components'] as Record<string, { usage?: string }>
      expect(components['section-header']?.usage).toContain('titled band')
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-006: should keep declared-but-inert values OUT of the token tree and record them as inert',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring `families.body.lineHeight: '1.9'`, which
      // validates and then reaches nothing (DEC-086), and an `elevation`
      // box-shadow, which has no DTCG shadow form v1 can emit.
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: Neither appears in the token tree.
      //
      // AN AGENT HANDED THIS FILE WILL OBEY IT. A value the renderer discards,
      // emitted as a live token, is a instruction to build something that will
      // not happen — which is worse than saying nothing.
      const fonts = document['font'] as unknown as Record<string, Record<string, unknown>>
      expect(JSON.stringify(fonts)).not.toContain('1.9')

      const spacing = document['spacing'] as unknown as Record<string, unknown>
      expect(Object.keys(spacing)).toContain('section')

      // AND: The author's declaration is not silently swallowed either — it is
      // recorded as inert, WITH the reason, so they can stop maintaining it.
      const extension = (
        document['$extensions'] as unknown as Record<string, Record<string, unknown>>
      )[EXTENSION_KEY]
      const inert = (extension?.['inert'] ?? []) as {
        path: string
        declared: string
        reason: string
      }[]
      const lineHeightEntry = inert.find((entry) => entry.path.endsWith('lineHeight'))
      expect(lineHeightEntry).toBeDefined()
      expect(lineHeightEntry?.declared).toBe('1.9')
      expect(lineHeightEntry?.reason.length).toBeGreaterThan(0)

      // AND: The unmappable value keeps its raw text somewhere honest
      const unmappable = (extension?.['unmappable'] ?? {}) as Record<string, string>

      // Shadows are the bucket's remaining spacing-side example — DTCG `shadow` requires a
      // decomposed `{color, offsetX, offsetY, blur, spread}` that a raw CSS
      // `box-shadow` string cannot be parsed back into reliably, so v1 emits
      // no shadow group rather than a malformed one.
      expect(document['shadow']).toBeUndefined()
      expect(JSON.stringify(unmappable)).toContain('0 4px 6px')
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-007: should never contain an env VALUE or any table data',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring an env var and a table, with a real record in it
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Confidential Contact Name' },
      })

      // WHEN: Both exports are fetched
      const jsonBody = await (await page.request.get(JSON_PATH)).text()
      const markdownBody = await (await page.request.get(MARKDOWN_PATH)).text()

      // THEN: Neither carries a resolved env value.
      //
      // `app.env[]` declares NAMES. Resolving one here would re-implement
      // `/_admin/env` without A1's redaction condition — which A1 itself
      // defines as an unauthorised surface. The projection reads `design.*`
      // and `theme.*`, and that bound is what makes this file safe to paste
      // into an agent's context.
      for (const body of [jsonBody, markdownBody]) {
        expect(body).not.toContain('STRIPE_KEY')
        expect(body).not.toContain('sk_live')
        expect(body).not.toContain('Confidential Contact Name')
      }

      // AND: The positive control — both DO carry the design system, so the
      // absences above cannot be satisfied by an empty or failed response.
      expect(jsonBody).toContain(SIGNATURE_HEX)
      expect(markdownBody.length).toBeGreaterThan(0)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-008: should answer anonymous and non-admin callers with 404, never 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: An app with the export mounted behind `requireAdminTier`
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })

      // THE POSITIVE CONTROL FIRST, and it is load-bearing here. A 404 for "this route
      // does not exist" is byte-identical to a 404 for "you may not have this" — that
      // indistinguishability is the WHOLE POINT of the anti-enumeration rule, and it
      // means the assertions below pass trivially against a server that never mounted
      // the route at all. Proving an admin gets 200 on the same path is what turns the
      // 404s from a tautology into a statement about authorisation.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.get(JSON_PATH)).status()).toBe(200)
      expect((await page.request.get(MARKDOWN_PATH)).status()).toBe(200)
      await signOut()

      // WHEN: An anonymous caller requests either export
      // THEN: 404 — a 401 or 403 would confirm the route exists, which is the
      // enumeration this standing rule (S1) exists to prevent.
      expect((await page.request.get(JSON_PATH)).status()).toBe(404)
      expect((await page.request.get(MARKDOWN_PATH)).status()).toBe(404)

      // WHEN: A signed-in MEMBER (not admin) requests them
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })

      // THEN: Still 404 — indistinguishable from "no such route"
      expect((await page.request.get(JSON_PATH)).status()).toBe(404)
      expect((await page.request.get(MARKDOWN_PATH)).status()).toBe(404)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-009: should expose NO write route on either export path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in — the MOST privileged caller, so a 404 here
      // means the route does not exist rather than that the caller was refused
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: The read route works for this caller — the positive control that
      // makes every absence below mean "no write route" instead of "no route".
      expect((await page.request.get(JSON_PATH)).status()).toBe(200)

      // WHEN/THEN: No mutating verb is answered on either path.
      //
      // A2 forbids an export-then-reimport round trip: the export is a
      // PROJECTION of the config, and accepting one back would make the
      // console a config editor, which is the line ADR-022 draws. There is no
      // import route to test, so this asserts the absence directly rather than
      // trusting that no schema implies no handler.
      for (const path of [JSON_PATH, MARKDOWN_PATH]) {
        for (const status of [
          (await page.request.post(path, { data: {} })).status(),
          (await page.request.put(path, { data: {} })).status(),
          (await page.request.patch(path, { data: {} })).status(),
        ]) {
          expect([404, 405]).toContain(status)
        }
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-010: should serve the markdown export in llms.txt shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a full design system
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The markdown export is fetched
      const response = await page.request.get(MARKDOWN_PATH)
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/markdown')
      const body = await response.text()
      const lines = body.split('\n').filter((line) => line.trim().length > 0)

      // THEN: It opens with a single H1 naming the project — the one element
      // llms.txt makes mandatory
      expect(lines[0]).toMatch(/^# \S/)
      expect(lines[0]).toContain('design-system-export-app')
      expect(body.match(/^# /gm)?.length).toBe(1)

      // AND: A blockquote summary follows it, carrying the context needed to
      // read the rest
      expect(lines[1]).toMatch(/^> \S/)

      // AND: The body is FLAT H2 sections — no H3+ nesting, because this file
      // is written to be pasted into a context window, and depth costs tokens
      // without adding retrievability
      expect(body.match(/^## /gm)?.length).toBeGreaterThan(1)
      expect(body).not.toMatch(/^#{3,} /m)

      // AND: No chrome — no HTML, no frontmatter, no navigation furniture
      expect(body).not.toContain('<')
      expect(body.startsWith('---')).toBe(false)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-011: should write the voice layer and the tokens into the markdown brief',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a full design system
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The markdown export is fetched
      const body = await (await page.request.get(MARKDOWN_PATH)).text()

      // THEN: The rules an agent must OBEY are present as prose it can follow.
      //
      // This is the whole point of the markdown projection: the JSON is for
      // tools, this is for a model. A token table with no voice section would
      // leave an agent able to pick the right hex and still write off-brand
      // copy — which is what `design.voice` is for.
      expect(body).toContain('Restraint over ornament')
      expect(body).toContain('No exclamation marks in product chrome.')
      expect(body).toContain('State the constraint, then offer two ways forward.')
      expect(body).toContain('One accent per viewport.')

      // AND: The tokens are there too, with their real values
      expect(body).toContain(SIGNATURE_HEX)

      // AND: The inert declaration is reported as inert rather than as a token
      // an agent should use
      expect(body).toMatch(/lineHeight/)
      expect(body.toLowerCase()).toMatch(/inert|no effect|not applied|discarded/)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-012: should render the zone map in the markdown brief, as the JSON already does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring two zones, one of which departs from the base
      // voice
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: the JSON carries them.
      //
      // This is what makes the assertion below a PARITY claim: `projectGuidance` emits
      // `zones` into `$extensions` and `sovriumDesignExtensionSchema` types it, so the
      // markdown face of the same generator has to say them too.
      const document = await readDocument(await page.request.get(JSON_PATH))
      const extension = (
        document['$extensions'] as unknown as Record<string, Record<string, unknown>>
      )[EXTENSION_KEY]
      const zones = extension?.['zones'] as ReadonlyArray<{
        pattern?: string
        zone?: string
      }>
      expect(zones).toHaveLength(2)
      expect(zones.map((entry) => entry.pattern)).toContain('/docs/*')

      // WHEN: The markdown brief is fetched
      const body = await (await page.request.get(MARKDOWN_PATH)).text()

      // THEN: Every zone is in it, with the two facts a reader acts on — WHERE
      // it applies, and which zone it is.
      //
      // The markdown is the projection an AI is handed. An agent that never
      // learns that `/docs/*` is the documentation zone writes the same copy
      // across an app that deliberately speaks in two registers.
      for (const zone of zones) {
        expect(body, `markdown omits zone ${zone.pattern}`).toContain(zone.pattern ?? '')
        expect(body).toContain(zone.zone ?? '')
      }

      // AND: The per-field voice override travels with its zone. A zone map
      // that named the patterns and dropped the overrides would satisfy the
      // loop above while losing the only reason a writer looks up a zone.
      expect(body).toContain('Imperative for steps')

      // AND: It is a flat H2 section like every other, because
      // `API-ADMIN-DESIGN-SYSTEM-010` bounds the whole document to that shape
      // and a new section must not be the one that breaks it
      expect(body).toMatch(/^## .*[Zz]one/m)
      expect(body).not.toMatch(/^#{3,} /m)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-013: should publish, for an app declaring no font, only the families the runtime ships, with no inherited serif',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A bare app, so the `font` group is the INHERITED layer and
      // nothing else. An app declaring its own faces would mix the two and the
      // count below would be about the fixture rather than about the platform.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THEN: The font group is exactly the two families the engine can paint.
      //
      // THIS IS THE SAME CLASS OF DEFECT AS THE INERT `lineHeight`, one level
      // up. `API-ADMIN-DESIGN-SYSTEM-006` keeps a value the renderer discards
      // out of the tree; this keeps a whole FAMILY the runtime never emits out
      // of it. The engine ships no serif face (ADR-024 A2), so an agent handed a
      // document naming `serif` would set headings in a face the app cannot serve — and
      // would be right to, because the file said so.
      const fonts = document['font'] as unknown as Record<string, unknown>
      expect(Object.keys(fonts).sort()).toEqual([...SHIPPED_FONT_FAMILIES].sort())

      // AND — THE POSITIVE CONTROL. `sans` proves the inherited layer reached
      // the document at all; without it, an export that emitted an EMPTY font
      // group would satisfy "no serif" and every assertion below it.
      expect(fonts['sans']).toBeDefined()
      expect(fonts['serif']).toBeUndefined()

      // AND: That face is absent from the document ENTIRELY, not merely as a key. A
      // `Source Serif 4` inside the `sans` fallback chain would pass the assertions
      // above while still instructing an agent to reach for a font that is not there.
      expect(JSON.stringify(fonts)).not.toContain(WITHDRAWN_SERIF_FACE)

      // AND: The markdown projection agrees. The `.md` is the face an AGENT is
      // handed, `fontSection` renders one row per `document.font` entry, and
      // one generator whose two projections disagree about which families exist
      // defeats the reason there is one generator.
      const brief = await (await page.request.get(MARKDOWN_PATH)).text()
      expect(brief).toContain('Geist')
      expect(brief).not.toContain(WITHDRAWN_SERIF_FACE)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-014: should send both halves of `animations` to their own homes, still recording the curve it cannot express',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring BOTH halves of `theme.animations` — a duration
      // and an easing curve — each of which validates against AppSchema.
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))

      // THE POSITIVE CONTROL, READ FIRST: the declared DURATION is in the token
      // tree. `theme.animations` is one object and the generator reads exactly
      // one of its sub-records, so this is what makes the assertion below a
      // claim about the easing half specifically rather than about a config key
      // the export never opens.
      const durations = document['duration'] as unknown as Record<
        string,
        { $value?: { value?: number; unit?: string } }
      >
      expect(durations['swift']?.$value).toEqual({ value: 240, unit: 'ms' })

      // AND: The PARSEABLE curve is a token of the `easing` group, because
      // `cubic-bezier(x1, y1, x2, y2)` maps exactly onto DTCG's four-number
      // `cubicBezier` value.
      const easing = document['easing'] as unknown as Record<
        string,
        { $type?: string; $value?: readonly number[] }
      >
      expect(easing?.['smooth']?.$type).toBe('cubicBezier')
      expect(easing?.['smooth']?.$value).toEqual([0.4, 0, 0.2, 1])

      // THEN — THE RESIDUAL, AND IT IS THE INTERESTING HALF. A curve DTCG
      // cannot carry is still recorded, at its config path, with its raw text
      // intact.
      //
      // The outcome the honesty contract rules out is SILENCE — an author who declares
      // a value and is told nothing cannot tell "Sovrium applied it" from "Sovrium
      // threw it away", and will keep maintaining a dead line.
      const extension = (
        document['$extensions'] as unknown as Record<string, Record<string, unknown>>
      )[EXTENSION_KEY]
      const unmappable = (extension?.['unmappable'] ?? {}) as Record<string, string>
      expect(unmappable[EASING_UNMAPPABLE_PATH]).toBe(UNPARSEABLE_EASING)

      // AND: The parseable curve is NOT also under `unmappable`. A build that emitted
      // the token AND kept the raw string would let a reader believe the curve is still
      // inexpressible.
      expect(Object.keys(unmappable)).not.toContain('design.motion.easings.smooth')

      // AND: The duration is NOT also filed as unmappable. A build that swept
      // the whole `animations` object into the bucket would satisfy the
      // assertion above and would be wrong about the half that works.
      expect(Object.keys(unmappable)).not.toContain('design.motion.durations.swift')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test verifying both projections end to end.
  //
  // MULTI-CONFIG BY NECESSITY: three of the specs assert behaviour for an app
  // with a DIFFERENT config shape (bare, colours only, full), and those cannot be
  // merged — the bare-app assertion is meaningless against a config that declares a
  // design system.
  // ==========================================================================
  test(
    'API-ADMIN-DESIGN-SYSTEM-015: should publish the elevation ramp the app SHIPS, marking which steps the operator chose',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring ONE shadow and inheriting the rest
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))
      const extension = (
        document as unknown as {
          readonly $extensions: Record<
            string,
            {
              readonly shadows?: Record<
                string,
                { readonly value: string; readonly provenance: string }
              >
              readonly unmappable?: Record<string, string>
            }
          >
        }
      ).$extensions[EXTENSION_KEY]

      // THEN: The whole ramp is published, not the subset the config names.
      //
      // Foundations draws `{ ...INHERITED, ...declared }`, and an export that
      // disagreed with the surface would document a different system than the
      // console does. `ADMIN-DESIGN-SYSTEM-016` already argues this failure for
      // breakpoints: an app that reports what it DECLARED rather than what it
      // SHIPS hides precisely what an author cannot learn from their own config.
      const shadows = extension?.shadows ?? {}
      expect(Object.keys(shadows).length, 'no elevation ramp was published').toBeGreaterThan(1)

      // AND — THE CLAUSE THAT KEEPS THE MERGE HONEST. Each step says whether
      // the operator chose it.
      //
      // A bare merge is worse for this reader than either half alone: an agent
      // handed five shadows cannot tell the one that was decided from the four
      // the platform supplied, so it preserves defaults as if they were
      // intentional. Both provenances must actually appear — a projection that
      // stamped every step `inherited` would satisfy a shape check and lose the
      // whole point.
      const provenances = new Set(Object.values(shadows).map((step) => step.provenance))
      expect([...provenances].toSorted()).toEqual(['declared', 'inherited'])

      // AND — `ADMIN-DESIGN-SYSTEM-015` HOLDS BESIDE IT, BOTH OF ITS CLAUSES:
      //
      //   1. no top-level `shadow` GROUP — a DTCG shadow needs a decomposed
      //      `{color, offsetX, offsetY, blur, spread}`, and three of the five
      //      inherited steps are two-layer, so parsing them back fails exactly
      //      where it matters;
      //   2. the declared shadow still appears under `unmappable` at its config
      //      path, because a `box-shadow` still has no faithful DTCG form.
      //
      // The extension is not a DTCG mapping — it is the reverse-domain escape
      // hatch — so a structured ramp there says nothing about the token tree.
      expect(document).not.toHaveProperty('shadow')
      expect(extension?.unmappable?.['design.elevation.md']).toBeDefined()
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-016: should promote a parseable easing curve into a DTCG cubicBezier group and leave an unparseable one behind',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring one curve DTCG can carry and one it cannot
      await startServerWithSchema(
        {
          name: 'design-system-easing-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] as const },
          design: {
            motion: { easings: { smooth: 'cubic-bezier(0.4, 0, 0.2, 1)', snappy: 'ease-in-out' } },
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))
      const easing = (
        document as unknown as {
          readonly easing?: Record<
            string,
            { readonly $type: string; readonly $value: readonly number[] }
          >
        }
      ).easing

      // THEN — A `cubic-bezier(...)` HAS a DTCG form, so it is a token. Filing it under
      // `unmappable` would misreport it as inexpressible.
      expect(easing?.['smooth']?.$type).toBe('cubicBezier')
      expect(easing?.['smooth']?.$value).toEqual([0.4, 0, 0.2, 1])

      // AND — THE HALF THAT STAYS UNMAPPABLE. `ease-in-out` is a CSS keyword; DTCG's
      // `cubicBezier` is a four-number array and carries no keyword. Translating it
      // would be an interpretation, not a projection — the same refusal shadows get.
      expect(easing?.['snappy'], 'a keyword curve was invented into a bezier').toBeUndefined()

      const unmappable = (
        document as unknown as {
          readonly $extensions: Record<string, { readonly unmappable?: Record<string, string> }>
        }
      ).$extensions[EXTENSION_KEY]?.unmappable

      // AND — ONE PLACE EACH. A curve that is a token is not under `unmappable`: having
      // it in both places would let a reader believe it is still inexpressible.
      expect(unmappable?.['design.motion.easings.smooth']).toBeUndefined()
      expect(unmappable?.['design.motion.easings.snappy']).toBe('ease-in-out')
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-017: should publish the component catalogue with each refused type carrying its own reason',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Any app — the catalogue is the platform's, not the operator's
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The JSON export is fetched
      const document = await readDocument(await page.request.get(JSON_PATH))
      const catalogue =
        (
          document as unknown as {
            readonly $extensions: Record<
              string,
              {
                readonly catalogue?: readonly {
                  readonly type: string
                  readonly category: string
                  readonly variants?: readonly string[]
                  readonly excludedReason?: string
                }[]
              }
            >
          }
        ).$extensions[EXTENSION_KEY]?.catalogue ?? []

      // THEN: Every catalogued type is published, at its exact schema spelling.
      // Compared as a SET against the registry, so a type added to the domain is
      // one this assertion expects on the next run.
      expect(catalogue.map((entry) => entry.type).toSorted()).toEqual(
        [...ALL_CATALOGUED_TYPES].toSorted()
      )

      // AND: A type carries its category and, where the schema declares one, its
      // variant axis. `button` resolves `ButtonVariantSchema` — seven members.
      const button = catalogue.find((entry) => entry.type === 'button')
      expect(button?.category).toBe('interactive')
      expect(button?.variants).toHaveLength(7)

      // AND: A type with NO variant axis carries none rather than an empty
      // array. Few declare one; an empty array on the others would read as "a variant
      // axis with nothing in it".
      expect(catalogue.find((entry) => entry.type === 'text')?.variants).toBeUndefined()

      // AND — THE EXCLUSION REASONS, WHICH ARE THE PART A CONSUMER CANNOT GET
      // ANYWHERE ELSE.
      //
      // The refused types are refused for genuinely different reasons, not
      // variants of one: `form` emits a live submit control a preview frame may
      // not carry, where `record-field` draws a field of a record this surface
      // is forbidden to bind. An agent building from this document would
      // otherwise write one and get nothing, silently.
      const refusedTypes = ['form', 'record-field']
      for (const type of refusedTypes) {
        const entry = catalogue.find((row) => row.type === type)
        expect(entry?.excludedReason, `'${type}' carries no reason`).toBeDefined()
        expect((entry?.excludedReason ?? '').length).toBeGreaterThan(20)
      }

      // AND: they are DISTINCT. One sentence pasted across the refusals goes
      // false on all of them together, and no consumer can tell which type it
      // stopped describing.
      const reasons = refusedTypes.map(
        (type) => catalogue.find((row) => row.type === type)?.excludedReason
      )
      expect(new Set(reasons).size).toBe(reasons.length)

      // AND: A drawn type carries no reason — the field marks a refusal, and a
      // sentence on every entry would make the refusals invisible.
      expect(button?.excludedReason).toBeUndefined()
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-018: should project the shadow, motion and catalogue sections into the markdown brief',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a shadow and a parseable curve
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The markdown brief is fetched
      const response = await page.request.get(MARKDOWN_PATH)
      expect(response.status()).toBe(200)
      const brief = await response.text()

      // THEN: The three new sections are present. The brief is the projection an
      // agent reads end to end, and a document carrying the catalogue that the
      // brief never mentions would hand the same system over twice, differently.
      for (const heading of ['## Shadow', '## Motion', '## Catalogue']) {
        expect(brief, `the brief has no ${heading} section`).toContain(heading)
      }

      // AND: Each section carries its content rather than only its heading — the
      // failure an empty-section drop would otherwise hide.
      expect(brief, 'the shadow section names no step').toMatch(/## Shadow[\s\S]{0,400}\bmd\b/)
      expect(brief, 'the catalogue section names no type').toMatch(
        /## Catalogue[\s\S]{0,4000}\bbutton\b/
      )

      // AND — THE PARITY CLAIM THE PAGE MAKES ON THEIR BEHALF. The agents page
      // tells a reader that BOTH exports carry the catalogue, so a brief that
      // dropped it would make that sentence false.
      const document = await readDocument(await page.request.get(JSON_PATH))
      const catalogue =
        (
          document as unknown as {
            readonly $extensions: Record<
              string,
              { readonly catalogue?: readonly { readonly type: string }[] }
            >
          }
        ).$extensions[EXTENSION_KEY]?.catalogue ?? []
      expect(
        catalogue.length,
        'the document carries no catalogue to compare against'
      ).toBeGreaterThan(0)
      for (const type of ['button', 'record-field']) {
        expect(brief, `the brief omits '${type}', which the document publishes`).toContain(type)
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-022: should carry a place on every fixture row and a parent on every row but the roots, three levels deep and without a loop',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app that declares nothing about design
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the whole fixture is read
      const body = (await (
        await page.request.get('/api/admin/design-system/specimen-rows')
      ).json()) as { items: readonly Record<string, unknown>[] }

      // THEN: every row is placed on the globe, no two on the same pin, and the
      // rows nest into a loop-free forest at least three levels deep
      expect(body.items.length).toBeGreaterThan(0)
      expectRowsPlacedAndNested(body.items)

      // AND: the bound table carries the same place and parent, so a map or a
      // tree bound to it draws what the endpoint describes
      const bound = (await (
        await page.request.get(`/api/tables/${SPECIMEN_TABLE}/records?limit=${SPECIMEN_PAGE}`)
      ).json()) as { records: readonly { readonly fields: Record<string, unknown> }[] }
      expect(bound.records.map((record) => record.fields['location'])).toEqual(
        body.items.slice(0, SPECIMEN_PAGE).map((row) => row['location'])
      )
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-023: should serve a fixture graph of people, teams and projects whose every edge names two of its nodes, the same on every read and to no anonymous caller',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app that declares nothing about design
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the fixture graph is read twice, beside the fixture rows
      const first = await page.request.get(SPECIMEN_GRAPH_PATH)
      expect(first.status()).toBe(200)
      const graph = (await first.json()) as SpecimenGraphBody
      const again = (await (
        await page.request.get(SPECIMEN_GRAPH_PATH)
      ).json()) as SpecimenGraphBody
      const rows = (await (
        await page.request.get('/api/admin/design-system/specimen-rows')
      ).json()) as { items: readonly Record<string, unknown>[] }

      // THEN: people, teams and projects, joined by member, owns and access
      // edges that each name two of its nodes, every person a specimen person
      expectSpecimenGraphShape(
        graph,
        rows.items.map((row) => String(row['name']))
      )

      // AND: the graph is the same on every read
      expect(again).toEqual(graph)

      // AND: it is the platform's, not an anonymous caller's
      await page.request.post('/api/auth/sign-out', { data: {} })
      expect((await page.request.get(SPECIMEN_GRAPH_PATH)).status()).toBe(404)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-REGRESSION: an admin can export the app design system as DTCG JSON and as an agent brief',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('Setup: boot a fully-declared design system and sign in as admin', async () => {
        await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-003 / API-ADMIN-DESIGN-SYSTEM-004: DTCG value shapes and round-trip fidelity', async () => {
        const document = await readDocument(await page.request.get(JSON_PATH))
        const colours = document['color'] as unknown as Record<
          string,
          { $type: string; $value: { colorSpace?: string; hex?: string } }
        >
        expect(colours['signature']?.$type).toBe('color')
        expect(colours['signature']?.$value.colorSpace).toBeTruthy()
        expect(colours['signature']?.$value.hex).toBe(SIGNATURE_HEX)
        expect(
          (document['spacing'] as unknown as Record<string, { $value: unknown }>)['section']?.$value
        ).toEqual({ value: 4, unit: 'rem' })
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-005: the guidance layer rides in $extensions', async () => {
        const document = await readDocument(await page.request.get(JSON_PATH))
        const extension = (
          document['$extensions'] as unknown as Record<string, Record<string, unknown>>
        )[EXTENSION_KEY]
        expect(extension?.['principles']).toContain('Restraint over ornament')
        expect((extension?.['voice'] as { pronoun?: string }).pronoun).toBe('tu')
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-006: inert and unmappable values stay out of the token tree', async () => {
        const document = await readDocument(await page.request.get(JSON_PATH))
        expect(document['shadow']).toBeUndefined()
        // The declared step IS emitted; only the values with no DTCG form stay out.
        expect(Object.keys(document['spacing'] as unknown as object)).toContain('section')
        const extension = (
          document['$extensions'] as unknown as Record<string, Record<string, unknown>>
        )[EXTENSION_KEY]
        expect(JSON.stringify(extension?.['inert'])).toContain('lineHeight')
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-014: both halves of animations reach their own homes', async () => {
        const document = await readDocument(await page.request.get(JSON_PATH))

        // The declared DURATION is the positive control: `theme.animations` is
        // one object and the generator reads exactly one of its sub-records, so
        // this is what makes the easing assertion a claim about that half
        // rather than about a config key the export never opens.
        const durations = document['duration'] as unknown as Record<string, { $value?: unknown }>
        expect(durations['swift']?.$value).toEqual({ value: 240, unit: 'ms' })

        const extension = (
          document['$extensions'] as unknown as Record<string, Record<string, unknown>>
        )[EXTENSION_KEY]
        const unmappable = (extension?.['unmappable'] ?? {}) as Record<string, string>

        // The parseable curve is a token; the one DTCG cannot carry is recorded
        // (`-014`).
        const easing = document['easing'] as unknown as Record<string, { $type?: string }>
        expect(easing?.['smooth']?.$type).toBe('cubicBezier')
        expect(unmappable[EASING_UNMAPPABLE_PATH]).toBe(UNPARSEABLE_EASING)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-007: no env value and no table data in either projection', async () => {
        const jsonBody = await (await page.request.get(JSON_PATH)).text()
        const markdownBody = await (await page.request.get(MARKDOWN_PATH)).text()
        expect(jsonBody).not.toContain('sk_live')
        expect(markdownBody).not.toContain('sk_live')
        expect(jsonBody).toContain(SIGNATURE_HEX)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-010 / API-ADMIN-DESIGN-SYSTEM-011: llms.txt shape carrying the voice layer', async () => {
        const body = await (await page.request.get(MARKDOWN_PATH)).text()
        const lines = body.split('\n').filter((line) => line.trim().length > 0)
        expect(lines[0]).toMatch(/^# \S/)
        expect(lines[1]).toMatch(/^> \S/)
        expect(body).not.toMatch(/^#{3,} /m)
        expect(body).toContain('No exclamation marks in product chrome.')
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-012: the zone map reaches the markdown brief, as the JSON already does', async () => {
        // The JSON reading is the POSITIVE CONTROL that makes this a parity claim: the
        // generator knows the zones, so both of its faces must say them.
        const document = await readDocument(await page.request.get(JSON_PATH))
        const extension = (
          document['$extensions'] as unknown as Record<string, Record<string, unknown>>
        )[EXTENSION_KEY]
        const zones = extension?.['zones'] as ReadonlyArray<{ pattern?: string; zone?: string }>
        expect(zones).toHaveLength(2)
        expect(zones.map((entry) => entry.pattern)).toContain('/docs/*')

        // Every zone reaches the brief with the two facts a reader acts on —
        // WHERE it applies, and which zone it is.
        const body = await (await page.request.get(MARKDOWN_PATH)).text()
        for (const zone of zones) {
          expect(body, `markdown omits zone ${zone.pattern}`).toContain(zone.pattern ?? '')
          expect(body).toContain(zone.zone ?? '')
        }

        // AND the per-field voice override travels with its zone: a map naming
        // the patterns and dropping the overrides would satisfy the loop above
        // while losing the only reason a writer looks a zone up.
        expect(body).toContain('Imperative for steps')

        // AND it stays a flat H2 section, so the new section is not the one
        // that breaks the llms.txt shape bounded by -010.
        expect(body).toMatch(/^## .*[Zz]one/m)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-009: no write route on either path', async () => {
        for (const path of [JSON_PATH, MARKDOWN_PATH]) {
          expect([404, 405]).toContain((await page.request.post(path, { data: {} })).status())
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-015, API-ADMIN-DESIGN-SYSTEM-016 and API-ADMIN-DESIGN-SYSTEM-017: shadows, easing and the catalogue ride in one document', async () => {
        const document = await readDocument(await page.request.get(JSON_PATH))
        const extension = (
          document as unknown as {
            readonly $extensions: Record<
              string,
              {
                readonly shadows?: Record<string, { readonly provenance: string }>
                readonly catalogue?: readonly {
                  readonly type: string
                  readonly excludedReason?: string
                }[]
              }
            >
          }
        ).$extensions[EXTENSION_KEY]

        const shadows = extension?.shadows ?? {}
        expect(Object.keys(shadows).length).toBeGreaterThan(1)
        expect(new Set(Object.values(shadows).map((step) => step.provenance)).size).toBe(2)

        const easing = (
          document as unknown as { readonly easing?: Record<string, { readonly $type: string }> }
        ).easing
        expect(Object.values(easing ?? {}).every((token) => token.$type === 'cubicBezier')).toBe(
          true
        )

        const catalogue = extension?.catalogue ?? []
        expect(catalogue.map((entry) => entry.type).toSorted()).toEqual(
          [...ALL_CATALOGUED_TYPES].toSorted()
        )
        expect(catalogue.find((entry) => entry.type === 'form')?.excludedReason).toBeDefined()
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-018: the brief projects the three new sections', async () => {
        const brief = await (await page.request.get(MARKDOWN_PATH)).text()
        for (const heading of ['## Shadow', '## Motion', '## Catalogue']) {
          expect(brief).toContain(heading)
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-001: a bare app still gets a complete inherited system', async () => {
        await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const document = await readDocument(await page.request.get(JSON_PATH))
        expect(Object.keys(document['color'] as unknown as object)).toContain('background')
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-013: the inherited font group is the shipped families, with no serif', async () => {
        // Still on the BARE app booted by the step above, so the font group is
        // the inherited layer and nothing an app declared.
        const document = await readDocument(await page.request.get(JSON_PATH))
        const fonts = document['font'] as unknown as Record<string, unknown>
        expect(Object.keys(fonts).sort()).toEqual([...SHIPPED_FONT_FAMILIES].sort())
        expect(fonts['sans']).toBeDefined()
        expect(JSON.stringify(fonts)).not.toContain(WITHDRAWN_SERIF_FACE)

        // The markdown face agrees — `fontSection` renders one row per entry.
        const brief = await (await page.request.get(MARKDOWN_PATH)).text()
        expect(brief).toContain('Geist')
        expect(brief).not.toContain(WITHDRAWN_SERIF_FACE)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-019: the rows carry each column type, and empty', async () => {
        await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN, reuseIfSame: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const body = (await (
          await page.request.get('/api/admin/design-system/specimen-rows')
        ).json()) as { items: readonly Record<string, unknown>[]; total: number }

        expect(body.items.length, 'the fixture is empty').toBeGreaterThan(0)
        for (const row of body.items) {
          expect(typeof row['amount'], `row ${String(row['id'])} has no numeric amount`).toBe(
            'number'
          )
          expect(typeof row['active'], `row ${String(row['id'])} has no boolean active`).toBe(
            'boolean'
          )
        }
        expect(
          new Set(body.items.map((row) => row['active'])),
          'every row has the same `active`'
        ).toEqual(new Set([true, false]))
        expect(
          new Set(body.items.map((row) => row['priority'])).size,
          'the fixture does not carry three distinct priorities'
        ).toBeGreaterThanOrEqual(3)

        const empty = (await (
          await page.request.get('/api/admin/design-system/specimen-rows?rows=0')
        ).json()) as { items: readonly unknown[]; total: number }
        expect(empty.items, 'the row cap was ignored').toHaveLength(0)
        expect(empty.total).toBe(0)
      })

      // Hoisted out of the step below rather than declared inside it: it closes
      // over `page` alone, so `unicorn/consistent-function-scoping` rejects it
      // one level deeper.
      const readRows = async (query: string) =>
        (await (
          await page.request.get(`/api/admin/design-system/specimen-rows${query}`)
        ).json()) as { items: readonly Record<string, unknown>[]; total: number }

      await test.step('API-ADMIN-DESIGN-SYSTEM-020: the fixture pages through a bound-grid window', async () => {
        const whole = await readRows('')
        expect(
          whole.items.length,
          'the fixture is too shallow for the pager the table board draws'
        ).toBeGreaterThanOrEqual(30)

        const first = await readRows('?page=1&limit=10')
        expect(first.items, 'the page window was ignored').toHaveLength(10)
        expect(first.total, '`total` collapsed to the page length').toBe(whole.items.length)

        const third = await readRows('?page=3&limit=10')
        expect(
          third.items.map((row) => row['id']),
          'page 3 served the same rows as page 1 — the offset was ignored'
        ).not.toEqual(first.items.map((row) => row['id']))

        for (const row of whole.items) {
          const where = `row ${String(row['id'])}`
          expect(typeof row['category'], `${where} has no category`).toBe('string')
          expect(typeof row['share'], `${where} has no numeric share`).toBe('number')
          expect(typeof row['recordNumber'], `${where} has no record number`).toBe('number')
          expect(typeof row['scheduledAt'], `${where} has no scheduled datetime`).toBe('string')
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-022: every row has a place and most a parent', async () => {
        const whole = await readRows('')
        expectRowsPlacedAndNested(whole.items)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-023: a fixture graph is served beside the rows', async () => {
        const response = await page.request.get(SPECIMEN_GRAPH_PATH)
        expect(response.status()).toBe(200)
        const whole = await readRows('')
        expectSpecimenGraphShape(
          (await response.json()) as SpecimenGraphBody,
          whole.items.map((row) => String(row['name']))
        )
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-021: a bound table name reaches it, read-only', async () => {
        const bound = await page.request.get(
          `/api/tables/${SPECIMEN_TABLE}/records?limit=${SPECIMEN_PAGE}`
        )
        expect(bound.status(), 'the reserved fixture table does not resolve').toBe(200)
        const boundBody = (await bound.json()) as {
          records: readonly { readonly fields: Record<string, unknown> }[]
        }

        const viaEndpoint = (await (
          await page.request.get(`/api/admin/design-system/specimen-rows?rows=${SPECIMEN_PAGE}`)
        ).json()) as { items: readonly Record<string, unknown>[] }

        expect(
          boundBody.records.map((record) => record.fields['name']),
          'the bound table and the endpoint disagree about the fixture'
        ).toEqual(viaEndpoint.items.map((row) => row['name']))

        const written = await page.request.post(`/api/tables/${SPECIMEN_TABLE}/records`, {
          data: { fields: { name: 'Operator Edit' } },
        })
        expect(written.status(), 'the fixture table accepted a write').not.toBe(201)
        expect(written.ok(), 'the fixture table accepted a write').toBe(false)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-026: an admin downloads the bundle zip, its light tokens the JSON export by value', async () => {
        const entries = await downloadBundle(page.request)
        for (const name of [
          'manifest.json',
          'DESIGN.md',
          'css/theme.css',
          'components/index.html',
        ]) {
          expect([...entries.keys()], `${name} is not in the zip`).toContain(name)
        }
        const json = (await (await page.request.get(JSON_PATH)).json()) as unknown
        expect(
          JSON.parse(new TextDecoder().decode(entries.get('tokens/base.tokens.json'))) as unknown
        ).toEqual(json)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-027: the manifest read is the manifest.json inside the zip', async () => {
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          await (await page.request.get(BUNDLE_PATH)).json()
        )
        const entries = await downloadBundle(page.request)
        expect(manifest).toEqual(
          JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))) as unknown
        )
        for (const file of manifest.files) {
          expect(sha256Of(entries.get(file.path) ?? new Uint8Array()), file.path).toBe(file.sha256)
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-028: a text file is read byte for byte, a binary or climbing path is the same 404', async () => {
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          await (await page.request.get(BUNDLE_PATH)).json()
        )
        const theme = manifest.files.find((file) => file.path === 'css/theme.css')
        const read = await page.request.get(`${BUNDLE_FILE_PATH}?path=css%2Ftheme.css`)
        expect(read.status()).toBe(200)
        expect(sha256Of(new Uint8Array(await read.body()))).toBe(theme?.sha256)
        const binary = manifest.files.find((file) => !isText(file.mediaType))
        expect(binary).toBeDefined()
        const answers = await Promise.all(
          [binary?.path ?? 'fonts/missing.woff2', '../app.ts', 'tokens/nope.tokens.json'].map(
            async (path) => {
              const response = await page.request.get(
                `${BUNDLE_FILE_PATH}?path=${encodeURIComponent(path)}`
              )
              return { status: response.status(), body: await response.text() }
            }
          )
        )
        for (const answer of answers) {
          expect(answer.status).toBe(404)
          expect(answer.body).toBe(answers[0]?.body)
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-035: a parameter neither read declares is ignored', async () => {
        const themeFile = `${BUNDLE_FILE_PATH}?path=css%2Ftheme.css`
        for (const [plain, extra] of [
          [JSON_PATH, `${JSON_PATH}?theme=dark`],
          [themeFile, `${themeFile}&version=2`],
        ] as const) {
          const response = await page.request.get(extra)
          expect(response.status(), extra).toBe(200)
          expect(await response.text(), extra).toBe(await (await page.request.get(plain)).text())
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-029: the stylesheet read is the bundle theme CSS', async () => {
        const response = await page.request.get(CSS_PATH)
        expect(response.headers()['content-type']).toContain('text/css')
        const entries = await downloadBundle(page.request)
        expect(await response.text()).toBe(new TextDecoder().decode(entries.get('css/theme.css')))
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-030: no write route on any bundle path', async () => {
        for (const path of BUNDLE_PATHS) {
          expect((await page.request.get(path)).status(), `${path} does not answer`).toBe(200)
          for (const status of [
            (await page.request.post(path, { data: {} })).status(),
            (await page.request.delete(path)).status(),
          ]) {
            expect([404, 405], `${path} answered a write`).toContain(status)
          }
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-031: the zip token files are the CLI bundle token files, digest for digest', async () => {
        // The config the server is serving at this point of the walk.
        const configPath = await createTempConfigFile(JSON.stringify(buildBareApp()), 'json')
        const parent = await mkdtemp(join(tmpdir(), 'sovrium-ds-spelling-'))
        const dir = join(parent, 'design-system')
        try {
          const zipped = await downloadBundle(page.request)
          const exported = await captureCliCommand(
            'design-system',
            [configPath, '--format', 'bundle', '--output', dir],
            { timeout: 120_000 }
          )
          expect(exported.exitCode, exported.stderr).toBe(0)
          const onDisk = (await readdir(join(dir, 'tokens'))).toSorted()
          expect(onDisk).toEqual(['base.tokens.json', 'dark.tokens.json', 'sovrium.resolver.json'])
          for (const name of onDisk) {
            const fromCli = new Uint8Array(await readFile(join(dir, 'tokens', name)))
            expect(sha256Of(zipped.get(`tokens/${name}`) ?? new Uint8Array()), name).toBe(
              sha256Of(fromCli)
            )
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(parent, { recursive: true, force: true })
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-032: one event per zip, manifest and stylesheet fetch, none per file read', async () => {
        const adminId = await sessionUserId(page.request)
        const before = (await designReadsOf(page.request, adminId)).length
        for (const path of ['css/theme.css', 'tokens/base.tokens.json', 'DESIGN.md']) {
          const response = await page.request.get(
            `${BUNDLE_FILE_PATH}?path=${encodeURIComponent(path)}`
          )
          expect(response.status(), `${path} is not readable`).toBe(200)
        }
        expect(await designReadsOf(page.request, adminId)).toHaveLength(before)
        for (const [index, path] of [ZIP_PATH, BUNDLE_PATH, CSS_PATH].entries()) {
          expect((await page.request.get(path)).status(), `${path} does not answer`).toBe(200)
          const reads = await designReadsOf(page.request, adminId)
          expect(reads, `${path} did not write exactly one event`).toHaveLength(before + index + 1)
          expect(reads.every((entry) => entry.transport === 'api')).toBe(true)
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-024: ?mode=dark answers the dark document, ?mode=light the unchanged one, an unknown mode 400', async () => {
        // One boot of the dark-palette app serves this step and the next.
        await startServerWithSchema(buildDarkDesignApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const unmoded = await page.request.get(JSON_PATH)
        const light = await page.request.get(`${JSON_PATH}?mode=light`)
        expect(await light.text()).toBe(await unmoded.text())
        const dark = await readDocument(await page.request.get(`${JSON_PATH}?mode=dark`))
        const darkColours = dark['color'] as unknown as ColourGroup
        expect(darkColours['background']?.$value.hex).toBe(DARK_BACKGROUND)
        expect(darkColours['signature']?.$value.hex).toBe(DARK_SIGNATURE)
        expect((await page.request.get(`${JSON_PATH}?mode=sepia`)).status()).toBe(400)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-025: declared dark colours are not filed as unmappable', async () => {
        for (const query of ['', '?mode=dark']) {
          const document = await readDocument(await page.request.get(`${JSON_PATH}${query}`))
          const unmappable =
            (
              document['$extensions'] as unknown as Record<
                string,
                { readonly unmappable?: Record<string, string> }
              >
            )[EXTENSION_KEY]?.unmappable ?? {}
          expect(
            Object.keys(unmappable).filter((path) => path.startsWith('design.darkColors'))
          ).toEqual([])
          expect(unmappable['design.elevation.md']).toBeDefined()
        }
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-033: the brief gives each colour role its light and dark value on one row', async () => {
        const body = await (await page.request.get(MARKDOWN_PATH)).text()
        expect(body).toContain('| Token | Light | Dark | Usage | Pairs with |')
        expect(body).toMatch(/Dark column[^\n]*`\.dark`/)
        const rows = colourTableRows(body)
        expect(rows.get('background')?.dark).toBe(DARK_BACKGROUND)
        expect(rows.get('signature')).toEqual({ light: SIGNATURE_HEX, dark: DARK_SIGNATURE })
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-034: ?pages=true adds the pages to the zip and the manifest, and only adds', async () => {
        await startServerWithSchema(
          {
            ...buildFullDesignApp(),
            pages: [
              {
                name: 'contacts',
                path: '/contacts',
                components: [
                  {
                    type: 'text' as const,
                    key: 'contacts-title',
                    element: 'h1' as const,
                    content: 'Contacts',
                  },
                ],
              },
            ],
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const plain = await downloadBundle(page.request)
        expect([...plain.keys()].filter((name) => name.startsWith('pages/'))).toEqual([])
        const paged = readZip(
          new Uint8Array(await (await page.request.get(`${ZIP_PATH}?pages=true`)).body())
        )
        expect(paged.has('pages/contacts.tree.json')).toBe(true)
        for (const [name, bytes] of plain) {
          if (name !== 'manifest.json')
            expect(sha256Of(paged.get(name) ?? new Uint8Array())).toBe(sha256Of(bytes))
        }
        expect((await page.request.get(`${BUNDLE_PATH}?pages=1`)).status()).toBe(400)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-002: a palette-only design exports its accent', async () => {
        await startServerWithSchema(buildPaletteOnlyApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const document = await readDocument(await page.request.get(JSON_PATH))
        const colours = document['color'] as unknown as Record<string, { $value: { hex?: string } }>
        expect(colours['signature']?.$value.hex).toBe(SIGNATURE_HEX)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-008: anonymous callers get 404', async () => {
        await page.request.post('/api/auth/sign-out', { data: {} })
        expect((await page.request.get(JSON_PATH)).status()).toBe(404)
      })

      await test.step('API-ADMIN-DESIGN-SYSTEM-026: anonymous callers get 404 at every bundle path', async () => {
        for (const path of BUNDLE_PATHS) {
          expect((await page.request.get(path)).status(), path).toBe(404)
        }
      })
    }
  )

  /**
   * The catalogue's fixture rows carry more than strings, so `table` and `form`
   * specimens can demonstrate what they do: a numeric column needs a number to
   * right-align or format as currency, a boolean column a boolean to draw as a check,
   * and an option-coloured select a third value to give a third chip colour.
   *
   * ─── WHY THE VALUES MUST BE REAL TYPES, NOT STRINGS THAT LOOK LIKE THEM ───
   *
   * `amount: '1200'` would satisfy a naive shape assertion and demonstrate nothing: a
   * column formatting currency has to be handed a NUMBER, and a boolean column handed
   * `'true'` draws a check for `'false'` too. So the assertions below read `typeof`,
   * not the rendered text.
   *
   * ─── THE SET IS CHOSEN SO EVERY RENDERING IS DISTINGUISHABLE --
   *
   * Three distinct priorities (so an option chip shows three colours), `active` both
   * true and false (so a boolean column shows both states rather than one repeated),
   * and amounts of three different magnitudes (so alignment and thousands separators
   * are visible). A fixture where every row agreed on a field would let a column that
   * dropped it pass.
   *
   * ─── `?rows=` RATHER THAN A SIBLING ENDPOINT --
   *
   * An empty state has to be reachable or the kit cannot draw one. A cap on the
   * endpoint is smaller than a second route — no new path, no new guard entry, nothing
   * to keep in sync — and it is the idiom this family speaks (`?key=`, `?group=`,
   * `?subject=`, `?routesLimit=`). It caps the fixture rather than generating rows:
   * `?rows=0` is the empty state, `?rows=2` is a short list, omitted is all of them.
   */
  test(
    'API-ADMIN-DESIGN-SYSTEM-019: should carry a number, a boolean and a three-way option in the fixture rows, and reach an empty state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app that declares nothing about design — the
      // fixture is the platform's and must not depend on config
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the fixture rows are read
      const body = (await (
        await page.request.get('/api/admin/design-system/specimen-rows')
      ).json()) as {
        items: readonly Record<string, unknown>[]
        total: number
      }

      // THEN: the fixture is deterministic — the kit draws it on every instance and two
      // instances must agree.
      //
      // ─── WHY THIS DOES NOT PIN THE CARDINALITY --
      //
      // What this criterion defends is that every rendering is DISTINGUISHABLE and that
      // the fixture is identical on every instance. Neither claim is about how many
      // rows there are.
      //
      // The first three rows keep their exact identity, because several specimens and
      // their specs are pinned on `Ada Lovelace` reaching the page: a build that
      // reordered or renamed them fails here, and growth is APPEND-ONLY.
      expect(body.items.length, 'the fixture is empty').toBeGreaterThan(0)
      expect(body.total, '`total` disagrees with the rows served beside it').toBe(body.items.length)
      expect(
        body.items.slice(0, 3).map((row) => row['id']),
        'the three original rows are no longer the first three'
      ).toEqual(['specimen-1', 'specimen-2', 'specimen-3'])

      // AND: every row carries a real NUMBER. A string of digits would satisfy a
      // shape check and leave a currency column with nothing to format.
      for (const row of body.items) {
        expect(typeof row['amount'], `row ${String(row['id'])} has no numeric amount`).toBe(
          'number'
        )
      }

      // AND: a real BOOLEAN, with both states present — a fixture where every
      // row agreed would let a column that ignored the field pass
      for (const row of body.items) {
        expect(typeof row['active'], `row ${String(row['id'])} has no boolean active`).toBe(
          'boolean'
        )
      }
      expect(
        new Set(body.items.map((row) => row['active'])),
        'every row has the same `active`'
      ).toEqual(new Set([true, false]))

      // AND: a three-way option, so an option-coloured chip has three colours to
      // draw. The COLOURS are not published here: they belong to the column that
      // renders the value, not to the row that carries it.
      //
      // AT LEAST three, not exactly three: a fourth priority would be more
      // distinguishable, not less, and a criterion that failed on it would be defending
      // the number instead of the property.
      const priorities = body.items.map((row) => row['priority'])
      expect(
        new Set(priorities).size,
        'the fixture does not carry three distinct priorities'
      ).toBeGreaterThanOrEqual(3)
      for (const priority of priorities) {
        expect(typeof priority).toBe('string')
      }

      // AND: the amounts differ in magnitude, so alignment and separators are
      // actually exercised rather than merely present
      const amounts = body.items.map((row) => Number(row['amount']))
      expect(new Set(amounts).size).toBeGreaterThanOrEqual(3)
      expect(Math.max(...amounts)).toBeGreaterThan(999)

      // WHEN: the caller asks for none
      const empty = (await (
        await page.request.get('/api/admin/design-system/specimen-rows?rows=0')
      ).json()) as { items: readonly unknown[]; total: number }

      // THEN: the empty state is reachable, and the tally agrees with it.
      //
      // This is the contract that keeps the fixture on its OWN endpoint rather
      // than behind a bound table: the records API floors a page at one row
      // (`paginationSchema`, `isGreaterThanOrEqualTo(1)`) and its request guard
      // answers `limit=0` with a 400 rather than inventing an intent, so no
      // table binding can serve no rows above a total that agrees with them.
      expect(empty.items, 'the row cap was ignored').toHaveLength(0)
      expect(empty.total).toBe(0)

      // AND: the cap is a cap, not a switch — a short list is reachable too
      const short = (await (
        await page.request.get('/api/admin/design-system/specimen-rows?rows=2')
      ).json()) as { items: readonly unknown[]; total: number }
      expect(short.items).toHaveLength(2)
      expect(short.total).toBe(2)
    }
  )

  /**
   * The fixture is large enough, and carries the columns, for the console's component
   * pages.
   *
   * The `table` page draws a pager (`1–10 of 30`, `Page 1 of 3`), `kanban` groups into
   * three columns with more than one card in each, `event-calendar` places events at an
   * hour of the day, and `list` labels rows with a record number. A pager over three
   * rows would announce pages that do not exist, two status values cannot make three
   * columns, a date with no time cannot be placed in a week view, and `specimen-1` is
   * not a record number.
   *
   * ─── WHY THE READ PAGES --
   *
   * A bound grid appends `page`, `limit`, `sort`, `q` and `cursor` to every request
   * (`buildSystemQueryString`). Over a fixture deeper than one page, a handler that
   * ignored them would leave the grid rendering `1–10 of 30` over all thirty rows.
   *
   * ─── WHAT `total` MEANS ONCE THE ROWS PAGE --
   *
   * The cap applies FIRST and the page window selects from what survives it, so `total`
   * is the size of the capped fixture rather than the length of the page. `?rows=0`
   * answers zero rows above a total of zero — the empty state — while
   * `?page=1&limit=10` answers ten rows above a total of thirty, which is what lets a
   * pager say `1–10 of 30` and be telling the truth. `kpi` reads that same `total`.
   */
  test(
    'API-ADMIN-DESIGN-SYSTEM-020: should serve a fixture deep enough to page through, honour the page window a bound grid sends, and carry the columns the boards draw',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app that declares nothing about design — the
      // fixture is the platform's and must not depend on config
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const readRows = async (query: string) =>
        (await (
          await page.request.get(`/api/admin/design-system/specimen-rows${query}`)
        ).json()) as { items: readonly Record<string, unknown>[]; total: number }

      // WHEN: the whole fixture is read
      const whole = await readRows('')

      // THEN: it is deep enough that a pager over it has a second page to reach.
      // Thirty is the figure the `table` page draws (`1–10 of 30`), and a fixture
      // shallower than that leaves the pager documenting itself.
      expect(
        whole.items.length,
        'the fixture is too shallow for the pager the table board draws'
      ).toBeGreaterThanOrEqual(30)
      expect(whole.total).toBe(whole.items.length)

      // WHEN: a bound grid asks for the first page of ten — the query every
      // system-bound grid already sends
      const first = await readRows('?page=1&limit=10')

      // THEN: it is served ten rows, above a total describing the whole fixture
      // rather than the page. A pager needs both halves to say `1–10 of 30`.
      expect(first.items, 'the page window was ignored').toHaveLength(10)
      expect(first.total, '`total` collapsed to the page length').toBe(whole.items.length)

      // AND: a later page is a DIFFERENT window, not the same rows again — the
      // failure a handler that reads `limit` but ignores `page` would produce,
      // and one the length assertion above cannot catch on its own
      const third = await readRows('?page=3&limit=10')
      expect(third.items).toHaveLength(10)
      expect(
        third.items.map((row) => row['id']),
        'page 3 served the same rows as page 1 — the offset was ignored'
      ).not.toEqual(first.items.map((row) => row['id']))

      // AND: the cap still comes first, so it bounds what the window selects
      // from. `?rows=10&limit=5` is five rows out of a capped fixture of ten,
      // never five out of thirty.
      const capped = await readRows('?rows=10&limit=5&page=1')
      expect(capped.items).toHaveLength(5)
      expect(capped.total, 'the row cap no longer bounds the total').toBe(10)

      // AND: the empty state is still served — it is the contract that keeps this
      // fixture on its own endpoint rather than behind a table
      const empty = await readRows('?rows=0')
      expect(empty.items).toHaveLength(0)
      expect(empty.total).toBe(0)

      // AND: every row carries the columns the component pages draw over it. Each is
      // named for what it demonstrates, and the types are asserted rather than the
      // rendered text: a `share` handed a string formats as nothing, and a page drawing
      // `40.3%` would be documenting a column the app cannot fill.
      for (const row of whole.items) {
        const where = `row ${String(row['id'])}`
        // `kanban` groups into swimlanes and colours its cards by this.
        expect(typeof row['category'], `${where} has no category`).toBe('string')
        // The `table` page's second column, and the only long text in the set.
        expect(typeof row['description'], `${where} has no description`).toBe('string')
        // Rendered as a percentage, a compact count and a byte size — three
        // numeric formats that a single `amount` column cannot exercise.
        expect(typeof row['share'], `${where} has no numeric share`).toBe('number')
        expect(typeof row['views'], `${where} has no numeric views`).toBe('number')
        expect(typeof row['size'], `${where} has no numeric size`).toBe('number')
        // `list` labels its rows `#1042`. `specimen-1` is an id, not a number.
        expect(typeof row['recordNumber'], `${where} has no record number`).toBe('number')
        // `event-calendar`'s week and day views place an event at an HOUR. The
        // date-only `startsAt` / `endsAt` pair keeps its midnight formatting, which the
        // `record-field` page draws deliberately, so the hour has a pair of its own.
        expect(typeof row['scheduledAt'], `${where} has no scheduled datetime`).toBe('string')
        expect(typeof row['allDay'], `${where} has no all-day flag`).toBe('boolean')
      }

      // AND: `category` actually partitions the rows three ways, so a kanban
      // grouped by it has three columns to draw rather than one repeated
      expect(
        new Set(whole.items.map((row) => row['category'])).size,
        'category does not partition the fixture three ways'
      ).toBeGreaterThanOrEqual(3)

      // AND: at least one scheduled time is NOT midnight. A datetime column
      // whose every value fell on 00:00 would satisfy the type assertion above
      // and leave a week view with an empty gutter.
      const hours = whole.items.map((row) => instantOf(row['scheduledAt']).getUTCHours())
      expect(
        hours.some((hour) => hour !== 0),
        'every scheduled time is midnight — a week view still has no hour to place'
      ).toBe(true)
    }
  )

  /**
   * Two component types can only bind a TABLE, and the fixture has to be
   * reachable that way too.
   *
   * `record-picker` takes `dataSource: { table }` and has no system arm at all;
   * `comments` binds `table` plus `recordId`. Neither can be pointed at a read
   * endpoint. So the fixture is reachable under a reserved table NAME as well — one
   * constant behind two transports, which may differ in address and must never differ
   * in content.
   *
   * ─── AND WHY THE ENDPOINT IS NOT SIMPLY REPLACED BY IT ────────────────────
   *
   * Because the empty state is not reachable there. `paginationSchema`
   * (`src/domain/models/api/common.ts`) floors a page's `limit` at one row, and the
   * request guard beside it answers `limit=0` with a 400 rather than inventing an
   * intent the request does not carry, which a spec of its own pins. A bound table can
   * therefore serve rows but can never serve NO rows above a tally that agrees with
   * them, and `API-ADMIN-DESIGN-SYSTEM-019` needs exactly that. Neither transport is
   * redundant.
   *
   * The two consumers do not need the empty state from here: a picker's empty
   * state is "no matches for this search", and an unbound comments section
   * already draws its own.
   */
  test(
    'API-ADMIN-DESIGN-SYSTEM-021: should serve the same fixture under a bound table name, over a path that accepts no write',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app that declares nothing — in particular, no
      // table of this name. The reserved name must resolve because the PLATFORM
      // reserves it, never because a config declared it.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the fixture is read the way a bound `record-picker` reads it
      const bound = await page.request.get(
        `/api/tables/${SPECIMEN_TABLE}/records?limit=${SPECIMEN_PAGE}`
      )

      // THEN: it answers, rather than 404ing the way an undeclared table does
      expect(bound.status(), 'the reserved fixture table does not resolve').toBe(200)
      const boundBody = (await bound.json()) as {
        records: readonly { readonly fields: Record<string, unknown> }[]
      }

      // AND: it is the SAME fixture, not a second one that can drift from it.
      // Compared by CONTENT and not by count: the two transports page
      // differently by design, and it is the rows that must not diverge.
      const viaEndpoint = (await (
        await page.request.get(`/api/admin/design-system/specimen-rows?rows=${SPECIMEN_PAGE}`)
      ).json()) as { items: readonly Record<string, unknown>[] }

      expect(
        boundBody.records.map((record) => record.fields['name']),
        'the bound table and the endpoint disagree about the fixture'
      ).toEqual(viaEndpoint.items.map((row) => row['name']))

      // AND: the fixture is READ-ONLY through this path too. A bound table that
      // accepted a write would put a write surface inside the one console
      // ADR-022 defines as read-only, and would let one operator's edit change
      // what every other instance's catalogue documents — the determinism
      // `ADMIN-DESIGN-SYSTEM-021` compares a specimen against an ordinary page
      // with.
      const written = await page.request.post(`/api/tables/${SPECIMEN_TABLE}/records`, {
        data: { fields: { name: 'Operator Edit' } },
      })
      expect(written.status(), 'the fixture table accepted a write').not.toBe(201)
      expect(written.ok(), 'the fixture table accepted a write').toBe(false)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-024: should answer the dark token document for ?mode=dark, the unchanged document for ?mode=light, 400 for an unknown mode, and flat dark rows marking a colour as chosen by the operator unless its dark value is the platform default',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app declaring a dark palette over its light one
      await startServerWithSchema(buildDarkDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The document is fetched with no mode, in light, and in dark
      const unmoded = await page.request.get(JSON_PATH)
      const light = await page.request.get(`${JSON_PATH}?mode=light`)
      const dark = await readDocument(await page.request.get(`${JSON_PATH}?mode=dark`))

      // THEN: The dark document carries the declared dark colours as DTCG
      // object colours
      const darkColours = dark['color'] as unknown as ColourGroup
      expect(darkColours['background']?.$value.hex).toBe(DARK_BACKGROUND)
      expect(darkColours['signature']?.$value.hex).toBe(DARK_SIGNATURE)

      // AND: Asking for light by name answers exactly the bytes asking for
      // nothing answers — tools that already read this document are not asked
      // to change, which is why the mode is a query and not a shape change
      expect(light.status()).toBe(200)
      expect(await light.text()).toBe(await unmoded.text())
      const lightDocument = (await unmoded.json()) as Record<string, unknown>
      expect((lightDocument['color'] as ColourGroup)['signature']?.$value.hex).toBe(SIGNATURE_HEX)

      // AND: It is the SAME shape, and only the colours change
      expect(Object.keys(dark).toSorted()).toEqual(Object.keys(lightDocument).toSorted())
      expect(Object.keys(darkColours).toSorted()).toEqual(
        Object.keys(lightDocument['color'] as ColourGroup).toSorted()
      )
      for (const group of Object.keys(lightDocument).filter((key) => key !== 'color')) {
        expect(dark[group], `the ${group} group changed with the mode`).toEqual(
          lightDocument[group]
        )
      }

      // AND: An unknown mode is refused. Read as light, it would hand the
      // caller the wrong document with no way to tell.
      const unknown = await page.request.get(`${JSON_PATH}?mode=sepia`)
      expect(unknown.status()).toBe(400)
      expect(await unknown.text()).not.toContain(SIGNATURE_HEX)

      // GIVEN: An app whose three colours reach dark three different ways
      await startServerWithSchema(buildDarkCascadeApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The flat rows are read in light and in dark
      const lightRows = await readFlatColourRows(page.request.get(`${JSON_PATH}?flat=1`))
      const darkRows = await readFlatColourRows(page.request.get(`${JSON_PATH}?flat=1&mode=dark`))

      // THEN (the control): In light, both light-declared colours are the
      // operator's and the dark-only one is not, so the dark answer below
      // differs because of the mode, not because a declaration went unread
      expect(lightRows.get('color.primary')?.overridden).toBe(true)
      expect(lightRows.get('color.background')?.overridden).toBe(true)
      expect(lightRows.get('color.muted')?.overridden).toBe(false)

      // AND: In dark, a colour is the operator's unless its dark value is the
      // platform default: the kept primary and the dark-only muted are theirs,
      // and the background the platform repaints is inherited
      expect(darkRows.get('color.primary')).toMatchObject({ overridden: true, inherited: false })
      expect(darkRows.get('color.muted')).toMatchObject({ overridden: true, inherited: false })
      expect(darkRows.get('color.background')).toMatchObject({
        overridden: false,
        inherited: true,
      })
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-025: should carry the declared dark colours in the dark document and record none of them as unmappable',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app declaring a dark palette and an elevation
      // shadow — the shadow is the positive control: it still has no DTCG
      // home, so `unmappable` must still be READ and still hold it
      await startServerWithSchema(buildDarkDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Both mode documents are fetched
      for (const query of ['', '?mode=dark']) {
        const document = await readDocument(await page.request.get(`${JSON_PATH}${query}`))
        const unmappable =
          (
            document['$extensions'] as unknown as Record<
              string,
              { readonly unmappable?: Record<string, string> }
            >
          )[EXTENSION_KEY]?.unmappable ?? {}

        // THEN: No dark colour is filed as a value the format cannot hold. The dark
        // document carries it; leaving it under `unmappable` too would tell an author
        // their dark palette is thrown away while the export uses it.
        expect(
          Object.keys(unmappable).filter((path) => path.startsWith('design.darkColors')),
          `the ${query || 'light'} document still files dark colours as unmappable`
        ).toEqual([])
        expect(JSON.stringify(unmappable)).not.toContain(DARK_BACKGROUND)

        // AND: What genuinely has no DTCG home is still recorded
        expect(unmappable['design.elevation.md']).toBeDefined()
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-026: should let an admin download the bundle as a zip, its light tokens equal by value to the JSON export, and answer anonymous and member callers the same 404 on every bundle path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: An app with a full design system
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })

      // THE POSITIVE CONTROL FIRST: an admin downloads a real archive holding
      // the bundle's manifest, tokens and kit. Without it the 404s below pass
      // against a server that never mounted the route.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const entries = await downloadBundle(page.request)
      for (const name of [
        'manifest.json',
        'DESIGN.md',
        'tokens/base.tokens.json',
        'tokens/dark.tokens.json',
        'css/theme.css',
        'components/manifest.json',
        'components/index.html',
      ]) {
        expect([...entries.keys()], `${name} is not in the zip`).toContain(name)
      }

      // AND: The archive's light tokens are the JSON export BY VALUE. Not byte
      // for byte: every bundle spells its token files one way (indented, see
      // API-ADMIN-DESIGN-SYSTEM-031), while the standalone document read keeps
      // answering compact JSON.
      const json = (await (await page.request.get(JSON_PATH)).json()) as unknown
      expect(
        JSON.parse(new TextDecoder().decode(entries.get('tokens/base.tokens.json'))) as unknown
      ).toEqual(json)

      // AND (the control for every refusal below): each bundle path answers
      // the admin, so a 404 below means "not for you", not "no such route"
      for (const path of BUNDLE_PATHS) {
        expect((await page.request.get(path)).status(), `${path} does not answer`).toBe(200)
      }
      await signOut()

      // WHEN: An anonymous caller asks for each bundle path
      // THEN: 404 on every one; a 401 or 403 would confirm the route exists
      for (const path of BUNDLE_PATHS) {
        expect((await page.request.get(path)).status(), `anonymous ${path}`).toBe(404)
      }

      // WHEN: A signed-in member asks for them
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })

      // THEN: The zip, the manifest, the per-file read and the stylesheet all
      // answer the member the same 404, indistinguishable from no such route
      const refusals = await Promise.all(
        BUNDLE_PATHS.map(async (path) => {
          const response = await page.request.get(path)
          return { path, status: response.status(), body: await response.text() }
        })
      )
      for (const refusal of refusals) {
        expect(refusal.status, `member ${refusal.path}`).toBe(404)
        expect(refusal.body, `member ${refusal.path} body`).toBe(refusals[0]?.body)
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-027: should answer the manifest read with exactly the manifest.json inside the zip',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app with a full design system
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The manifest is read, and the zip is downloaded
      const response = await page.request.get(BUNDLE_PATH)
      expect(response.status()).toBe(200)
      const manifest = decodeOrThrow(designSystemBundleManifestSchema)(await response.json())
      const entries = await downloadBundle(page.request)

      // THEN: The read IS the archive's own manifest, not a second description
      // of it — an assistant reading file by file and a tool downloading the
      // zip are handed one bundle
      expect(manifest).toEqual(
        JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))) as unknown
      )
      expect(manifest.app.name).toBe('design-system-export-app')

      // AND: Every file it lists is in the archive with its size and digest,
      // and the archive holds nothing the manifest does not list
      for (const file of manifest.files) {
        const bytes = entries.get(file.path)
        expect(bytes, `${file.path} is listed but not in the zip`).toBeDefined()
        expect(bytes?.byteLength, `${file.path} size`).toBe(file.bytes)
        expect(sha256Of(bytes ?? new Uint8Array()), `${file.path} digest`).toBe(file.sha256)
      }
      expect([...entries.keys()].filter((name) => name !== 'manifest.json').toSorted()).toEqual(
        manifest.files.map((file) => file.path).toSorted()
      )
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-028: should answer a listed text file byte for byte, and the same 404 for a binary file, a climbing path and a typo',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app with a full design system, and the archive to
      // compare against
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const manifestResponse = await page.request.get(BUNDLE_PATH)
      expect(manifestResponse.status(), 'the bundle manifest read does not answer').toBe(200)
      const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
        await manifestResponse.json()
      )
      const entries = await downloadBundle(page.request)
      const fileUrl = (path: string) => `${BUNDLE_FILE_PATH}?path=${encodeURIComponent(path)}`

      // WHEN: Each listed TEXT file is read
      const textFiles = manifest.files.filter((file) => isText(file.mediaType))
      expect(textFiles.map((file) => file.path)).toContain('css/theme.css')
      for (const file of textFiles) {
        const response = await page.request.get(fileUrl(file.path))

        // THEN: It answers the archive's bytes for that path, with its type
        expect(response.status(), `${file.path} is not readable`).toBe(200)
        expect(response.headers()['content-type']).toContain(file.mediaType)
        expect(sha256Of(new Uint8Array(await response.body())), `${file.path} digest`).toBe(
          file.sha256
        )
        expect(entries.has(file.path)).toBe(true)
      }

      // WHEN: A binary file of the bundle is asked for. The bundle copies the
      // font files its stylesheet references, so there is one to ask for.
      const binary = manifest.files.find((file) => !isText(file.mediaType))
      expect(binary, 'the bundle holds no binary file to refuse').toBeDefined()
      const refusals = [
        binary?.path ?? 'fonts/missing.woff2',
        '../app.ts',
        'tokens/../../package.json',
        '/etc/passwd',
        'tokens/nope.tokens.json',
      ]

      // THEN: Every one is the SAME 404 — a binary file belongs in the zip and
      // base64 in a text body is a payload nobody can use, and a distinct
      // answer for a climbing path or a binary one would let the read probe
      // what exists
      const answers = await Promise.all(
        refusals.map(async (path) => {
          const response = await page.request.get(fileUrl(path))
          return { path, status: response.status(), body: await response.text() }
        })
      )
      for (const answer of answers) {
        expect(answer.status, `${answer.path} was not refused`).toBe(404)
        expect(answer.body).toBe(answers[0]?.body)
      }

      // AND: A request naming no path at all is refused too
      expect((await page.request.get(BUNDLE_FILE_PATH)).status()).toBeGreaterThanOrEqual(400)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-029: should answer the stylesheet read with the bundle theme CSS and its :root and .dark blocks',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An admin on an app declaring an accent
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The stylesheet is read
      const response = await page.request.get(CSS_PATH)

      // THEN: It is CSS, and it is the bundle's `css/theme.css` byte for byte
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/css')
      const css = await response.text()
      const entries = await downloadBundle(page.request)
      expect(css).toBe(new TextDecoder().decode(entries.get('css/theme.css')))

      // AND: It declares the light variables under `:root` and the dark ones
      // under `.dark`, with shadcn's names
      const blocks = cssBlocks(css)
      const root = blocks.filter((block) => /(^|[\s,(]):root\b/.test(block.selector))
      const dark = blocks.filter((block) => /(^|[\s,(])\.dark\b/.test(block.selector))
      expect(root.map((block) => block.body).join('\n')).toMatch(/--background\s*:/)
      expect(dark.map((block) => block.body).join('\n')).toMatch(/--background\s*:/)

      // AND: An anonymous caller is refused the same 404 as the other reads
      await signOut()
      expect((await page.request.get(CSS_PATH)).status()).toBe(404)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-030: should expose NO write route on any bundle path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in — the most privileged caller, so a 404 here
      // means no write route rather than a refused caller
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: every read answers this caller, so every absence
      // below means "no write route" and not "no route"
      for (const path of BUNDLE_PATHS) {
        expect((await page.request.get(path)).status(), `${path} does not answer`).toBe(200)
      }

      // WHEN/THEN: No mutating verb is answered on any of them. A bundle is a
      // projection of the config; accepting one back would make the console a
      // config editor, which is the line ADR-022 draws.
      for (const path of BUNDLE_PATHS) {
        for (const status of [
          (await page.request.post(path, { data: {} })).status(),
          (await page.request.put(path, { data: {} })).status(),
          (await page.request.patch(path, { data: {} })).status(),
          (await page.request.delete(path)).status(),
        ]) {
          expect([404, 405], `${path} answered a write`).toContain(status)
        }
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-031: should spell the token files of the zip byte for byte as the CLI bundle of the same config spells them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: One config, served to an admin and written to disk for the CLI
      const app = buildFullDesignApp()
      await startServerWithSchema(app, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-ds-spelling-'))
      const dir = join(parent, 'design-system')

      try {
        // WHEN: The bundle is taken from the admin zip and from the CLI
        const zipped = await downloadBundle(page.request)
        const exported = await captureCliCommand(
          'design-system',
          [configPath, '--format', 'bundle', '--output', dir],
          { timeout: 120_000 }
        )
        expect(exported.exitCode, exported.stderr).toBe(0)

        // THEN: The CLI bundle carries the three token files, so the
        // comparison below has something to compare
        const onDisk = (await readdir(join(dir, 'tokens'))).toSorted()
        expect(onDisk).toEqual(['base.tokens.json', 'dark.tokens.json', 'sovrium.resolver.json'])

        // AND: Each one is the same file in both bundles, digest for digest. A
        // bundle is one artefact whatever surface built it, so a tool checking
        // a download against a bundle it already holds sees no difference that
        // is only whitespace; the zip deflates, so the indentation is free.
        for (const name of onDisk) {
          const fromCli = new Uint8Array(await readFile(join(dir, 'tokens', name)))
          const fromZip = zipped.get(`tokens/${name}`)
          expect(fromZip, `tokens/${name} is not in the zip`).toBeDefined()
          expect(sha256Of(fromZip ?? new Uint8Array()), `tokens/${name}`).toBe(sha256Of(fromCli))
        }

        // AND: The spelling both share is the indented one the CLI prints
        const base = new TextDecoder().decode(zipped.get('tokens/base.tokens.json'))
        expect(base).toBe(`${JSON.stringify(JSON.parse(base) as unknown, null, 2)}\n`)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(parent, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-032: should write exactly one design read event for each fetch of the zip, the bundle manifest and the stylesheet, and none for a per-file read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in on an app with a full design system
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const adminId = await sessionUserId(page.request)
      const before = (await designReadsOf(page.request, adminId)).length

      // WHEN: The admin walks the bundle file by file, three text files of it
      for (const path of ['css/theme.css', 'tokens/base.tokens.json', 'DESIGN.md']) {
        const response = await page.request.get(
          `${BUNDLE_FILE_PATH}?path=${encodeURIComponent(path)}`
        )
        expect(response.status(), `${path} is not readable`).toBe(200)
      }

      // THEN: No event. The walk reads a bundle the manifest read already
      // handed over; one row per file would bury the handover itself.
      expect(await designReadsOf(page.request, adminId)).toHaveLength(before)

      // WHEN/THEN: Each whole-bundle handover writes exactly one event naming
      // the caller, over the API transport. The zip is the positive control:
      // without it, the absence above could be an audit log that records
      // nothing at all.
      for (const [index, path] of [ZIP_PATH, BUNDLE_PATH, CSS_PATH].entries()) {
        expect((await page.request.get(path)).status(), `${path} does not answer`).toBe(200)
        const reads = await designReadsOf(page.request, adminId)
        expect(reads, `${path} did not write exactly one event`).toHaveLength(before + index + 1)
        expect(reads.every((entry) => entry.transport === 'api')).toBe(true)
      }

      // AND: A second fetch of the zip is a second handover, and a second event
      expect((await page.request.get(ZIP_PATH)).status()).toBe(200)
      expect(await designReadsOf(page.request, adminId)).toHaveLength(before + 4)
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-033: should give every colour role of the markdown brief its light and its dark value side by side',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app declaring a dark palette over its light one.
      // Both dark values are chromatic, so no default can fill the column.
      await startServerWithSchema(buildDarkDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The brief is fetched, and — as the ORACLE — both token documents.
      // The expected cells are read off the documents the server built, so the
      // spec never re-derives the dark cascade.
      const brief = await page.request.get(MARKDOWN_PATH)
      expect(brief.status()).toBe(200)
      const body = await brief.text()
      const light = (await readDocument(await page.request.get(JSON_PATH)))[
        'color'
      ] as unknown as ColourValueGroup
      const dark = (await readDocument(await page.request.get(`${JSON_PATH}?mode=dark`)))[
        'color'
      ] as unknown as ColourValueGroup

      // THEN: The colour table has a Light and a Dark column, in that order,
      // between the token name and its usage rule
      const header = body
        .split('\n')
        .find((line) => line.startsWith('| Token |') && line.includes('Pairs with'))
      expect(header).toBe('| Token | Light | Dark | Usage | Pairs with |')

      // AND: A sentence tells the reader the Dark column is what the app paints
      // under `.dark`
      expect(body).toMatch(/Dark column[^\n]*`\.dark`/)

      // AND: One row per colour role, each Light cell the light document's
      // value and each Dark cell the dark document's — the brief an agent reads
      // and the token files a tool reads describe the same two schemes
      const rows = colourTableRows(body)
      expect([...rows.keys()].toSorted()).toEqual(Object.keys(light).toSorted())
      for (const [token, cells] of rows) {
        const lightValue = light[token]?.$value
        const darkValue = dark[token]?.$value
        expect(lightValue, `${token} is missing from the light document`).toBeDefined()
        expect(darkValue, `${token} is missing from the dark document`).toBeDefined()
        if (lightValue === undefined || darkValue === undefined) continue
        expect(cells.light, `${token} light`).toBe(formatColorValue(lightValue))
        expect(cells.dark, `${token} dark`).toBe(formatColorValue(darkValue))
      }

      // AND: The declared dark colours are the ones painted, and the light
      // accent keeps its own column
      expect(rows.get('background')?.dark).toBe(DARK_BACKGROUND)
      expect(rows.get('signature')).toEqual({ light: SIGNATURE_HEX, dark: DARK_SIGNATURE })
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-034: should carry the pages in the zip and the bundle manifest only when asked with ?pages=true, answer the bundle alone without it, and refuse an unknown value with a 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a contacts page an admin can export
      await startServerWithSchema(
        {
          ...buildFullDesignApp(),
          pages: [
            {
              name: 'contacts',
              path: '/contacts',
              components: [
                {
                  type: 'text' as const,
                  key: 'contacts-title',
                  element: 'h1' as const,
                  content: 'Contacts',
                },
                {
                  type: 'table' as const,
                  key: 'contact-grid',
                  dataSource: { table: 'contacts' },
                  columns: [{ field: 'name' }],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The zip and the manifest are read without the lens
      const plain = await downloadBundle(page.request)
      const plainManifest = decodeOrThrow(designSystemBundleManifestSchema)(
        await (await page.request.get(BUNDLE_PATH)).json()
      )

      // THEN: Neither carries a page file: the bundle is the plain one
      expect([...plain.keys()].filter((name) => name.startsWith('pages/'))).toEqual([])
      expect(plainManifest.files.filter((file) => file.role === 'page')).toEqual([])

      // WHEN: The zip and the manifest are read with ?pages=true
      const pagedResponse = await page.request.get(`${ZIP_PATH}?pages=true`)
      expect(pagedResponse.status()).toBe(200)
      const paged = readZip(new Uint8Array(await pagedResponse.body()))
      const pagedManifest = decodeOrThrow(designSystemBundleManifestSchema)(
        await (await page.request.get(`${BUNDLE_PATH}?pages=true`)).json()
      )

      // THEN: Both carry the page's drawing, its tree and the node map, each
      // listed with the page role
      for (const name of [
        'pages/contacts.page.html',
        'pages/contacts.tree.json',
        'pages/node-map.json',
      ]) {
        expect(paged.has(name), `${name} is not in the zip`).toBe(true)
        expect(pagedManifest.files.find((file) => file.path === name)?.role).toBe('page')
      }

      // AND: Every file of the plain zip but its manifest is in the paged one,
      // byte for byte: the lens only adds
      for (const [name, bytes] of plain) {
        if (name === 'manifest.json') continue
        expect(sha256Of(paged.get(name) ?? new Uint8Array()), `${name} changed`).toBe(
          sha256Of(bytes)
        )
      }

      // WHEN: Another value is given
      // THEN: It is a 400 naming the one accepted, on both paths
      for (const path of [`${ZIP_PATH}?pages=yes`, `${BUNDLE_PATH}?pages=1`]) {
        const response = await page.request.get(path)
        expect(response.status(), path).toBe(400)
        expect(await response.text(), path).toContain('true')
      }
    }
  )

  test(
    'API-ADMIN-DESIGN-SYSTEM-035: should ignore a query parameter the JSON export and the per-file read do not declare, and answer the same bytes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app with a full design system, and the document
      // and the stylesheet as they are answered without an extra parameter
      await startServerWithSchema(buildFullDesignApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const themeFile = `${BUNDLE_FILE_PATH}?path=css%2Ftheme.css`
      const document = await (await page.request.get(JSON_PATH)).text()
      const theme = await (await page.request.get(themeFile)).text()
      expect(document).toContain(SIGNATURE_HEX)
      expect(theme).toContain(':root')

      // WHEN: The same two are read with a parameter neither declares
      const extraDocument = await page.request.get(`${JSON_PATH}?theme=dark`)
      const extraTheme = await page.request.get(`${themeFile}&version=2`)

      // THEN: Both answer 200 with the same bytes: the name is ignored, never a 400
      expect(extraDocument.status()).toBe(200)
      expect(await extraDocument.text()).toBe(document)
      expect(extraTheme.status()).toBe(200)
      expect(await extraTheme.text()).toBe(theme)

      // AND: The name the export does declare changes its answer, so the
      // equality above is an ignored name and not an export deaf to its query
      const dark = await page.request.get(`${JSON_PATH}?mode=dark`)
      expect(dark.status()).toBe(200)
      expect(await dark.text()).not.toBe(document)
    }
  )
})
