/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the pure half of `capture-console.ts`.
 *
 * Everything here is arithmetic or parsing — no browser. The browser half is
 * exercised by the smoke run recorded in that file's header, because a unit
 * test that launched Chromium would be an E2E test wearing the wrong extension.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { parseEnvCredentials, resolveCredentials, UNLOCK_CSS } from './browser-context'
import { contentTypeFor, serveBoards, parseArgs, REQUIRED_BOARD_FONTS } from './capture-console'
import { fileNameFor } from './capture-file-names'
import {
  buildManifest,
  isFolderComplete,
  readManifestFile,
  writeManifest,
  type PageMetrics,
} from './capture-manifest'
import { planParts } from './capture-policy'
import {
  parseRoutesDocument,
  resolveCaptureOptions,
  selectTargets,
  targetsFromBoardMap,
  type CaptureTarget,
} from './capture-targets'
import { manifestExtras, targetsFromPairMap } from './capture-targets'
import { isIgnoredForSettle } from './page-settle'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

/** A minimal capture target, for the selection cases. */
const captureTarget = (slug: string) => ({ slug, path: `/${slug}` })

/** A fresh empty directory, so each case starts from nothing. */
const scratch = (): string => trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-capture-console-')))

/**
 * Declarations of the unlock's first rule, as `property -> value`.
 *
 * Parsed rather than string-matched so that reordering or reformatting the rule
 * does not fail the test, while re-introducing the `overflow` SHORTHAND does —
 * which is the one edit these tests exist to catch.
 */
/** The declarations of ONE rule of the unlock, selected by a substring of it. */
const unlockRule = (selectorPart: string): Readonly<Record<string, string>> => {
  const rule = UNLOCK_CSS.split('}')
    .map((chunk) => `${chunk}}`)
    .find((chunk) => chunk.includes(selectorPart))
  const body = /\{([^}]*)\}/.exec(rule ?? '')?.[1] ?? ''
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [property, ...rest] = d.split(':')
        return [(property ?? '').trim(), rest.join(':').trim()]
      })
  )
}

const unlockDeclarations = (): Readonly<Record<string, string>> => {
  const body = /\{([^}]*)\}/.exec(UNLOCK_CSS)?.[1] ?? ''
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [property, ...rest] = d.split(':')
        return [(property ?? '').trim(), rest.join(':').trim()]
      })
  )
}

/**
 * A complete {@link PageMetrics}, so a test says only what it is about.
 *
 * `documentHeight` defaults to the content height and `viewportFloored` to
 * false — the ordinary page, taller than the window. A test about the floor
 * overrides both.
 */
const metrics = (width: number, height: number, floored = false): PageMetrics => ({
  width,
  height,
  documentHeight: floored ? Math.max(height, 900) : height,
  viewportFloored: floored,
})

describe('buildManifest — cssWidth is measured, viewportWidth is requested', () => {
  const at = new Date('2026-09-11T12:00:00.000Z')
  const build = (width: number, viewportWidth = 1440) =>
    buildManifest({
      scheme: 'light',
      metrics: metrics(width, 2840),
      files: ['light.png'],
      parts: 0,
      dpr: 2,
      maxPartHeight: 8000,
      viewportWidth,
      now: at,
    })

  test('records the MEASURED document width as cssWidth', () => {
    expect(build(1440).cssWidth).toBe(1440)
  })

  test('records the REQUESTED viewport separately, and does not conflate them', () => {
    // Written from the request, `cssWidth` would read 1440 for a document that is
    // 1817 CSS px wide: a manifest agreeing with itself while disagreeing with the
    // PNG beside it.
    const manifest = build(1817)
    expect(manifest.cssWidth).toBe(1817)
    expect(manifest.viewportWidth).toBe(1440)
    expect(manifest.cssWidth).not.toBe(manifest.viewportWidth)
  })

  test('on a healthy page the two agree, which is the signal', () => {
    const manifest = build(1440)
    expect(manifest.cssWidth).toBe(manifest.viewportWidth)
  })

  test('rounds a fractional measurement rather than writing a float', () => {
    expect(build(1439.6).cssWidth).toBe(1440)
    expect(
      buildManifest({
        scheme: 'light',
        metrics: metrics(1440, 2839.4),
        files: ['light.png'],
        parts: 0,
        dpr: 2,
        maxPartHeight: 8000,
        viewportWidth: 1440,
        now: at,
      }).cssHeight
    ).toBe(2839)
  })

  test('carries the scheme, dpr, parts and file list through unchanged', () => {
    const manifest = buildManifest({
      scheme: 'dark',
      metrics: metrics(1440, 9000),
      files: ['dark.part1.png', 'dark.part2.png'],
      parts: 2,
      dpr: 1,
      maxPartHeight: 8000,
      viewportWidth: 1440,
      now: at,
    })
    expect(manifest).toEqual({
      scheme: 'dark',
      dpr: 1,
      cssWidth: 1440,
      viewportWidth: 1440,
      cssHeight: 9000,
      parts: 2,
      maxPartHeight: 8000,
      viewportFloored: false,
      files: ['dark.part1.png', 'dark.part2.png'],
      capturedAt: '2026-09-11T12:00:00.000Z',
    })
  })
})

describe('resolveCaptureOptions', () => {
  const defaults = { dpr: 2, maxPartHeight: 8000 }

  test('the built-in default applies when nothing else speaks', () => {
    expect(resolveCaptureOptions({ defaults, perSlug: undefined, explicit: {} })).toEqual(defaults)
  })

  test('a per-slug block beats the default, so a FLAGLESS recapture is correct', () => {
    // The whole point of the board-map field: nobody has to remember the flags.
    expect(
      resolveCaptureOptions({
        defaults,
        perSlug: { dpr: 1, maxPartHeight: 4000 },
        explicit: {},
      })
    ).toEqual({ dpr: 1, maxPartHeight: 4000 })
  })

  test('an EXPLICIT flag beats the per-slug block', () => {
    // An operator deliberately re-shooting one page at another scale is not
    // overruled by a file.
    expect(
      resolveCaptureOptions({
        defaults,
        perSlug: { dpr: 1, maxPartHeight: 4000 },
        explicit: { dpr: 2 },
      })
    ).toEqual({ dpr: 2, maxPartHeight: 4000 })
  })

  test('the two options resolve independently', () => {
    expect(
      resolveCaptureOptions({ defaults, perSlug: { maxPartHeight: 4000 }, explicit: {} })
    ).toEqual({ dpr: 2, maxPartHeight: 4000 })
  })
})

describe('parseArgs — the capture flags', () => {
  test('records a flag only when it was WRITTEN, never at its default value', () => {
    // A `--dpr` left at its default is indistinguishable from an absent flag by
    // value alone, and would silently overrule every per-slug entry.
    expect(parseArgs(['--out', 'x']).explicitCapture).toEqual({})
    expect(parseArgs(['--out', 'x', '--dpr', '2']).explicitCapture).toEqual({ dpr: 2 })
    expect(parseArgs(['--out', 'x', '--max-part-height', '4000']).explicitCapture).toEqual({
      maxPartHeight: 4000,
    })
  })

  test('--require-board-fonts is off unless asked for', () => {
    expect(parseArgs(['--out', 'x']).requireBoardFonts).toBe(false)
    expect(parseArgs(['--out', 'x', '--require-board-fonts']).requireBoardFonts).toBe(true)
  })

  test('the RETIRED --fonts-online fails loudly rather than being ignored', () => {
    // Silently accepting it would leave a scripted invocation running with no
    // font guard at all, which is worse than the flag failing every route.
    expect(() => parseArgs(['--out', 'x', '--fonts-online'])).toThrow(/--require-board-fonts/)
  })
})

describe('REQUIRED_BOARD_FONTS', () => {
  test("names the product's two variable faces, Geist and Geist Mono since the shadcn flip", () => {
    expect(REQUIRED_BOARD_FONTS).toEqual(['Geist Variable', 'Geist Mono Variable'])
  })
})

describe('UNLOCK_CSS — the axis is vertical-only', () => {
  test('frees the vertical axis, which is the whole point of the unlock', () => {
    // Without this the shell's `h-screen overflow-hidden` leaves `fullPage`
    // capturing exactly one viewport.
    expect(unlockDeclarations()['overflow-y']).toBe('visible !important')
  })

  test('pins the horizontal axis to hidden', () => {
    // Not cosmetic: a flex item whose overflow is `visible` takes
    // `min-width: auto`, so `#admin-surface-content` grows to its content's
    // min-content width and everything inside it is laid out too wide. A
    // non-visible overflow puts the automatic minimum size back to zero.
    expect(unlockDeclarations()['overflow-x']).toBe('hidden !important')
  })

  test('NEVER uses the `overflow` shorthand — that is the regression', () => {
    // `overflow: visible !important` captured five pages at 1455-1817 CSS px
    // against a live document of 1440. The shorthand is the defect itself, so
    // it is banned by name rather than by its effect.
    expect(Object.keys(unlockDeclarations())).not.toContain('overflow')
    expect(UNLOCK_CSS).not.toMatch(/(^|[\s;{])overflow\s*:/)
  })

  test('keeps the height unlocked, which the vertical axis now depends on', () => {
    // With `overflow-x: hidden` beside it, `overflow-y: visible` COMPUTES to
    // `auto` — CSS refuses `visible` on one axis next to a non-visible other.
    // An auto-overflow box only avoids clipping because it has no height
    // constraint, so these two stop being belt-and-braces and become required.
    const declarations = unlockDeclarations()
    expect(declarations['height']).toBe('auto !important')
    expect(declarations['max-height']).toBe('none !important')
  })

  test('applies to the four selectors the shell actually uses', () => {
    const selector = UNLOCK_CSS.split('{')[0]?.trim() ?? ''
    for (const part of ['html', 'body', '.h-screen', '#admin-surface-content'])
      expect(selector).toContain(part)
  })

  test('still removes the OS scrollbars on both engines', () => {
    expect(UNLOCK_CSS).toContain('scrollbar-width: none !important')
    expect(UNLOCK_CSS).toContain('::-webkit-scrollbar')
  })
})

describe('planParts', () => {
  test('returns no parts when the page fits', () => {
    expect(planParts(7999, 8000)).toEqual([])
    expect(planParts(8000, 8000)).toEqual([])
  })

  test('tiles the document exactly, with no overlap and no gap', () => {
    const parts = planParts(20_000, 8000)
    expect(parts).toHaveLength(3)
    expect(parts.map((p) => p.y)).toEqual([0, 6667, 13_334])
    // Contiguity: every band starts where the previous one ended.
    for (const [i, part] of parts.entries()) {
      if (i === 0) continue
      const previous = parts[i - 1]
      expect(part.y).toBe((previous?.y ?? 0) + (previous?.height ?? 0))
    }
    // Coverage: the last band ends exactly at the document height.
    const last = parts.at(-1)
    expect((last?.y ?? 0) + (last?.height ?? 0)).toBe(20_000)
  })

  test('never emits a band above the maximum', () => {
    for (const height of [8001, 12_345, 39_522, 100_000]) {
      for (const part of planParts(height, 8000)) expect(part.height).toBeLessThanOrEqual(8000)
    }
  })

  test('numbers parts from 1, matching the partN file name', () => {
    expect(planParts(16_001, 8000).map((p) => p.index)).toEqual([1, 2, 3])
  })

  test('the count is ceil(height / max)', () => {
    expect(planParts(39_522, 8000)).toHaveLength(5)
    expect(planParts(8001, 8000)).toHaveLength(2)
  })

  test('a non-positive height yields no parts rather than throwing', () => {
    expect(planParts(0, 8000)).toEqual([])
    expect(planParts(Number.NaN, 8000)).toEqual([])
  })

  test('a non-positive maximum is a programming error, not a silent no-split', () => {
    expect(() => planParts(10_000, 0)).toThrow(/must be positive/)
  })
})

describe('fileNameFor', () => {
  test('names an unsplit capture by its scheme alone', () => {
    expect(fileNameFor('light')).toBe('light.png')
    expect(fileNameFor('dark')).toBe('dark.png')
  })

  test('names a split capture with its 1-based part index', () => {
    expect(fileNameFor('light', 1)).toBe('light.part1.png')
    expect(fileNameFor('dark', 6)).toBe('dark.part6.png')
  })
})

describe('parseRoutesDocument', () => {
  test('accepts the bare-array shape', () => {
    expect(parseRoutesDocument([{ route: '/design-system', slug: 'design-system' }])).toEqual([
      { slug: 'design-system', path: '/design-system' },
    ])
  })

  test('accepts the { routes: [...] } envelope routes.json actually uses', () => {
    const doc = {
      total: 1,
      routes: [{ route: '/design-system/brand', slug: 'x', group: 'console' }],
    }
    expect(parseRoutesDocument(doc)).toEqual([
      { slug: 'x', path: '/design-system/brand', group: 'console' },
    ])
  })

  test('derives a missing slug from the route rather than failing', () => {
    expect(parseRoutesDocument([{ route: '/design-system/components/site-header' }])[0]?.slug).toBe(
      'design-system--components--site-header'
    )
  })

  test('refuses a row with no route, naming the index', () => {
    expect(() => parseRoutesDocument([{ slug: 'x' }])).toThrow(/routes\[0\]/)
  })

  test('refuses a document that is neither shape', () => {
    expect(() => parseRoutesDocument({ items: [] })).toThrow(/must be an array/)
  })
})

describe('parseArgs — --mount-prefix', () => {
  const base = ['--out', '/tmp/x']

  test('defaults to no mount', () => {
    expect(parseArgs(base).mountPrefix).toBe('')
  })

  test('normalizes the value it was given', () => {
    expect(parseArgs([...base, '--mount-prefix', '_admin/']).mountPrefix).toBe('/_admin')
    expect(parseArgs([...base, '--mount-prefix=/_admin']).mountPrefix).toBe('/_admin')
  })

  test('refuses to combine with --boards, where there is no mount to move onto', () => {
    expect(() => parseArgs([...base, '--boards', '/tmp/b', '--mount-prefix', '/_admin'])).toThrow(
      /console-mode flag/
    )
  })

  test('tolerates --mount-prefix / beside --boards, since it names no mount', () => {
    expect(parseArgs([...base, '--boards', '/tmp/b', '--mount-prefix', '/']).mountPrefix).toBe('')
  })
})

describe('parseRoutesDocument — the capture block', () => {
  test('carries a per-route capture block through, and omits the key when absent', () => {
    const [pinned, plain] = parseRoutesDocument([
      {
        route: '/design-system/components/pricing-table',
        capture: { dpr: 1, maxPartHeight: 16_000 },
      },
      { route: '/design-system/components/hero' },
    ])
    expect(pinned?.capture).toEqual({ dpr: 1, maxPartHeight: 16_000 })
    expect(plain).not.toHaveProperty('capture')
  })

  test('reads it through the SAME parser the board map uses', () => {
    // One parser, so a block means the same thing wherever it is written and a
    // shape error is reported the same way. Two readers would drift.
    expect(() => badRoute({ maxPartHeight: '4000' })).toThrow(/capture\.maxPartHeight/)
    expect(() => badRoute({ dpr: 0 })).toThrow(/capture\.dpr/)
    expect(() => badRoute([])).toThrow(/`capture` must be an object/)
  })

  test('THE REAL ROUTE LIST matches the table exactly — no block today', () => {
    // Both halves in one test, because only one of them is live while the table
    // is empty and the other is the rule for when it is not:
    //
    // - the SET equality fails the moment `routes.json` gains a block that
    //   nobody added to PINNED. That is the live guard, and it is what stops
    //   this table from quietly ceasing to describe the map.
    // - the per-row check is zero iterations today and becomes the assertion
    //   the moment a pin returns.
    expect(capturePinned(realRoutes())).toEqual(
      PINNED.filter((row) => row.route !== undefined).map(({ slug }) => slug)
    )
    const byslug = new Map(realRoutes().map((target) => [target.slug, target]))
    for (const { slug, route } of PINNED)
      if (route === undefined) expect(byslug.get(slug)).not.toHaveProperty('capture')
      else expect(byslug.get(slug)?.capture).toEqual(route)
  })
})

describe('the two maps agree, except where the asymmetry is deliberate', () => {
  test('every slug in BOTH maps resolves to the same band, or is a KNOWN exception', () => {
    // A block on one side only is usually a defect: the two sides of a pair would
    // then be captured with different options.
    //
    // But it is not ALWAYS the defect, and asserting plain equality here would be
    // a test that lies. `code` and `code-editor` carry a board block and no route
    // block ON PURPOSE — their board blocks exist to match what the console's
    // default already does, and adding the same block to the console side turns a
    // matching 2/2 pair into a 3-against-2 mismatch; see PINNED.
    //
    // So the exceptions are enumerated rather than tolerated. A NEW divergence
    // still fails, which is the whole point; only these two are allowed, and
    // only in this direction.
    const allowed = new Set(PINNED.filter((row) => row.route === undefined).map((row) => row.slug))
    expect(divergentSlugs(realRoutes(), realBoards(), allowed)).toEqual([])
  })

  test('and the intersection is not empty, so the agreement is not vacuous', () => {
    // Without this the test above passes on two maps that share no slug at all
    // — which is what a renamed slug or a mis-resolved path would produce.
    const boards = new Set(realBoards().map((target) => target.slug))
    // The five fixed design-system pages, each with its board.
    expect(realRoutes().filter((route) => boards.has(route.slug)).length).toBe(5)
  })

  test('THE EXCEPTION LIST IS EMPTY, and that is asserted rather than assumed', () => {
    // It was not always. `code` and `code-editor` carried a board block and no
    // route block until the rail-tail spacer merge dropped their console pages
    // under the 8000 ceiling; now both sides carry the same band and nothing is
    // asymmetric.
    //
    // The MECHANISM stays. An asymmetry is still expressible — a row whose
    // `route` is undefined — but it now has to be ADDED deliberately, and this
    // assertion is what makes that edit visible in review rather than silent.
    expect(PINNED.filter((row) => row.route === undefined)).toEqual([])
    // No per-row loop here: it would be zero iterations today, and the
    // agreement test above already asserts route-equals-board over the REAL
    // maps for any pin that is ever added.
  })

  test('and the closed-list rule still works, proved on a FIXTURE', () => {
    // Exercised against synthetic maps precisely BECAUSE the real allowed list
    // is empty: a rule that only ever runs over an empty set is a rule nobody
    // is testing, and it would rot unnoticed until the day an exception is
    // added back. These four assertions are the whole contract.
    const band = { dpr: 1, maxPartHeight: 4000 }
    const none = new Set<string>()

    // agreeing bands never diverge…
    expect(divergentSlugs([oneRoute('a', band)], [oneBoard('a', band)], none)).toEqual([])
    // …a one-sided block does…
    expect(divergentSlugs([oneRoute('a')], [oneBoard('a', band)], none)).toEqual(['a'])
    // …a different band does…
    expect(
      divergentSlugs([oneRoute('a', { dpr: 1, maxPartHeight: 8000 })], [oneBoard('a', band)], none)
    ).toEqual(['a'])
    // …and an ALLOWED slug is excused, which is the mechanism itself.
    expect(divergentSlugs([oneRoute('a')], [oneBoard('a', band)], new Set(['a']))).toEqual([])
  })
})

/** One synthetic route target, with or without a capture block. */
const oneRoute = (slug: string, capture?: Band): CaptureTarget =>
  parseRoutesDocument([
    { route: `/${slug}`, slug, ...(capture ? { capture } : {}) },
  ])[0] as CaptureTarget

/** One synthetic board target, with or without a capture block. */
const oneBoard = (slug: string, capture?: Band): CaptureTarget =>
  targetsFromBoardMap({
    boards: { [slug]: { light: 'X.dc.html', ...(capture ? { capture } : {}) } },
  })[0] as CaptureTarget

/**
 * Slugs present in BOTH maps whose bands disagree, minus the allowed ones.
 *
 * Extracted so the rule can be exercised against a FIXTURE as well as against
 * the real maps. The allowed list is empty today, and a rule that is only ever
 * run over an empty set is a rule nobody is testing — see the fixture test.
 */
type Band = { dpr: number; maxPartHeight: number }

const divergentSlugs = (
  routes: readonly CaptureTarget[],
  boards: readonly CaptureTarget[],
  allowed: ReadonlySet<string>
): readonly string[] => {
  const byBoard = new Map(boards.map((target) => [target.slug, target.capture]))
  return routes
    .filter((route) => byBoard.has(route.slug) && !allowed.has(route.slug))
    .filter(
      (route) =>
        JSON.stringify(route.capture ?? null) !== JSON.stringify(byBoard.get(route.slug) ?? null)
    )
    .map((route) => route.slug)
}

/** A one-entry board map carrying an arbitrary `capture` block. */
const bad = (capture: unknown): readonly CaptureTarget[] =>
  targetsFromBoardMap({ boards: { x: { light: 'X.dc.html', capture } } })

/** A one-entry ROUTE list carrying an arbitrary `capture` block. */
const badRoute = (capture: unknown): readonly CaptureTarget[] =>
  parseRoutesDocument([{ route: '/x', slug: 'x', capture }])

/** The real board map, as the capture reads it. */
const realBoards = (): readonly CaptureTarget[] =>
  targetsFromBoardMap(
    JSON.parse(readFileSync(new URL('./board-map.json', import.meta.url), 'utf8')) as unknown
  )

/** The real console route list, as the capture reads it. */
const realRoutes = (): readonly CaptureTarget[] =>
  parseRoutesDocument(
    JSON.parse(
      readFileSync(new URL('./design-system-routes.json', import.meta.url), 'utf8')
    ) as unknown
  )

/** Every slug in a target list that carries a capture block, sorted. */
const capturePinned = (targets: readonly CaptureTarget[]): readonly string[] =>
  targets
    .filter((target) => target.capture !== undefined)
    .map((target) => target.slug)
    .sort()

/**
 * The slugs whose two sides do not align at the defaults — EMPTY today.
 *
 * ## Pins are transient, and this table is the record of that
 *
 * A pin exists because two page heights fall on opposite sides of a capture
 * boundary. Both heights move, so a pin is a statement about a moment, not a
 * property of a page: an edit of either side can make it useless, or HARMFUL, when
 * one side splits at the pinned band and the other does not.
 *
 * `compare-captures.ts` reports a spent pin. That report is the mechanism that makes a pin
 * safe to keep: nothing about a stale pin looks wrong from the outside — it
 * keeps producing a matched pair, via a band nobody needs — so without a tool
 * naming it, a pin is permanent by default.
 *
 * ## The rule this table exists to carry
 *
 * Update it when a pin is ADDED or REMOVED, in the same change as the map. It
 * must never be left describing a map that has changed: a table claiming seven
 * pins over two empty maps fails loudly today, which is the good case, but the
 * reverse — a table claiming nothing while a map carries a block — would pass
 * every assertion here and quietly stop being a record of anything.
 *
 * ## What still guards an EMPTY set
 *
 * The emptiness is asserted, not assumed, and the mechanism is proved on
 * FIXTURES rather than on the real maps, precisely because the real maps have
 * nothing left to prove it with. A rule that only ever runs over an empty set
 * is a rule nobody is testing. So, below: a pinned fixture route and board
 * still parse; a divergence between the two maps still fails; a one-sided block
 * still fails; and the real maps are asserted to carry no block at all.
 *
 * ## And a band, when one is next needed, is measured on the CURRENT main
 *
 * Kept because it cost something twice. `record-field`'s board arrived as
 * 14,515 px, which needs no entry at all — measured, it was 16,315 px, which
 * the default splits three ways, and trusting the figure would have pinned one
 * side and left the pair broken. `kanban`'s console arrived as 9,463 px, was
 * measured at 20,350 px on a baseline predating the specimen-binding caps, and
 * was left unpinned as unalignable — right for that tree, wrong for the next.
 * A page height is a fact about a commit, and two agents are rarely on the same
 * one. Both sides, flagless, before the entry is written.
 */
const PINNED: readonly {
  readonly slug: string
  readonly route: { dpr: number; maxPartHeight: number } | undefined
  readonly board: { dpr: number; maxPartHeight: number }
}[] = []

describe('targetsFromBoardMap', () => {
  test('maps a slug to its light board, and to its dark board where one ships', () => {
    const map = {
      boards: {
        'design-system': { light: 'Main.dc.html', dark: 'MainDark.dc.html' },
        'design-system--components--hero': { light: 'ComponentHero.dc.html' },
      },
    }
    expect(targetsFromBoardMap(map)).toEqual([
      {
        slug: 'design-system',
        path: '/Main.dc.html',
        darkPath: '/MainDark.dc.html',
        group: 'board',
      },
      { slug: 'design-system--components--hero', path: '/ComponentHero.dc.html', group: 'board' },
    ])
  })

  test('carries a per-slug capture block through, and omits the key when absent', () => {
    // The two slugs that need one: `code` and `code-editor` split 2/2 like their
    // console twins only at dpr 1 / maxPartHeight 4000, and a default recapture
    // silently reopens `part-count-mismatch` on both.
    const map = {
      boards: {
        'design-system--components--code-sample': {
          light: 'ComponentCodeSample.dc.html',
          capture: { dpr: 1, maxPartHeight: 4000 },
        },
        'design-system--components--hero': { light: 'ComponentHero.dc.html' },
      },
    }
    const [code, button] = targetsFromBoardMap(map)
    expect(code?.capture).toEqual({ dpr: 1, maxPartHeight: 4000 })
    expect(button).not.toHaveProperty('capture')
  })

  test('THE REAL BOARD MAP matches the table exactly — no block today', () => {
    // Same shape as the route half above: the set equality is the live guard,
    // the per-row check is the rule for a non-empty table.
    //
    // A pin is transient: `compare-captures.ts` reports one as spent, and a spent
    // pin can turn harmful, splitting a console page against an unsplit board.
    // This assertion is what keeps the table honest about that.
    expect(capturePinned(realBoards())).toEqual(PINNED.map(({ slug }) => slug))
    const byslug = new Map(realBoards().map((target) => [target.slug, target]))
    for (const { slug, board } of PINNED) expect(byslug.get(slug)?.capture).toEqual(board)
  })

  test('refuses a capture option that is not a positive number, rather than coercing it', () => {
    expect(() => bad({ maxPartHeight: '4000' })).toThrow(/capture\.maxPartHeight/)
    expect(() => bad({ dpr: 0 })).toThrow(/capture\.dpr/)
    expect(() => bad([])).toThrow(/`capture` must be an object/)
  })

  test('refuses an entry with no light board', () => {
    expect(() => targetsFromBoardMap({ boards: { x: {} } })).toThrow(/no `light` board/)
  })

  test('refuses a document with no boards object', () => {
    expect(() => targetsFromBoardMap({})).toThrow(/no `boards` object/)
  })
})

describe('parseEnvCredentials', () => {
  test('reads the admin pair out of a dotenv file with comments around it', () => {
    const text = [
      '# Bootstrap a loginable admin on first boot.',
      'AUTH_ADMIN_EMAIL=admin@admin.local',
      'AUTH_ADMIN_PASSWORD=admin-dev-admin-pw',
      'AUTH_ADMIN_ROLE=admin',
    ].join('\n')
    expect(parseEnvCredentials(text)).toEqual({
      email: 'admin@admin.local',
      password: 'admin-dev-admin-pw',
    })
  })

  test('strips surrounding quotes', () => {
    const text = 'AUTH_ADMIN_EMAIL="a@b.c"\nAUTH_ADMIN_PASSWORD=\'pw\''
    expect(parseEnvCredentials(text)).toEqual({ email: 'a@b.c', password: 'pw' })
  })

  test('ignores an empty assignment rather than signing in with a blank password', () => {
    const text = 'AUTH_ADMIN_EMAIL=a@b.c\nAUTH_ADMIN_PASSWORD=\n'
    expect(() => parseEnvCredentials(text)).toThrow(/not found/)
  })
})

describe('--only — every occurrence is honoured, and it can never widen', () => {
  const all = ['alpha', 'beta', 'gamma'].map(captureTarget)

  test('a single --only narrows to one target', () => {
    expect(parseArgs(['--out', 'o', '--only', 'alpha']).only).toEqual(['alpha'])
  })

  test('a REPEATED --only collects every value', () => {
    expect(parseArgs(['--out', 'o', '--only', 'alpha', '--only', 'beta']).only).toEqual([
      'alpha',
      'beta',
    ])
  })

  test('the --only=value spelling is read, repeated or not', () => {
    // The reported defect: `--only=x` parsed to NOTHING, `--only` then read as
    // absent, and the run captured the whole 98-route corpus instead of one
    // page. Both spellings, and a mix of them, must reach the same place.
    expect(parseArgs(['--out', 'o', '--only=alpha']).only).toEqual(['alpha'])
    expect(parseArgs(['--out', 'o', '--only=alpha', '--only=beta']).only).toEqual(['alpha', 'beta'])
    expect(parseArgs(['--out', 'o', '--only', 'alpha', '--only=beta']).only).toEqual([
      'alpha',
      'beta',
    ])
  })

  test('a --only with no value FAILS rather than widening to everything', () => {
    // The rule this whole fix encodes: the two outcomes of "narrow this run"
    // are the narrowed run or an error. "All ninety-eight pages" is neither.
    expect(() => parseArgs(['--out', 'o', '--only'])).toThrow(/no value could be read/)
    expect(() => parseArgs(['--out', 'o', '--only', '--force'])).toThrow(/no value could be read/)
  })

  test('a flag-shaped value is not swallowed as the filter value', () => {
    expect(() => parseArgs(['--out', 'o', '--only', '--scheme', 'light'])).toThrow(
      /no value could be read/
    )
  })

  describe('selectTargets', () => {
    test('an empty filter means everything, which is what no --only looks like', () => {
      expect(selectTargets(all, [])).toEqual(all)
    })

    test('a non-empty filter always narrows', () => {
      expect(selectTargets(all, ['alpha', 'beta']).map((t) => t.slug)).toEqual(['alpha', 'beta'])
      expect(selectTargets(all, ['beta']).map((t) => t.slug)).toEqual(['beta'])
    })

    test('returns targets in CORPUS order, not the order the flags were typed', () => {
      expect(selectTargets(all, ['gamma', 'alpha']).map((t) => t.slug)).toEqual(['alpha', 'gamma'])
    })

    test('a slug matching no target is an error naming it, not a silent omission', () => {
      expect(() => selectTargets(all, ['alpha', 'typo'])).toThrow(/typo/)
      expect(() => selectTargets(all, ['alpha', 'typo'])).toThrow(/no target matches/)
    })

    test('a duplicate --only value selects the target once', () => {
      expect(selectTargets(all, ['alpha', 'alpha']).map((t) => t.slug)).toEqual(['alpha'])
    })
  })
})

describe('parseArgs', () => {
  test('requires --out', () => {
    expect(() => parseArgs([])).toThrow(/--out/)
  })

  test('expands --scheme both into the two schemes, in capture order', () => {
    expect(parseArgs(['--out', 'x']).schemes).toEqual(['light', 'dark'])
    expect(parseArgs(['--out', 'x', '--scheme', 'dark']).schemes).toEqual(['dark'])
  })

  test('refuses an unknown scheme instead of capturing nothing', () => {
    expect(() => parseArgs(['--out', 'x', '--scheme', 'sepia'])).toThrow(/must be light, dark/)
  })

  test('collects repeated --only flags', () => {
    expect(parseArgs(['--out', 'x', '--only', 'a', '--only', 'b']).only).toEqual(['a', 'b'])
  })

  test('carries the documented defaults', () => {
    const o = parseArgs(['--out', 'x'])
    expect(o.base).toBe('http://localhost:5005')
    expect(o.maxPartHeight).toBe(8000)
    expect(o.dpr).toBe(2)
    expect(o.viewport).toBe(1440)
    expect(o.signIn).toBe(false)
    expect(o.requireBoardFonts).toBe(false)
  })

  test('refuses a non-positive numeric flag rather than looping forever', () => {
    expect(() => parseArgs(['--out', 'x', '--max-part-height', '0'])).toThrow(/positive/)
    expect(() => parseArgs(['--out', 'x', '--dpr', 'two'])).toThrow(/positive/)
  })
})

describe('resolveCredentials', () => {
  const base = parseArgs(['--out', 'x'])

  test('falls back to the env file when no flag is given', () => {
    const file = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-capture-creds-')))
    const envFile = join(file, '.env')
    writeFileSync(envFile, 'AUTH_ADMIN_EMAIL=a@b.c\nAUTH_ADMIN_PASSWORD=pw\n')
    expect(resolveCredentials({ ...base, envFile })).toEqual({ email: 'a@b.c', password: 'pw' })
  })

  test('explicit flags win, and never touch the file', () => {
    // The preview was booted with AUTH_ADMIN_EMAIL set, so the seeded admin is NOT
    // the one the committed .env.example names. Reading the file here would 401
    // against a perfectly correct preview.
    expect(
      resolveCredentials({
        ...base,
        envFile: '/nonexistent/.env',
        email: 'admin@website.local',
        password: 'pw',
      })
    ).toEqual({ email: 'admin@website.local', password: 'pw' })
  })

  test('one flag alone still reads the file for the other half', () => {
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-capture-creds-')))
    const envFile = join(dir, '.env')
    writeFileSync(envFile, 'AUTH_ADMIN_EMAIL=a@b.c\nAUTH_ADMIN_PASSWORD=pw\n')
    expect(resolveCredentials({ ...base, envFile, email: 'admin@website.local' })).toEqual({
      email: 'admin@website.local',
      password: 'pw',
    })
  })
})

describe('isFolderComplete', () => {
  test('an empty folder is not complete', () => {
    expect(isFolderComplete(scratch(), 'light')).toBe(false)
  })

  test('a manifest whose files are all present is complete', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'light.png'), 'x')
    writeFileSync(
      join(dir, 'capture.json'),
      JSON.stringify({ light: { scheme: 'light', files: ['light.png'] } })
    )
    expect(isFolderComplete(dir, 'light')).toBe(true)
    // The other scheme has no entry, so it is still outstanding.
    expect(isFolderComplete(dir, 'dark')).toBe(false)
  })

  test('a manifest that claims a file which is not there is NOT complete', () => {
    const dir = scratch()
    writeFileSync(
      join(dir, 'capture.json'),
      JSON.stringify({ light: { scheme: 'light', files: ['light.part1.png', 'light.part2.png'] } })
    )
    writeFileSync(join(dir, 'light.part1.png'), 'x')
    // This is the interrupted-run case: a kill between parts must resume, not skip.
    expect(isFolderComplete(dir, 'light')).toBe(false)
  })

  test('an unreadable manifest is treated as incomplete rather than throwing', () => {
    const dir = scratch()
    mkdirSync(join(dir, 'nested'), { recursive: true })
    writeFileSync(join(dir, 'capture.json'), '{ not json')
    expect(isFolderComplete(dir, 'light')).toBe(false)
  })

  test('a half-written folder is re-captured, not skipped', () => {
    // The SIGKILL shape: light written, dark never started, and the manifest —
    // written only after a scheme completes — is absent. Both schemes must be
    // outstanding, or the resumed run leaves a folder with a missing dark.png
    // forever.
    const dir = scratch()
    writeFileSync(join(dir, 'light.png'), 'x')
    expect(isFolderComplete(dir, 'light')).toBe(false)
    expect(isFolderComplete(dir, 'dark')).toBe(false)
  })
})

describe('readManifestFile', () => {
  test('an absent manifest reads as empty', () => {
    expect(readManifestFile(join(scratch(), 'capture.json'))).toEqual({})
  })

  test('a zero-byte manifest reads as empty rather than throwing', () => {
    // `writeFileSync` is not atomic, so a kill between its truncate and its
    // write leaves exactly this. Throwing here would mark the folder FAILED on
    // every re-entry, since nothing else repairs the file — a kill would
    // poison the folder permanently instead of merely interrupting it.
    const dir = scratch()
    writeFileSync(join(dir, 'capture.json'), '')
    expect(readManifestFile(join(dir, 'capture.json'))).toEqual({})
  })

  test('a truncated manifest reads as empty', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'capture.json'), '{"light": {"scheme": "li')
    expect(readManifestFile(join(dir, 'capture.json'))).toEqual({})
  })

  test('a manifest that is valid JSON but not an object reads as empty', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'capture.json'), '["light"]')
    expect(readManifestFile(join(dir, 'capture.json'))).toEqual({})
  })

  test('a well-formed manifest is returned intact', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'capture.json'), JSON.stringify({ light: { scheme: 'light' } }))
    expect(readManifestFile(join(dir, 'capture.json'))).toEqual({
      light: { scheme: 'light' },
    } as never)
  })
})

describe('isIgnoredForSettle', () => {
  test('exempts the dev live-reload stream, whatever host the preview is on', () => {
    // Trap 6: this one response never closes, so counting it makes a quiet
    // period unreachable and every route times out.
    expect(isIgnoredForSettle('http://localhost:5105/__sovrium_dev/reload')).toBe(true)
    expect(isIgnoredForSettle('http://127.0.0.1:3000/__sovrium_dev/reload')).toBe(true)
    expect(isIgnoredForSettle('/__sovrium_dev/reload')).toBe(true)
  })

  test('exempts it with a query string attached', () => {
    expect(isIgnoredForSettle('http://localhost:5105/__sovrium_dev/reload?t=1')).toBe(true)
  })

  test('counts everything the capture must actually wait for', () => {
    // Lazy island chunks, bound data and webfonts are the whole reason a
    // settle exists — exempting any of them would shoot an unfinished page.
    for (const url of [
      'http://localhost:5105/design-system',
      'http://localhost:5105/assets/output.css',
      'http://localhost:5105/assets/dev-reload.js',
      'http://localhost:5105/api/admin/schema/component-types',
      'http://localhost:5105/dist/island-chunks/data-table.js',
      'https://fonts.gstatic.com/s/ibmplexsans/v1/font.woff2',
    ])
      expect(isIgnoredForSettle(url)).toBe(false)
  })

  test('anchors the prefix at the path, so a look-alike elsewhere still counts', () => {
    expect(isIgnoredForSettle('http://localhost:5105/api/proxy?to=/__sovrium_dev/reload')).toBe(
      false
    )
    expect(isIgnoredForSettle('http://localhost:5105/x/__sovrium_dev/reload')).toBe(false)
  })
})

describe('writeManifest — the orphan sweep', () => {
  test('a stale part3 and a stale single image both go', () => {
    // A page captured as a single image, then as three parts, then as two. Both
    // leftovers are unnamed by the new manifest, and the manifest-first
    // comparer refuses the folder until they are gone.
    const dir = scratch()
    for (const name of [
      'light.png',
      'light.part1.png',
      'light.part2.png',
      'light.part3.png',
      'dark.png',
      'dark.part7.png',
    ])
      writeFileSync(join(dir, name), 'x')

    writeManifest(
      dir,
      buildManifest({
        scheme: 'light',
        metrics: metrics(1440, 9000),
        files: ['light.part1.png', 'light.part2.png'],
        parts: 2,
        dpr: 1,
        maxPartHeight: 8000,
        viewportWidth: 1440,
      })
    )

    const left = readdirSync(dir).sort()
    // Only the two named light files survive…
    expect(left.filter((f) => f.startsWith('light'))).toEqual([
      'light.part1.png',
      'light.part2.png',
    ])
    // …the other scheme is untouched, whatever its part count looks like…
    expect(left.filter((f) => f.startsWith('dark'))).toEqual(['dark.part7.png', 'dark.png'].sort())
    // …and the manifest is the one just written.
    expect(readManifestFile(join(dir, 'capture.json'))['light']?.files).toEqual([
      'light.part1.png',
      'light.part2.png',
    ])
  })

  test('a scheme captured alone never disturbs the other', () => {
    // `--scheme light` is an ordinary run, so a sweep scoped to the FOLDER
    // rather than to the scheme would delete a good dark capture every time.
    const dir = scratch()
    writeFileSync(join(dir, 'dark.png'), 'x')
    writeFileSync(join(dir, 'light.png'), 'x')
    writeManifest(
      dir,
      buildManifest({
        scheme: 'light',
        metrics: metrics(1440, 2000),
        files: ['light.png'],
        parts: 0,
        dpr: 2,
        maxPartHeight: 8000,
        viewportWidth: 1440,
      })
    )
    expect(existsSync(join(dir, 'dark.png'))).toBe(true)
    expect(existsSync(join(dir, 'light.png'))).toBe(true)
  })

  test('it leaves a file it did not author alone', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'notes.md'), 'x')
    writeFileSync(join(dir, 'light.partA.png'), 'x')
    writeManifest(
      dir,
      buildManifest({
        scheme: 'light',
        metrics: metrics(1440, 2000),
        files: ['light.png'],
        parts: 0,
        dpr: 2,
        maxPartHeight: 8000,
        viewportWidth: 1440,
      })
    )
    expect(existsSync(join(dir, 'notes.md'))).toBe(true)
    expect(existsSync(join(dir, 'light.partA.png'))).toBe(true)
  })
})

describe('contentTypeFor', () => {
  test('types a font as a font, not as HTML', () => {
    // Serving a woff2 as `text/html` happens to work in Chromium, which sniffs
    // the woff2 magic — a coincidence, and a mis-typed font is exactly the
    // silent fallback the font guard exists to prevent.
    expect(contentTypeFor('plex-sans-var.woff2')).toBe('font/woff2')
    expect(contentTypeFor('support.js')).toBe('text/javascript; charset=utf-8')
    expect(contentTypeFor('ComponentHero.dc.html')).toBe('text/html; charset=utf-8')
  })
})

describe('serveBoards — a missing asset is a 404, not a thrown request', () => {
  test('serves a present board, 404s an absent asset, and stays alive', async () => {
    // The defect: `new Response(Bun.file(missing))` fails while STREAMING, inside
    // the server, and Bun takes the process exit code with it. A corpus run
    // printed `107 captured, 0 failed` and exited 1, which makes the exit code
    // useless as a gate. Every board references `./support.js`, and that
    // file exists only inside the artifact runtime.
    const dir = scratch()
    writeFileSync(join(dir, 'ComponentHero.dc.html'), '<!doctype html><p>board</p>')
    const server = serveBoards(dir)
    try {
      const present = await fetch(`${server.origin}/ComponentHero.dc.html`)
      expect(present.status).toBe(200)
      expect(present.headers.get('content-type')).toBe('text/html; charset=utf-8')

      const absent = await fetch(`${server.origin}/support.js`)
      expect(absent.status).toBe(404)

      // The server is still serving AFTER the miss — the whole point.
      expect((await fetch(`${server.origin}/ComponentHero.dc.html`)).status).toBe(200)
    } finally {
      server.stop()
    }
  })

  test('refuses a path that tries to leave the directory', async () => {
    const dir = scratch()
    const server = serveBoards(dir)
    try {
      expect((await fetch(`${server.origin}/sub/board.html`)).status).toBe(404)
      expect((await fetch(`${server.origin}/`)).status).toBe(404)
    } finally {
      server.stop()
    }
  })
})

describe('UNLOCK_CSS — the rail tail spacer is collapsed', () => {
  test('carries the rule, so an edit cannot quietly restore 675px on 98 pages', () => {
    // `railTailSpacer()` renders `height: 75vh`, which makes the CAPTURED page
    // height a function of the viewport rather than of content. Measured on
    // `brand` under this unlock: 2547px at a 900px viewport and 2772px at
    // 1200px, the whole 225px difference being the spacer (675px -> 900px).
    // Every gate downstream — G2, the capture bands, the part counts, a
    // `--floor-from` floor — assumes content alone.
    const rule = unlockRule('data-design-rail-tail-spacer')
    expect(rule['height']).toBe('0 !important')
    expect(rule['min-height']).toBe('0 !important')
  })

  test('and the earlier rules are untouched by it', () => {
    // The spacer rule is a SEPARATE rule, not a declaration bolted onto the
    // overflow unlock — collapsing `html` would be a very different change.
    expect(unlockDeclarations()['overflow-y']).toBe('visible !important')
    expect(unlockDeclarations()['height']).toBe('auto !important')
  })

  test('it targets ONLY the spacer, not chrome in general', () => {
    // The heading strip, the deck and the section spacing are all
    // content-driven and belong in the capture. This one element is singled out
    // because its height is literally a viewport unit; the rule must not grow
    // into a general "hide the chrome" selector.
    expect(UNLOCK_CSS).not.toMatch(/\[data-design-rail-tail-spacer\][^{]*,/)
    expect(UNLOCK_CSS.match(/data-design/g)).toEqual(['data-design'])
  })
})

describe('measureDocument — the viewport floor', () => {
  test('buildManifest records whether the shot was clipped', () => {
    // `cssHeight` alone cannot say it: a clipped capture and an ordinary one of
    // the same page are indistinguishable afterwards, and the difference
    // decides whether the height is a fact about the page or about the window.
    const base = {
      scheme: 'light' as const,
      metrics: metrics(1440, 600, true),
      files: ['light.png'],
      parts: 0,
      dpr: 2,
      maxPartHeight: 8000,
      viewportWidth: 1440,
      now: new Date('2026-09-14T12:00:00.000Z'),
    }
    expect(buildManifest(base).viewportFloored).toBe(true)
    expect(buildManifest(base).cssHeight).toBe(600)
    expect(
      buildManifest({
        ...base,
        metrics: metrics(1440, 2133),
      }).viewportFloored
    ).toBe(false)
  })

  test('an unfloored measurement records false', () => {
    const manifest = buildManifest({
      scheme: 'light',
      metrics: metrics(1440, 2133),
      files: ['light.png'],
      parts: 0,
      dpr: 2,
      maxPartHeight: 8000,
      viewportWidth: 1440,
    })
    expect(manifest.viewportFloored).toBe(false)
  })
})

describe('parseArgs — --require-fresh-schemes', () => {
  test('is off unless asked for', () => {
    expect(parseArgs(['--out', 'x']).requireFreshSchemes).toBe(false)
    expect(parseArgs(['--out', 'x', '--require-fresh-schemes']).requireFreshSchemes).toBe(true)
  })
})

describe('template mode — the pair map', () => {
  const MAP = {
    dpr: 2,
    pairs: {
      'deals-a': {
        board: 'CrmDeals.dc.html',
        frame: 0,
        route: '/',
        viewport: [1280, 900],
        scheme: 'light',
        signIn: 'admin',
        mask: ['[data-proposed]'],
      },
      'deals-dark': {
        board: 'CrmDealsDark.dc.html',
        frame: 0,
        route: '/',
        viewport: [1280, 900],
        scheme: 'dark',
        signIn: 'member',
      },
      'deals-empty': {
        board: 'CrmDeals.dc.html',
        frame: 2,
        route: '/',
        viewport: [1280, 900],
        dataset: 'empty',
        open: '[data-drawer-trigger]',
        capture: { dpr: 1 },
      },
    },
  }

  test('the board side shoots EVERY pair, at its board file and frame', () => {
    const targets = targetsFromPairMap(MAP, 'board')
    expect(targets.map((t) => t.slug)).toEqual(['deals-a', 'deals-dark', 'deals-empty'])
    expect(targets[0]).toEqual({
      slug: 'deals-a',
      path: '/CrmDeals.dc.html',
      group: 'board',
      frame: 0,
      darkFrame: 0,
      schemes: ['light'],
      mask: ['[data-proposed]'],
      capture: { dpr: 2 },
    })
    // A dark-only pair names its board as the DARK board, so the capture loop's
    // "dark has no board" rule never skips it.
    expect(targets[1]).toMatchObject({ darkPath: '/CrmDealsDark.dc.html', schemes: ['dark'] })
  })

  test('the live side keeps only the run dataset, with route, viewport and role', () => {
    const seeded = targetsFromPairMap(MAP, 'live')
    expect(seeded.map((t) => t.slug)).toEqual(['deals-a', 'deals-dark'])
    expect(seeded[0]).toMatchObject({
      path: '/',
      viewportSize: { width: 1280, height: 900 },
      signInRole: 'admin',
    })
    expect(seeded[0]).not.toHaveProperty('darkPath')
    const empty = targetsFromPairMap(MAP, 'live', 'empty')
    expect(empty.map((t) => t.slug)).toEqual(['deals-empty'])
    expect(empty[0]).toMatchObject({ open: '[data-drawer-trigger]', signInRole: 'none' })
  })

  test("the pair's own dpr beats the map-wide one", () => {
    expect(targetsFromPairMap(MAP, 'board')[2]?.capture).toEqual({ dpr: 1 })
  })
})

describe('template mode — console behaviour is untouched when the flags are absent', () => {
  test('a console run adds NO manifest key', () => {
    expect(manifestExtras({}, [], undefined)).toEqual({})
  })

  test('each extra appears only when in force', () => {
    expect(
      manifestExtras({ clock: '2026-09-24T08:00:00.000Z' }, [{ selector: 'x', matched: 2 }], 3)
    ).toEqual({
      frame: 3,
      mask: [{ selector: 'x', matched: 2 }],
      clock: '2026-09-24T08:00:00.000Z',
    })
  })

  test('parseArgs defaults: no masks, no clock, --map not written, seeded dataset', () => {
    const o = parseArgs(['--out', 'x'])
    expect(o.masks).toEqual([])
    expect(o).not.toHaveProperty('clock')
    expect(o.mapExplicit).toBe(false)
    expect(o.dataset).toBe('seeded')
  })

  test('parseArgs reads the template flags', () => {
    const o = parseArgs([
      '--out',
      'x',
      '--map',
      'm.json',
      '--mask',
      '[data-proposed]',
      '--mask=time',
      '--clock',
      '2026-09-24T10:00:00+02:00',
      '--dataset',
      'empty',
    ])
    expect(o.masks).toEqual(['[data-proposed]', 'time'])
    expect(o.clock).toBe('2026-09-24T08:00:00.000Z')
    expect(o.mapExplicit).toBe(true)
    expect(o.dataset).toBe('empty')
    expect(() => parseArgs(['--out', 'x', '--mask'])).toThrow(/no value could be read/)
    expect(() => parseArgs(['--out', 'x', '--clock', '2026-09-24'])).toThrow(/offset or Z/)
  })
})
