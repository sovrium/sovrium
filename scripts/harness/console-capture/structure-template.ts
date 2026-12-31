/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * G3 in TEMPLATE mode: read each pair's components off its board frame and off
 * its live route, so `structure-report.ts` can join them.
 *
 * The console oracle joins `<h2>`-headed sections by title. A template frame
 * has no such sections — it has COMPONENTS, stamped `data-kit="<type>"` on the
 * board and `data-component-type="<type>"` by the renderer, from one type
 * vocabulary. So here a "section" is a top-level component, its "title" is its
 * type, and the existing join pairs the n-th `kanban` on one side with the
 * n-th `kanban` on the other — the `(rank, name)` pairing — comparing height
 * and drawings (the components nested inside it). What is read is set by
 * `--selectors` (`template-selectors.json`); nothing here names a type.
 *
 * "Top-level" means top-level CONTENT. Both sides are read as a tree and the
 * pure layout wrappers are descended before ranking (`contentNodesOf`,
 * `template-mode.ts`) — without that, a live app that wraps its sidebar and
 * main column in one layout `container` reports that one container against the
 * board's sibling components, and every pair fails G3 before a single
 * component is compared.
 *
 * `--drawn-only` narrows the LIVE side further, to the types the pair's own
 * board stamps (`drawnOnlyNodesOf`, `template-mode.ts`): a board stamps only
 * what it draws, the renderer stamps every text and icon too. So both readings
 * of a pair are taken before either is ranked, and the live one records what
 * the unfiltered report would have ranked. The raw live stamps are kept as
 * read; the DEC-183 vocabulary (`stamp-vocabulary.ts`) is applied at the join.
 *
 * Both sides are opened the way `capture-console.ts` opens them for a frame:
 * the board with the unlock and the font guard, the live route at the pair's
 * own viewport with `FRAME_CSS`, the pair's sign-in role, `--clock`, and the
 * pair's `open` click. Masks are NOT painted: a mask changes pixels, never
 * boxes, so the structure reads the same either way — and a masked component
 * must still be present on both sides.
 *
 * @see scripts/harness/console-capture/structure-report.ts
 * @see scripts/harness/console-capture/template-selectors.json
 */

import { readFileSync } from 'node:fs'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { signIn, UNLOCK_CSS } from './browser-context'
import { missingBoardFonts, serveBoards } from './capture-console'
import {
  invalidReasonOf,
  recordResponses,
  statusProblem,
  waitForLoadingCleared,
} from './capture-health'
import { hoistOverlays, overlayKindsOf } from './console-pairs'
import { applyLanguage, enterState, stampKinds } from './console-state'
import { FRAME_CSS, openOverlay, readComponents } from './frame-capture'
import { trackRequests, waitForSettled } from './page-settle'
import { canonicalLiveType } from './stamp-vocabulary'
import {
  boardFor,
  contentNodesOf,
  credentialFor,
  drawnOnlyNodesOf,
  NO_PAD,
  parsePairMap,
  parseRoleCredentials,
  primarySchemeOf,
  renderedNodesOf,
  stampedNamesOf,
  type ComponentNode,
  type Pad,
  type PairEntry,
  type SelectorConfig,
  type SignInRole,
} from './template-mode'
import { allTextsOf, type TextRun } from './text-metrics'

/** One side of one pair, in the shape `structure-report.ts` joins. */
export interface TemplateSideReading {
  readonly slug: string
  readonly side: 'console' | 'board'
  readonly sections: readonly {
    readonly id: null
    readonly title: string
    readonly top: number
    readonly height: number
    readonly drawings: number
    /** Present, and `false`, only on a live node read by `unstamped`. */
    readonly stamped?: false
    /** Geometry read off the element `aria-controls` names (`resolveControlledGeometry`). */
    readonly via?: 'aria-controls'
    /** G3-text: every run of text inside the component, document order. */
    readonly texts: readonly TextRun[]
  }[]
  readonly totalHeight: number
  /**
   * `--drawn-only`, live side only: what the unfiltered report would have ranked
   * and what the filter took out. Absent without the flag.
   */
  readonly drawnOnly?: DrawnOnlySummary
  /**
   * Live side, when the selector config names `unstamped.hooks`: the bare nodes
   * left out as hooks, per marker value. Present at zero, so the scope shows.
   */
  readonly unstampedHooks?: Readonly<Record<string, number>>
  /**
   * Both sides: the stamped nodes skipped for having no rendered box
   * (`renderedNodesOf`, `template-mode.ts`), per type. Present at zero.
   */
  readonly unrenderedStamps: Readonly<Record<string, number>>
  /**
   * Console mode, with a `backdrop` configured and an open modal on the page:
   * the components left unstamped for being behind it (`stampKinds`).
   */
  readonly behindModal?: number
}

/** The part of a drawn-only filtering the report records and prints. */
export interface DrawnOnlySummary {
  readonly unfiltered: number
  readonly excluded: Readonly<Record<string, number>>
}

/** What the template collection needs from the report's options. */
export interface TemplateCollectOptions {
  readonly base: string
  readonly boards: string
  readonly map: string
  readonly scheme: 'light' | 'dark'
  readonly envFile: string
  readonly email: string | undefined
  readonly password: string | undefined
  readonly only: readonly string[]
  readonly requireBoardFonts: boolean
  readonly viewport: number
  readonly timeout: number
  readonly clock?: string
  readonly dataset: string
  /** `--drawn-only`: filter the live side to the types the pair's board draws. */
  readonly drawnOnly: boolean
}

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>

const openPage = async (
  page: Page,
  input: {
    readonly url: string
    readonly label: string
    readonly scheme: 'light' | 'dark'
    readonly css: string
    readonly timeout: number
    readonly expectStatus?: number | undefined
  }
): Promise<void> => {
  const tracker = trackRequests(page)
  try {
    const response = await page.goto(input.url, { waitUntil: 'load', timeout: input.timeout })
    const problem =
      response === null ? undefined : statusProblem(response.status(), input.expectStatus)
    if (problem !== undefined) throw new Error(`${input.url} ${problem}`)
    await waitForSettled(tracker, input.label)
  } finally {
    tracker.dispose()
  }
  await page.emulateMedia({ colorScheme: input.scheme })
  await page.addStyleTag({ content: input.css })
  await page.evaluate(
    (dark) => document.documentElement.classList.toggle('dark', dark),
    input.scheme === 'dark'
  )
  await page.evaluate(() => document.fonts.ready)
}

const settleFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))

/** One side as read off the page, before it is ranked. */
export interface RawReading {
  readonly components: readonly ComponentNode[]
  readonly rootHeight: number
  readonly hooks?: Readonly<Record<string, number>>
  readonly behindModal?: number
}

/**
 * Rank one side's tree into the rows `structure-report.ts` joins.
 *
 * On BOTH sides, a stamped node with no rendered box is skipped first
 * (`renderedNodesOf`) and counted in `unrenderedStamps`, so a 0 px marker never
 * takes a rank from the component the other side draws.
 *
 * `drawn` set = `--drawn-only` on the LIVE side: the tree is filtered to the
 * types the pair's board stamps (`drawnOnlyNodesOf`), and the summary rides
 * along so the report can print what was left out. Otherwise the layout
 * wrappers are descended and nothing else changes — the report of before.
 *
 * `overlays` (console kinds marked `overlay`) are lifted to the top level on
 * both sides first (`hoistOverlays`, `console-pairs.ts`).
 */
export const toReading = (
  slug: string,
  side: 'console' | 'board',
  raw: RawReading,
  drawn: ReadonlySet<string> | undefined,
  overlays: ReadonlySet<string> = new Set()
): TemplateSideReading => {
  const rendered = renderedNodesOf(raw.components)
  const hoisted = hoistOverlays(rendered.nodes, overlays)
  const filtered =
    drawn === undefined ? undefined : drawnOnlyNodesOf(hoisted, drawn, canonicalLiveType)
  const nodes = filtered?.nodes ?? contentNodesOf(hoisted)
  return {
    slug,
    side,
    sections: nodes.map((c) => ({
      id: null,
      title: c.name,
      top: c.top,
      height: c.height,
      drawings: c.drawings,
      ...(c.stamped ? {} : { stamped: false as const }),
      ...(c.via === undefined ? {} : { via: c.via }),
      texts: allTextsOf(c),
    })),
    totalHeight: raw.rootHeight,
    ...(filtered === undefined
      ? {}
      : { drawnOnly: { unfiltered: filtered.unfiltered, excluded: filtered.excluded } }),
    ...(raw.hooks === undefined ? {} : { unstampedHooks: raw.hooks }),
    ...(raw.behindModal === undefined ? {} : { behindModal: raw.behindModal }),
    unrenderedStamps: rendered.unrendered,
  }
}

/**
 * The crop one side of a pair is read inside: the live element on the live
 * side, the board element (when the map names one) inside the frame — the same
 * region `capture-console.ts` shoots, so G3 and the pixels describe one thing.
 */
export const cropOf = (
  pair: Pick<PairEntry, 'crop' | 'pad'>,
  side: 'console' | 'board'
): { readonly crop?: { readonly selector: string; readonly pad: Pad } } => {
  const selector = side === 'board' ? pair.crop?.board : pair.crop?.live
  return selector === undefined ? {} : { crop: { selector, pad: pair.pad ?? NO_PAD } }
}

/** Collect both sides of every selected pair. Throws after naming every failure. */
export const collectTemplate = async (
  options: TemplateCollectOptions,
  selectors: SelectorConfig
): Promise<{
  readonly sides: readonly TemplateSideReading[]
  readonly failures: readonly string[]
}> => {
  const map = parsePairMap(JSON.parse(readFileSync(options.map, 'utf8')) as unknown)
  const unmatched = options.only.filter((slug) => !map.pairs.some((p) => p.slug === slug))
  if (unmatched.length > 0)
    throw new Error(`--only named slug(s) the pair map does not have: ${unmatched.join(', ')}`)
  const pairs = map.pairs.filter((p) => options.only.length === 0 || options.only.includes(p.slug))
  const server = serveBoards(options.boards)
  const browser = await chromium.launch()
  const sides: TemplateSideReading[] = []
  const failures: string[] = []
  const newContext = async (
    scheme: 'light' | 'dark',
    viewport: { readonly width: number; readonly height: number },
    storageState?: StorageState
  ): Promise<BrowserContext> => {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      colorScheme: scheme,
      ...(storageState === undefined ? {} : { storageState }),
    })
    await context.addInitScript(
      `try { window.localStorage.setItem('theme', '${scheme}') } catch {}`
    )
    await context.route('**/__sovrium_dev/**', (route) => {
      void route.abort().catch(() => undefined)
    })
    if (options.clock !== undefined) await context.clock.setFixedTime(new Date(options.clock))
    return context
  }
  try {
    const states = new Map<SignInRole, StorageState>()
    const roleState = async (role: SignInRole): Promise<StorageState | undefined> => {
      if (role === 'none') return undefined
      const known = states.get(role)
      if (known !== undefined) return known
      const credential = credentialFor(
        role,
        parseRoleCredentials(readFileSync(options.envFile, 'utf8')),
        options
      )
      const context = await newContext('light', { width: options.viewport, height: 900 })
      try {
        await signIn(context, { ...credential, envFile: options.envFile, base: options.base })
        const state = await context.storageState()
        states.set(role, state)
        return state
      } finally {
        await context.close()
      }
    }
    const read = async (pair: PairEntry, side: 'console' | 'board'): Promise<RawReading> => {
      const scheme = primarySchemeOf(pair.scheme, options.scheme)
      const label = `${pair.slug} (${side})`
      const board = boardFor(pair, scheme)
      const context =
        side === 'board'
          ? await newContext(scheme, { width: options.viewport, height: 900 })
          : await newContext(scheme, pair.viewport, await roleState(pair.signIn))
      let restore: (() => Promise<void>) | undefined
      try {
        const page = await context.newPage()
        if (side === 'console') restore = await applyLanguage(page, options.base, pair.console)
        const responses = recordResponses(page)
        await openPage(page, {
          url:
            side === 'board' ? `${server.origin}/${board.board}` : `${options.base}${pair.route}`,
          label,
          scheme,
          css: side === 'board' ? UNLOCK_CSS : FRAME_CSS,
          timeout: options.timeout,
          expectStatus: side === 'board' ? undefined : pair.expectStatus,
        })
        if (side === 'board' && options.requireBoardFonts) {
          const missing = await missingBoardFonts(page)
          if (missing.length > 0) throw new Error(`${missing.join(' and ')} did not load`)
        }
        if (side === 'console' && pair.open !== undefined) {
          const tracker = trackRequests(page)
          try {
            await openOverlay(page, pair.open, () => waitForSettled(tracker, `${label} after open`))
          } finally {
            tracker.dispose()
          }
        }
        if (side === 'console') await enterState(page, options.base, pair.console)
        // The same validity rule the capture applies (`capture-health.ts`): a
        // rate-limited or still-loading live page has skeleton geometry, not the page's.
        if (side === 'console') {
          const loading = await waitForLoadingCleared(page)
          const invalid = invalidReasonOf({ ...responses.health(), loading })
          if (invalid !== undefined) throw new Error(`INVALID — ${invalid}`)
        }
        await settleFrames(page)
        // Console boards stamp nothing: both sides get their kinds stamped first.
        const behind =
          selectors.kinds === undefined
            ? undefined
            : await stampKinds(page, {
                kinds: selectors.kinds,
                backdrop: selectors.backdrop,
                side: side === 'board' ? 'board' : 'live',
                frame: side === 'board' ? board.frame : undefined,
              })
        const reading = await readComponents(page, {
          section: side === 'board' ? selectors.section.board : selectors.section.live,
          nameAttr: side === 'board' ? selectors.name.board : selectors.name.live,
          rootFrame: side === 'board' ? board.frame : undefined,
          mask: pair.mask,
          ...cropOf(pair, side),
          ...(side === 'console' && selectors.unstamped !== undefined
            ? { unstamped: selectors.unstamped }
            : {}),
        })
        if (reading.unnamed > 0)
          throw new Error(
            `${String(reading.unnamed)} component(s) match the section selector but carry no ` +
              'name attribute — the stamp rule has changed, and dropping them would read as a ' +
              'missing component on this side'
          )
        // Ranked later, over CONTENT, on both sides alike — see `toReading`.
        return {
          components: reading.components,
          rootHeight: reading.rootHeight,
          ...(behind?.modalOpen === true ? { behindModal: behind.behind } : {}),
          ...(side === 'console' && selectors.unstamped?.hooks !== undefined
            ? { hooks: reading.hooks }
            : {}),
        }
      } finally {
        await restore?.()
        await context.close()
      }
    }
    for (const pair of pairs) {
      const wanted: readonly ('console' | 'board')[] =
        pair.dataset === options.dataset ? ['console', 'board'] : ['board']
      const raw = new Map<'console' | 'board', RawReading>()
      for (const side of wanted) {
        try {
          raw.set(side, await read(pair, side))
        } catch (error) {
          failures.push(
            `${pair.slug} (${side}): ${error instanceof Error ? error.message : String(error)}`
          )
        }
      }
      // The live side is filtered against ITS OWN pair's board, so it waits for
      // both readings; the board side is never filtered — it is the reference.
      const board = raw.get('board')
      const drawn =
        options.drawnOnly && board !== undefined ? stampedNamesOf(board.components) : undefined
      for (const side of wanted) {
        const reading = raw.get(side)
        if (reading !== undefined)
          sides.push(
            toReading(
              pair.slug,
              side,
              reading,
              side === 'console' ? drawn : undefined,
              overlayKindsOf(selectors.kinds)
            )
          )
      }
    }
  } finally {
    await browser.close()
    server.stop()
  }
  return { sides, failures }
}
