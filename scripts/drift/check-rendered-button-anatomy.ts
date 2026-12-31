#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Rendered Button Anatomy — every element drawn with the button recipe carries
 * the button anatomy ON THE SERVED PAGE, not only where one file can tell.
 *
 * WHY
 * ---
 * `design.density.controls: scaled` re-sizes controls with CSS keyed on
 * `[data-slot="button"][data-size=…]` (DEC-1310). A button drawn with the
 * recipe but without that stamp keeps its built-in size while every other
 * button follows the scale. `sovrium/button-recipe-anatomy`
 * (`eslint/rules/button-recipe-anatomy.ts`) fails the case one file shows: a
 * recipe call in a JSX `className`. It cannot see a recipe string built in
 * another file, a stamp hoisted into a spread, or a renderer that drops the
 * attributes on the way to the markup. This check reads the markup itself.
 *
 * WHAT IT READS
 * -------------
 * Server-rendered pages, offline (no server, no database), through the same
 * `renderPage` the server answers with: every page of the design-system
 * reference apps (`specs/design-system/fixtures/reference-app.ts`, one page per
 * component type: the per-type specimen) and every page of every template
 * under `src/templates/`, and each of their hosted forms through
 * `renderFormPage`, which serves a form at its own route. A `:param` route is drawn at a sample address, as the
 * design-system specimens draw them, and every page is drawn for a signed-in
 * `admin`, so a gated page draws its content rather than a redirect. A page
 * that renders nothing at its sample address (a record page whose sample row
 * does not exist) is counted and printed, never silently dropped.
 *
 * A button-recipe element is any opening tag whose class list holds
 * `group/button`: both recipes (`computeButtonDefaultClasses` and the part
 * recipe of `button-variant-classes.ts`) open with it, and nothing else emits
 * it. The SSR markup of an island counts too: it is what a page is served
 * before the island mounts.
 *
 * WHAT IT REPORTS (the lint rule's three findings, on markup)
 * -----------------------------------------------------------
 * - `missing-anatomy`: no `data-slot` at all. Another slot (`popover-trigger`,
 *   `alert-dialog-action`, …) is another anatomy and is accepted, as the rule
 *   accepts it.
 * - `missing-size`: `data-slot="button"`, no `data-size`, and a class list that
 *   IS a recipe drawing a size other than `default` (an absent size reads as
 *   the default one, as the scaled block reads it).
 * - `wrong-size`: `data-slot="button"` and a class list that IS a recipe (one
 *   variant, size and state of either recipe, a submit's `btn-<variant>`
 *   included) whose size differs from the stamped `data-size`.
 *
 * A class list the recipe tables do not reproduce exactly (an author class
 * merged in, a host's own classes) has no known size, so only
 * `missing-anatomy` applies to it, exactly as the lint rule reads a className
 * that adds classes to the recipe.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * - The operator console: its pages are mounted over the operator's own data
 *   and system reads, which need a running server. Its chrome is source the
 *   lint rule reads, and its config draws the same component types the
 *   reference app specimens here.
 * - Markup an island draws only AFTER it mounts. The SSR skeleton is read; the
 *   live tree is the E2E tier's.
 * - A page a template only reaches with data (a record page's real row).
 *
 * Enforcing, with no baseline: the first run on main found no case. A floor on
 * the pages drawn and the recipe elements seen, plus a canary run of the
 * detector on a stripped button, make a blind run throw instead of passing.
 */

import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { loadConfigForValidationWithSources } from '@/cli/commands/validate'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { renderFormPage } from '@/presentation/render/forms/form-renderer'
import { renderPage } from '@/presentation/render/page/render-page'
import {
  designSystemReferenceApp,
  uiKitReferenceApp,
} from '../../specs/design-system/fixtures/reference-app'
import { assertFloor } from '../lib/drift/floors'
import { listSubdirsSync } from '../lib/drift/walk'
import { TEMPLATES_ROOT, templatesRootAbsolute } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'
import type { App } from '@/domain/models/app'
import type {
  ButtonSize,
  ButtonState,
  ButtonVariant,
} from '@/presentation/design/button-default-classes'
import type {
  PartButtonSize,
  PartButtonVariant,
} from '@/presentation/design/button-variant-classes'

const CHECK = 'Rendered Button Anatomy'

/** The class every button recipe opens with, and nothing else emits. */
const RECIPE_MARK = 'group/button'

const BUTTON_VARIANTS: readonly ButtonVariant[] = [
  'default',
  'destructive',
  'outline',
  'secondary',
  'ghost',
  'link',
  'fab',
]
const BUTTON_SIZES: readonly ButtonSize[] = [
  'xs',
  'sm',
  'default',
  'lg',
  'icon',
  'icon-xs',
  'icon-sm',
  'icon-lg',
]
const BUTTON_STATES: readonly ButtonState[] = ['default', 'disabled', 'loading']
const PART_VARIANTS: readonly PartButtonVariant[] = [
  'default',
  'secondary',
  'outline',
  'ghost',
  'destructive',
  'link',
]
const PART_SIZES: readonly PartButtonSize[] = ['default', 'sm', 'icon-xs', 'icon-sm']

const normaliseClasses = (classes: string): string => classes.trim().split(/\s+/).join(' ')

/**
 * Every class list a recipe draws on its own, mapped to the size it draws.
 * A `fab` draws one size at every `size`, so its rows carry no size and are
 * left out: a stamp on a fab cannot be read as wrong.
 */
export const recipeSizes = (): ReadonlyMap<string, string> => {
  const rows = new Map<string, string>()
  BUTTON_VARIANTS.filter((variant) => variant !== 'fab').forEach((variant) =>
    BUTTON_SIZES.forEach((size) =>
      BUTTON_STATES.forEach((state) => {
        const recipe = computeButtonDefaultClasses({ variant, size, state })
        rows.set(normaliseClasses(recipe), size)
        // A form submit naming its variant adds the legacy modifier.
        if (variant !== 'default') rows.set(normaliseClasses(`${recipe} btn-${variant}`), size)
      })
    )
  )
  PART_VARIANTS.forEach((variant) =>
    PART_SIZES.forEach((size) =>
      rows.set(normaliseClasses(computePartButtonClasses({ variant, size })), size)
    )
  )
  return rows
}

export type AnatomyFindingKind = 'missing-anatomy' | 'missing-size' | 'wrong-size'

export interface AnatomyFinding {
  readonly kind: AnatomyFindingKind
  /** The opening tag, cut to a readable length. */
  readonly tag: string
  readonly detail: string
}

const OPENING_TAG = /<[a-zA-Z][\w-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/g

const attribute = (tag: string, name: string): string | undefined => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return match?.[1]
}

const decodeEntities = (value: string): string =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

const TAG_SHOWN = 220

/** Every button-recipe element of `html` whose anatomy is missing or wrong. */
export const findAnatomyFindings = (
  html: string,
  sizes: ReadonlyMap<string, string> = recipeSizes()
): {
  readonly elements: number
  readonly findings: readonly AnatomyFinding[]
} => {
  const tags = Array.from(html.matchAll(OPENING_TAG), (match) => match[0]).filter((tag) => {
    const classes = attribute(tag, 'class')
    return classes !== undefined && classes.split(/\s+/).includes(RECIPE_MARK)
  })
  const findings = tags.flatMap((tag): readonly AnatomyFinding[] => {
    const shown = tag.length > TAG_SHOWN ? `${tag.slice(0, TAG_SHOWN)}…` : tag
    const slot = attribute(tag, 'data-slot')
    if (slot === undefined) return [{ kind: 'missing-anatomy', tag: shown, detail: 'no data-slot' }]
    if (slot !== 'button') return []
    const recipeSize = sizes.get(normaliseClasses(decodeEntities(attribute(tag, 'class') ?? '')))
    const stamped = attribute(tag, 'data-size')
    if (recipeSize === undefined) return []
    if (stamped === undefined)
      return recipeSize === 'default'
        ? []
        : [{ kind: 'missing-size', tag: shown, detail: `the recipe draws "${recipeSize}"` }]
    return stamped === recipeSize
      ? []
      : [
          {
            kind: 'wrong-size',
            tag: shown,
            detail: `data-size="${stamped}" on a recipe drawing "${recipeSize}"`,
          },
        ]
  })
  return { elements: tags.length, findings }
}

/** One app of the corpus: where it comes from, and its config before the decode. */
interface CorpusApp {
  readonly source: string
  readonly load: () => Promise<{
    readonly parsed: unknown
    readonly refSources?: ReadonlyMap<string, string>
  }>
}

const TEMPLATES_DIR = templatesRootAbsolute()

/**
 * The template directories holding an `app.yaml`, through the walk kit's
 * listing: an unreadable templates root throws rather than reading as a
 * corpus with no templates in it.
 */
const templateSlugs = (): readonly string[] =>
  listSubdirsSync(TEMPLATES_DIR)
    .filter((dir) => existsSync(join(dir, 'app.yaml')))
    .map((dir) => basename(dir))

const corpusApps = (): readonly CorpusApp[] => [
  {
    source: 'specs/design-system/fixtures/reference-app.ts (designSystemReferenceApp)',
    load: async () => ({ parsed: designSystemReferenceApp }),
  },
  {
    source: 'specs/design-system/fixtures/reference-app.ts (uiKitReferenceApp)',
    load: async () => ({ parsed: uiKitReferenceApp }),
  },
  ...templateSlugs().map((slug) => ({
    source: `${TEMPLATES_ROOT}/${slug}`,
    load: () => loadConfigForValidationWithSources(join(TEMPLATES_DIR, slug, 'app.yaml')),
  })),
]

const decodeCorpusApp = async (corpus: CorpusApp): Promise<App> => {
  const { parsed, refSources } = await corpus.load()
  const decoded = decodeAppConfigObject(parsed, refSources ? { refSources } : {})
  if (!decoded.valid)
    throw new Error(`${CHECK}: ${corpus.source} does not decode, so it cannot be rendered`)
  return decoded.app
}

/** A `:param` route, drawn at a sample address. */
const sampleAddress = (path: string): string => path.replaceAll(/:[A-Za-z_]\w*/g, 'sample')

/** Who every page is drawn for: an admin, so a gated page draws its content. */
const VIEWER = {
  userId: 'rendered-button-anatomy',
  role: 'admin',
  email: 'admin@example.com',
  name: 'Admin',
}

interface PageReading {
  readonly source: string
  readonly path: string
  readonly elements: number
  readonly findings: readonly AnatomyFinding[]
}

const readApp = async (
  corpus: CorpusApp,
  sizes: ReadonlyMap<string, string>
): Promise<{ readonly pages: readonly PageReading[]; readonly undrawn: readonly string[] }> => {
  const app = await decodeCorpusApp(corpus)
  const paths = (app.pages ?? []).map((page) => sampleAddress(String(page.path)))
  const pagesDrawn = await Promise.all(
    paths.map(async (path) => {
      const html = await renderPage(app, path, { session: VIEWER, sampleAddress: true })
      return { path, html: typeof html === 'string' ? html : undefined }
    })
  )
  // A hosted form is served at its own route, by its own renderer, not as a page.
  const formsDrawn = (app.forms ?? []).map((form) => ({
    path: `form "${form.name}"`,
    html: renderFormPage(app, form) as string | undefined,
  }))
  const drawn = [...pagesDrawn, ...formsDrawn]
  return {
    pages: drawn.flatMap(({ path, html }) =>
      html === undefined
        ? []
        : [{ source: corpus.source, path, ...findAnatomyFindings(html, sizes) }]
    ),
    undrawn: drawn
      .filter(({ html }) => html === undefined)
      .map(({ path }) => `${corpus.source} ${path}`),
  }
}

/** Well under the number of pages and forms drawn: below it is a broken walk. */
const MIN_PAGES = 200
/** Well under the number of recipe elements seen. */
const MIN_ELEMENTS = 400

/** A stripped button the detector must report, run before the corpus is trusted. */
const assertDetectorCanary = (sizes: ReadonlyMap<string, string>): void => {
  const small = computeButtonDefaultClasses({ size: 'sm' })
  const probe = [
    `<button class="${small}">no anatomy</button>`,
    `<button data-slot="button" class="${small}">no size</button>`,
    `<button data-slot="button" data-size="lg" class="${small}">wrong size</button>`,
    `<button data-slot="button" data-size="sm" class="${small}">clean</button>`,
  ].join('')
  const kinds = findAnatomyFindings(probe, sizes).findings.map((finding) => finding.kind)
  if (kinds.join(',') !== 'missing-anatomy,missing-size,wrong-size')
    throw new Error(
      `${CHECK}: the detector canary read [${kinds.join(', ')}] on three stripped buttons and a ` +
        'clean one, so the markup scan is blind and its silence on the corpus means nothing'
    )
}

export const runRenderedButtonAnatomy = async (): Promise<DriftOutcome> => {
  const sizes = recipeSizes()
  assertDetectorCanary(sizes)
  const readings = await Promise.all(corpusApps().map((corpus) => readApp(corpus, sizes)))
  const pages = readings.flatMap((reading) => reading.pages)
  const undrawn = readings.flatMap((reading) => reading.undrawn)
  const elements = pages.reduce((total, page) => total + page.elements, 0)
  assertFloor({
    check: CHECK,
    name: 'rendered pages',
    actual: pages.length,
    min: MIN_PAGES,
    why: 'Every reference-app and template page is drawn offline; a sharp drop means the corpus walk or the renderer stopped reaching pages.',
  })
  assertFloor({
    check: CHECK,
    name: 'button-recipe elements',
    actual: elements,
    min: MIN_ELEMENTS,
    why: `Elements are recognised by the recipe's "${RECIPE_MARK}" class; a sharp drop means the mark changed and the scan reads nothing.`,
  })
  const failing = pages.filter((page) => page.findings.length > 0)
  const census =
    `${CHECK}: ${elements} button-recipe element(s) on ${pages.length} rendered page(s) of ` +
    `${readings.length} app(s); ${undrawn.length} page(s) render nothing at their sample address` +
    (undrawn.length > 0 ? ` (${undrawn.join('; ')})` : '')
  if (failing.length === 0) return { ok: true, report: `${census}. Every one carries its anatomy.` }
  const lines = failing.flatMap((page) => [
    `  ${page.source} ${page.path}`,
    ...page.findings.map((finding) => `    ${finding.kind} (${finding.detail}): ${finding.tag}`),
  ])
  return {
    ok: false,
    report: [
      `${census}.`,
      `${failing.reduce((total, page) => total + page.findings.length, 0)} element(s) drawn with the button recipe miss their anatomy (data-slot="button" and the data-size its recipe draws, DEC-1310):`,
      ...lines,
      'Stamp them where they are drawn: spread buttonSlotAttributes(size) beside the recipe, or spell data-slot/data-size beside a part recipe.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = await runRenderedButtonAnatomy()
    if (outcome.ok) console.log(outcome.report)
    else printStderr(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error: unknown) {
    printStderr(
      `check-rendered-button-anatomy failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(2)
  }
}
