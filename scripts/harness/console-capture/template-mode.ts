/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of TEMPLATE mode: the pair map, the mask list, the per-role
 * credentials, the structural selector config and the unrendered-stamp rule.
 * The fixed clock (`--clock`) is parsed in `scripts/lib/dev-clock.ts`, shared
 * with `app:template --clock`, which pins the server's clock to the same instant.
 *
 * Template mode is the console harness pointed at an app template instead of at
 * the Design System console. Three things differ, and each is data rather than
 * a new code path:
 *
 * 1. **A board is a sheet of frames, not a page.** The template canvas draws
 *    each screen as one `.f.{fd|fm}.{light|dark}` element of FIXED height
 *    inside a board, so the unit compared is one frame — an element
 *    screenshot on the board side against a `fullPage: false` viewport shot of
 *    the live route. `frame` names the 0-based `.f` inside the board.
 * 2. **The live side is an ordinary app.** Every pair names its own route,
 *    viewport, scheme and who is signed in, so the map carries what the console
 *    mode reads from `design-system-routes.json` plus one global sign-in.
 * 3. **Some pixels cannot be made equal and are masked on BOTH sides.**
 *    `[data-proposed]` chips on the boards, unseedable comments, and — if the
 *    seed cannot be pinned to the board's date — date cells.
 *
 * Kept free of Playwright and of `capture-console.ts` so every rule here is
 * unit-tested without a browser, and so `capture-console.ts` can import it
 * without an import cycle. The `capture` block is carried through RAW and read
 * by `parseCaptureOverrides` in `capture-console.ts`, the one parser both maps
 * already share.
 *
 * @see scripts/harness/console-capture/README.md — the template-mode runbook
 */

import { catalogedTypesOf } from '@/domain/models/app/pages/components/component-types/catalog'
import {
  isLiveOnly,
  parseKinds,
  parsePairState,
  type ConsoleSelectors,
  type PairState,
} from './console-pairs'
import type { TextRun } from './text-metrics'

/** The scheme a pair is compared in. `both` = the same pair, captured twice. */
export type PairScheme = 'light' | 'dark' | 'both'

/** Who is signed in on the live side of a pair. */
export type SignInRole = 'admin' | 'member' | 'viewer' | 'none'

/** The dataset a pair assumes when none is named: the seeded fixture. */
export const DEFAULT_DATASET = 'seeded'

/** One parsed pair. Every field the map may carry, with defaults applied. */
export interface PairEntry {
  /** Folder name under `--out`, and the key `compare-captures.ts` pairs by. */
  readonly slug: string
  /** Board file (flat name, beside its siblings in the scratch copy). */
  readonly board: string
  /** Board file for the dark scheme of a `both` pair. Defaults to `board`. */
  readonly darkBoard?: string
  /** 0-based index of the `.f` frame inside `board`. Absent = whole page. */
  readonly frame?: number
  /** Frame index inside `darkBoard` for the dark half of a `both` pair. */
  readonly darkFrame?: number
  /** Live route, relative to `--base`. */
  readonly route: string
  /** Live viewport in CSS px — the frame's own width and fixed height. */
  readonly viewport: { readonly width: number; readonly height: number }
  readonly scheme: PairScheme
  readonly signIn: SignInRole
  /** CSS selectors painted flat on both sides before the shot. */
  readonly mask: readonly string[]
  /** Which live data dir this pair needs, e.g. `empty` for an empty-state frame. */
  readonly dataset: string
  /** A selector clicked on the live side before the shot (drawer, dialog). */
  readonly open?: string
  /**
   * The HTTP status the live route must answer. Absent = any 2xx, the default
   * contract. `404` pairs a designed not-found page at its natural address —
   * see {@link parseExpectStatus}.
   */
  readonly expectStatus?: number
  /** The raw `capture` block, read by `parseCaptureOverrides`. */
  readonly capture?: unknown
  /** Console pairs only: the live walk and language (`console-pairs.ts`). */
  readonly console?: PairState
  /**
   * Capture a REGION instead of the viewport: the live side is the bounding box
   * of `crop.live`, the board side the frame — or, when `crop.board` is given,
   * the box of that selector inside the frame. See {@link parseCrop}.
   */
  readonly crop?: PairCrop
  /** Padding around each cropped box, CSS px. Zero on every side when absent. */
  readonly pad?: Pad
}

/** Padding around a cropped box, CSS px, per side. */
export interface Pad {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** The element each side of a pair is cropped to. */
export interface PairCrop {
  /** Live side: the element whose box (padded) IS the capture. */
  readonly live: string
  /** Board side: an element INSIDE the frame; absent = the whole frame. */
  readonly board?: string
}

/** A parsed pair map: optional map-wide DPR, then the pairs in file order. */
export interface PairMap {
  readonly dpr?: number
  readonly pairs: readonly PairEntry[]
}

const isRecord = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw)

/**
 * Whether a map document is a TEMPLATE pair map rather than the console's
 * `{ boards: {...} }` board map.
 *
 * Decided by the top-level key and nothing else, so the console's own
 * `board-map.json` can never be mistaken for one and the console capture keeps
 * its behaviour byte for byte.
 */
export const isPairMap = (raw: unknown): boolean => isRecord(raw) && isRecord(raw['pairs'])

/** A `rect:x,y,w,h` mask: a box painted at the same place on both sides, CSS px from the shot's origin. */
const RECT_MASK = /^rect:(\d+),(\d+),(\d+),(\d+)$/

/**
 * Read a `rect:` mask, or `undefined` for a selector. A region no config can
 * produce (a past run, an illustrative count) is not one element on both
 * sides, so it is masked as a box rather than by a selector. A malformed
 * `rect:` throws: a mask that silently matches nothing hides nothing.
 */
export const parseRectMask = (
  mask: string
):
  | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | undefined => {
  if (!mask.startsWith('rect:')) return undefined
  const m = RECT_MASK.exec(mask)
  if (m === null)
    throw new Error(`mask \`${mask}\` must read rect:<x>,<y>,<width>,<height> in CSS px`)
  const [x, y, width, height] = m.slice(1).map(Number) as [number, number, number, number]
  return { x, y, width, height }
}

/**
 * The mask list in force: every list given, trimmed, de-duplicated in first-seen
 * order.
 *
 * A mask is a CSS selector painted flat on BOTH sides, so it is refused rather
 * than dropped when it is not a non-empty string. A silently dropped mask
 * leaves its pixels in, and the pair then scores the masked content as a
 * design difference — the one thing the mask was written to prevent.
 */
export const normalizeMaskList = (
  ...lists: readonly (readonly unknown[] | undefined)[]
): readonly string[] => {
  const out: string[] = []
  for (const list of lists) {
    for (const [i, raw] of (list ?? []).entries()) {
      if (typeof raw !== 'string' || raw.trim() === '')
        throw new Error(
          `mask[${String(i)}] must be a non-empty CSS selector, got ${JSON.stringify(raw)}`
        )
      const selector = raw.trim()
      parseRectMask(selector)
      if (!out.includes(selector)) out.push(selector)
    }
  }
  return out
}

const positiveInt = (slug: string, key: string, value: unknown, min: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min)
    throw new Error(
      `pair \`${slug}\`: \`${key}\` must be an integer >= ${String(min)}, got ${JSON.stringify(value)}`
    )
  return value
}

const optionalString = (slug: string, key: string, value: unknown): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value === '')
    throw new Error(`pair \`${slug}\`: \`${key}\` must be a non-empty string`)
  return value
}

/**
 * Read a pair's `expectStatus`: absent, or an integer HTTP status 200..599.
 *
 * Why a pair may expect a non-2xx at all: a template board draws its not-found
 * page as a frame, and the natural address of that page is a path that does not
 * exist — which answers 404, and the capture refuses any route that is not 2xx
 * (it would otherwise score an error page as a design). Pointing the pair at a
 * real path that happens to render the same page is a workaround that stops
 * being true the day that path gains a page. So the pair states the status it
 * expects, and is then held to EXACTLY that status (`statusProblem`,
 * `capture-health.ts`). 1xx and 3xx are refused: a navigation never settles on
 * either, so a pair expecting one could never pass.
 */
export const parseExpectStatus = (slug: string, raw: unknown): number | undefined => {
  if (raw === undefined) return undefined
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < 200 ||
    raw > 599 ||
    (raw >= 300 && raw < 400)
  )
    throw new Error(
      `pair \`${slug}\`: \`expectStatus\` must be an HTTP status 200-299 or 400-599, got ${JSON.stringify(raw)}`
    )
  return raw
}

/**
 * Read a pair's `crop`: a CSS selector (the live side; the board frame is the
 * crop already), or `{ "live": <selector>, "board": <selector> }` when the board
 * frame draws MORE than the element — a page header and footer around a form,
 * say — and must be cropped to the matching element too.
 *
 * ## Why a crop key exists
 *
 * A board frame is sometimes a DETAIL of a page, not a screen: landing-page
 * Home C draws the demo form in its error state, which lives two thousand
 * pixels down the live page. A viewport shot at `/en/#demo` is whatever the
 * browser scrolled to, and G3 reads the whole document, so every row of that
 * pair would be the pairing, not the design. Cropping both sides to the
 * element makes the pair compare the form against the form.
 */
export const parseCrop = (slug: string, raw: unknown): PairCrop | undefined => {
  if (raw === undefined) return undefined
  if (typeof raw === 'string') {
    if (raw.trim() === '')
      throw new Error(`pair \`${slug}\`: \`crop\` must be a non-empty selector`)
    return { live: raw.trim() }
  }
  if (!isRecord(raw))
    throw new Error(`pair \`${slug}\`: \`crop\` must be a selector or \`{ live, board }\``)
  const unknownKey = Object.keys(raw).find((key) => key !== 'live' && key !== 'board')
  if (unknownKey !== undefined)
    throw new Error(`pair \`${slug}\`: \`crop.${unknownKey}\` is not a crop key (live, board)`)
  const live = optionalString(slug, 'crop.live', raw['live'])
  if (live === undefined) throw new Error(`pair \`${slug}\`: \`crop.live\` is required`)
  const board = optionalString(slug, 'crop.board', raw['board'])
  return { live: live.trim(), ...(board === undefined ? {} : { board: board.trim() }) }
}

/**
 * Read a pair's `pad`: one non-negative integer (every side) or
 * `[top, right, bottom, left]`, CSS px — the margin the board frame draws around
 * the element the live side is cropped to. Refused without a `crop`: a pad on a
 * viewport shot would pad nothing, and a key that silently does nothing is how a
 * map stops meaning what it says.
 */
export const parsePad = (slug: string, raw: unknown, hasCrop: boolean): Pad | undefined => {
  if (raw === undefined) return undefined
  if (!hasCrop) throw new Error(`pair \`${slug}\`: \`pad\` needs a \`crop\``)
  const side = (value: unknown, key: string): number => positiveInt(slug, key, value, 0)
  if (typeof raw === 'number') {
    const all = side(raw, 'pad')
    return { top: all, right: all, bottom: all, left: all }
  }
  if (!Array.isArray(raw) || raw.length !== 4)
    throw new Error(`pair \`${slug}\`: \`pad\` must be a number or \`[top, right, bottom, left]\``)
  return {
    top: side(raw[0], 'pad[0]'),
    right: side(raw[1], 'pad[1]'),
    bottom: side(raw[2], 'pad[2]'),
    left: side(raw[3], 'pad[3]'),
  }
}

/** Zero padding, for a crop given no `pad`. */
export const NO_PAD: Pad = { top: 0, right: 0, bottom: 0, left: 0 }

/** Read one `pairs` entry, refusing anything it cannot use rather than defaulting it. */
export const parsePairEntry = (slug: string, raw: unknown): PairEntry => {
  if (!isRecord(raw)) throw new Error(`pair \`${slug}\` must be an object`)
  const board = optionalString(slug, 'board', raw['board'])
  if (board === undefined) throw new Error(`pair \`${slug}\` has no \`board\` file`)
  // The scratch copy is FLAT and `serveBoards` 404s any path with a `/`, so a
  // board named with a directory would fail into a silent 404 at capture time.
  if (board.includes('/'))
    throw new Error(`pair \`${slug}\`: \`board\` is a flat file name, got \`${board}\``)
  const route = optionalString(slug, 'route', raw['route'])
  if (route === undefined || !route.startsWith('/'))
    throw new Error(`pair \`${slug}\`: \`route\` must be a path starting with \`/\``)
  const { viewport } = raw
  if (!Array.isArray(viewport) || viewport.length !== 2)
    throw new Error(`pair \`${slug}\`: \`viewport\` must be \`[width, height]\``)
  const scheme = raw['scheme'] ?? 'light'
  if (scheme !== 'light' && scheme !== 'dark' && scheme !== 'both')
    throw new Error(`pair \`${slug}\`: \`scheme\` must be light, dark or both`)
  const signIn = raw['signIn'] ?? 'none'
  if (signIn !== 'admin' && signIn !== 'member' && signIn !== 'viewer' && signIn !== 'none')
    throw new Error(`pair \`${slug}\`: \`signIn\` must be admin, member, viewer or none`)
  const consoleState = parsePairState(slug, raw)
  const { mask } = raw
  if (mask !== undefined && !Array.isArray(mask))
    throw new Error(`pair \`${slug}\`: \`mask\` must be an array of selectors`)
  const darkBoard = optionalString(slug, 'darkBoard', raw['darkBoard'])
  if (darkBoard?.includes('/'))
    throw new Error(`pair \`${slug}\`: \`darkBoard\` is a flat file name, got \`${darkBoard}\``)
  const open = optionalString(slug, 'open', raw['open'])
  const expectStatus = parseExpectStatus(slug, raw['expectStatus'])
  const crop = parseCrop(slug, raw['crop'])
  const pad = parsePad(slug, raw['pad'], crop !== undefined)
  // A crop is a frame-mode rule: the live side of a frameless pair is shot
  // console-style, full length, where an element crop has no meaning.
  if (crop !== undefined && raw['frame'] === undefined)
    throw new Error(`pair \`${slug}\`: \`crop\` needs a \`frame\``)
  return {
    slug,
    board,
    ...(darkBoard === undefined ? {} : { darkBoard }),
    ...(raw['frame'] === undefined ? {} : { frame: positiveInt(slug, 'frame', raw['frame'], 0) }),
    ...(raw['darkFrame'] === undefined
      ? {}
      : { darkFrame: positiveInt(slug, 'darkFrame', raw['darkFrame'], 0) }),
    route,
    viewport: {
      width: positiveInt(slug, 'viewport[0]', viewport[0], 1),
      height: positiveInt(slug, 'viewport[1]', viewport[1], 1),
    },
    scheme,
    signIn,
    mask: normalizeMaskList(mask as readonly unknown[] | undefined),
    dataset: optionalString(slug, 'dataset', raw['dataset']) ?? DEFAULT_DATASET,
    ...(open === undefined ? {} : { open }),
    ...(expectStatus === undefined ? {} : { expectStatus }),
    ...(raw['capture'] === undefined ? {} : { capture: raw['capture'] }),
    ...(crop === undefined ? {} : { crop }),
    ...(pad === undefined ? {} : { pad }),
    ...(Object.keys(consoleState).length === 0 ? {} : { console: consoleState }),
  }
}

/** Read a whole pair map, in file order. */
export const parsePairMap = (raw: unknown): PairMap => {
  if (!isRecord(raw) || !isRecord(raw['pairs'])) throw new Error('pair map has no `pairs` object')
  const { dpr } = raw
  if (dpr !== undefined && (typeof dpr !== 'number' || !Number.isFinite(dpr) || dpr <= 0))
    throw new Error(`pair map: \`dpr\` must be a positive number, got ${JSON.stringify(dpr)}`)
  // A `live-only` console pair is named for the record and never captured (`console-pairs.ts`).
  const pairs = Object.entries(raw['pairs'])
    .filter(([, entry]) => !isLiveOnly(entry))
    .map(([slug, entry]) => parsePairEntry(slug, entry))
  if (pairs.length === 0) throw new Error('pair map has an empty `pairs` object')
  return { ...(dpr === undefined ? {} : { dpr }), pairs }
}

/** The schemes a pair is captured in: its own, intersected with the run's. */
export const schemesOfPair = (
  scheme: PairScheme,
  run: readonly ('light' | 'dark')[]
): readonly ('light' | 'dark')[] => run.filter((s) => scheme === 'both' || scheme === s)

/** The scheme a single-scheme reader (the structural oracle) opens a pair in. */
export const primarySchemeOf = (
  scheme: PairScheme,
  requested: 'light' | 'dark'
): 'light' | 'dark' => (scheme === 'both' ? requested : scheme)

/** Board file and frame for one scheme of a pair. */
export const boardFor = (
  pair: Pick<PairEntry, 'board' | 'darkBoard' | 'frame' | 'darkFrame' | 'scheme'>,
  scheme: 'light' | 'dark'
): { readonly board: string; readonly frame: number | undefined } =>
  scheme === 'dark' && pair.scheme === 'both'
    ? { board: pair.darkBoard ?? pair.board, frame: pair.darkFrame ?? pair.frame }
    : { board: pair.board, frame: pair.frame }

export { credentialFor, parseRoleCredentials } from './credentials'

// ---------------------------------------------------------------------------
// Structural selectors
// ---------------------------------------------------------------------------

/**
 * The G3 selector config for template mode: what a component is on each side,
 * and which attribute NAMES it.
 *
 * The board stamps every drawn component `data-kit="<type>"` and the renderer
 * stamps every rendered one `data-component-type="<type>"`, with the same type
 * vocabulary — so a component pairs by `(name, rank)`: the n-th `kanban` on the
 * board against the n-th `kanban` live. `drawings` is the number of nested
 * components inside a top-level one, so a kanban drawing nine cards and
 * rendering eight is a finding without either card being a row of its own.
 */
export interface SelectorConfig extends ConsoleSelectors {
  readonly section: { readonly board: string; readonly live: string }
  readonly name: { readonly board: string; readonly live: string }
  /**
   * LIVE-side markers of a component the renderer drew WITHOUT its type stamp —
   * an island placeholder that carries `data-island="filter-bar"` or
   * `data-component="list"` but no `data-component-type`. Optional: without
   * it such a node is invisible and its board counterpart reads as missing
   * live. With it, the node is read, named by the first of `names` it
   * carries, and its row says `unstamped` — the defect is the missing stamp,
   * not a missing component. The board has no equivalent: it stamps every
   * component it draws.
   *
   * `hooks` lists, per attribute name, the values that mark a HOOK rather than a
   * component (DEC-211 point 4: a `data-component` hook that renders no
   * component is out of the rule). A bare node carrying one is left out of the
   * tree and counted per value, so the report can say what it excluded. See
   * {@link UnstampedSelector}.
   */
  readonly unstamped?: UnstampedSelector
}

/**
 * The `unstamped` block of a selector config.
 *
 * ## Why an allow-list and not a narrower `live` selector
 *
 * The `[data-component]` half of `live` still finds real components: a
 * `record-field` or a static `file-upload` is written with `data-component`
 * and no type stamp, and dropping the half would make them invisible — their
 * board counterparts would read as missing live. What it ALSO finds is the
 * markdown renderer's hooks (the article wrapper, the docs chrome inside it, the
 * `:::` directive blocks), which render no component. So the half stays and the
 * hooks are named, value by value, beside it — held by
 * `template-selectors.test.ts` against the values the renderer actually writes,
 * and against which files write them.
 */
export interface UnstampedSelector {
  readonly live: string
  readonly names: readonly string[]
  readonly hooks?: Readonly<Record<string, readonly string[]>>
}

const parseHooks = (
  raw: unknown,
  names: readonly string[]
): Readonly<Record<string, readonly string[]>> => {
  if (!isRecord(raw)) throw new Error('--selectors: `unstamped.hooks` must be an object')
  const entries = Object.entries(raw)
  if (entries.length === 0) throw new Error('--selectors: `unstamped.hooks` is empty')
  for (const [attr, values] of entries) {
    if (!names.includes(attr))
      throw new Error(`--selectors: \`unstamped.hooks\` key \`${attr}\` is not one of \`names\``)
    if (
      !Array.isArray(values) ||
      values.length === 0 ||
      !values.every((v): v is string => typeof v === 'string' && ATTRIBUTE_NAME.test(v)) ||
      new Set(values).size !== values.length
    )
      throw new Error(
        `--selectors: \`unstamped.hooks.${attr}\` must be a non-empty list of distinct values`
      )
  }
  return raw as Readonly<Record<string, readonly string[]>>
}

/**
 * The hooks line: which unstamped hooks the reading left out, per value — so a
 * reader of an `unstamped`-free page sees what the rule was scoped over. Printed
 * whenever the config names hooks, `none` included.
 */
export const formatUnstampedHooksLine = (excluded: Readonly<Record<string, number>>): string => {
  const parts = Object.entries(excluded)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([value, n]) => `${value} ${String(n)}`)
  return `${'unstamped hooks'.padEnd(32)} excluded ${parts.length === 0 ? 'none' : parts.join(', ')} (DEC-211 point 4)`
}

/** Read `--selectors`, refusing a half-written config. */
export const parseSelectorConfig = (raw: unknown): SelectorConfig => {
  const side = (key: 'section' | 'name'): { readonly board: string; readonly live: string } => {
    const block = isRecord(raw) ? raw[key] : undefined
    if (!isRecord(block)) throw new Error(`--selectors: \`${key}\` must be an object`)
    const read = (s: 'board' | 'live'): string => {
      const value = block[s]
      if (typeof value !== 'string' || value.trim() === '')
        throw new Error(`--selectors: \`${key}.${s}\` must be a non-empty string`)
      return value
    }
    return { board: read('board'), live: read('live') }
  }
  const config = { section: side('section'), name: side('name'), ...parseKinds(raw) }
  for (const s of ['board', 'live'] as const)
    if (!ATTRIBUTE_NAME.test(config.name[s]))
      throw new Error(`--selectors: \`name.${s}\` is an attribute NAME, got \`${config.name[s]}\``)
  const unstamped = isRecord(raw) ? raw['unstamped'] : undefined
  if (unstamped === undefined) return config
  if (!isRecord(unstamped)) throw new Error('--selectors: `unstamped` must be an object')
  const { live, names, hooks } = unstamped
  if (typeof live !== 'string' || live.trim() === '')
    throw new Error('--selectors: `unstamped.live` must be a non-empty string')
  if (
    !Array.isArray(names) ||
    names.length === 0 ||
    !names.every((n): n is string => typeof n === 'string' && ATTRIBUTE_NAME.test(n))
  )
    throw new Error('--selectors: `unstamped.names` must be a non-empty list of attribute NAMES')
  return {
    ...config,
    unstamped:
      hooks === undefined ? { live, names } : { live, names, hooks: parseHooks(hooks, names) },
  }
}

const ATTRIBUTE_NAME = /^[a-z][a-z0-9-]*$/

// ---------------------------------------------------------------------------
// Layout wrappers — what G3 descends through before it ranks
// ---------------------------------------------------------------------------

/**
 * One component as read off a page, with the components nested in it.
 *
 * `stamped: false` marks a live node matched only by `unstamped` — see
 * {@link SelectorConfig}. `drawings` counts the STAMPED components nested at any
 * depth, which is what the report has always compared.
 */
export interface ComponentNode {
  readonly name: string
  readonly stamped: boolean
  readonly top: number
  readonly height: number
  readonly drawings: number
  readonly children: readonly ComponentNode[]
  /**
   * G3-text: the runs of text whose NEAREST component is this one, in document
   * order (`text-metrics.ts`). Absent on a node built without a reading.
   */
  readonly texts?: readonly TextRun[]
  /** Set when `top`/`height` were read off the element `aria-controls` names. */
  readonly via?: 'aria-controls'
  /**
   * Set when the node has NO rendered box — zero width or zero height — and no
   * `aria-controls` redirect gave it one. See {@link renderedNodesOf}.
   */
  readonly unrendered?: true
}

/** One box as the browser measured it, relative to the root's top, CSS px. */
export interface MeasuredBox {
  readonly top: number
  readonly height: number
  readonly width: number
  /** The element's own `id` — set on a `controlled` panel, which is found BY id. */
  readonly id?: string
}

/** A node straight off the page: its own box, and the box `aria-controls` resolved to. */
export interface MeasuredNode extends Omit<ComponentNode, 'children' | 'via'> {
  readonly width: number
  /** The first VISIBLE element `aria-controls` names, read only when the node has no area. */
  readonly controlled?: MeasuredBox
  /**
   * Set only on a TOP-LEVEL node: the `id` of the nearest ancestor that is some
   * host's `controlled` panel — i.e. the node was portaled out of that host.
   */
  readonly portaledIn?: string
  readonly children: readonly MeasuredNode[]
}

/**
 * Where a named element's geometry is read from: itself, or the element its
 * `aria-controls` names.
 *
 * ## Why the redirect exists
 *
 * An open record drawer is rendered as a fixed, PORTALED panel, while the
 * component that names it stays in the tree as a `display: none` host that
 * carries `aria-controls` -> the panel's id. Read in place, the host is a
 * zero box at the top of its parent, and the drawer the board draws as a full
 * panel reads `height 0` — a structural difference that is really a question
 * of where the renderer put the pixels.
 *
 * ## The rule, and why it is this narrow
 *
 * The redirect applies only when BOTH hold: the node itself has no area
 * (width x height = 0), and `aria-controls` resolved to an element with area
 * that is neither `display: none` nor `visibility: hidden` (checked in the
 * browser, `readComponents`). A visible host keeps its own box even when it
 * names a panel — a toggle button's box is the button, not its menu — and a
 * zero-box node whose target is missing or hidden keeps its zero box, which
 * then reads as the difference it is. The row says `via aria-controls`, so
 * the redirect is never silent. Console mode never reads this tree.
 *
 * ## What the panel holds comes back with it
 *
 * A portaled panel takes its CONTENTS out of the host too: a dialog's form is
 * stamped inside the panel, under `<body>`, so read in place it is a top-level
 * node beside the dialog instead of inside it. When a host redirects, every
 * top-level node whose `portaledIn` names that host's panel is adopted as the
 * host's child, and its stamped count joins the host's `drawings`. Adoption
 * rides on the same redirect — a host that does not redirect adopts nothing,
 * so a panel no `aria-controls` points at stays where the DOM put it.
 */
const redirectsToPanel = (node: MeasuredNode): boolean =>
  node.width * node.height === 0 &&
  node.controlled !== undefined &&
  node.controlled.width * node.controlled.height > 0

/** The ids of every panel a redirecting host resolves to, at any depth. */
const panelIdsOf = (nodes: readonly MeasuredNode[]): readonly string[] =>
  nodes.flatMap((node) => [
    ...(redirectsToPanel(node) && node.controlled?.id !== undefined ? [node.controlled.id] : []),
    ...panelIdsOf(node.children),
  ])

/** The top-level nodes this node itself adopts: those portaled out of its panel. */
const adoptedBy = (
  node: MeasuredNode,
  orphans: readonly MeasuredNode[]
): readonly MeasuredNode[] => {
  const panelId = redirectsToPanel(node) ? node.controlled?.id : undefined
  return panelId === undefined ? [] : orphans.filter((orphan) => orphan.portaledIn === panelId)
}

/**
 * The stamped components adopted anywhere in this node's subtree — added to its
 * `drawings`, so an ancestor of the host counts the adopted form exactly as it
 * would have had the renderer not portaled it.
 */
const adoptedDrawingsIn = (node: MeasuredNode, orphans: readonly MeasuredNode[]): number =>
  adoptedBy(node, orphans).reduce(
    (sum, orphan) => sum + (orphan.stamped ? 1 : 0) + orphan.drawings,
    0
  ) + node.children.reduce((sum, child) => sum + adoptedDrawingsIn(child, orphans), 0)

const resolveTree = (
  nodes: readonly MeasuredNode[],
  orphans: readonly MeasuredNode[]
): readonly ComponentNode[] =>
  nodes.map((measuredNode) => {
    const { controlled, width: _width, children, portaledIn: _portaledIn, ...node } = measuredNode
    const redirect = redirectsToPanel(measuredNode) && controlled !== undefined
    const adopted = adoptedBy(measuredNode, orphans)
    return {
      ...node,
      drawings: node.drawings + adoptedDrawingsIn(measuredNode, orphans),
      ...(redirect
        ? { top: controlled.top, height: controlled.height, via: 'aria-controls' as const }
        : measuredNode.width * measuredNode.height === 0
          ? { unrendered: true as const }
          : {}),
      children: resolveTree([...children, ...adopted], orphans),
    }
  })

export const resolveControlledGeometry = (
  nodes: readonly MeasuredNode[]
): readonly ComponentNode[] => {
  const panels = new Set(panelIdsOf(nodes))
  const orphans = nodes.filter(
    (node) => node.portaledIn !== undefined && panels.has(node.portaledIn)
  )
  return resolveTree(
    nodes.filter((node) => !orphans.includes(node)),
    orphans
  )
}

/**
 * The layout-category types that are LAYOUT ONLY, and so descended through.
 *
 * Read off the component catalogue — `catalogedTypesOf('layout')` — so a new
 * layout primitive is descended the day it lands. Two members are drawn
 * SURFACES rather than arrangements, and are kept as content:
 *
 * - `card` — "a bounded surface for one thing": the board draws cards, and a
 *   card is the thing a reader sees, not how things are placed;
 * - `sidebar` — the left rail: the board draws it as one component, so
 *   descending into it would compare its links against a board that draws none.
 *
 * What remains — `container`, `flex`, `grid`, `resizable`, `aspect-ratio`,
 * `message-scroller` — places or frames its children and draws nothing of its
 * own. A plain element with no type stamp is descended through implicitly:
 * it is never read as a node, so the nearest stamped descendants stand in.
 */
export const DRAWN_LAYOUT_TYPES: ReadonlySet<string> = new Set(['card', 'sidebar'])

export const LAYOUT_WRAPPER_TYPES: ReadonlySet<string> = new Set(
  catalogedTypesOf('layout').filter((type) => !DRAWN_LAYOUT_TYPES.has(type))
)

/**
 * The content nodes of a tree, in document order: every stamped layout wrapper
 * with components inside it is replaced by those components, recursively.
 *
 * Applied to BOTH sides, so the join ranks the components the board draws
 * against the components the page renders — not the one shell `container` the
 * live app wraps its sidebar and main column in against the board's siblings.
 * A wrapper with nothing stamped inside it is KEPT: dropping it would make a
 * whole region vanish from the report instead of reading as a difference. An
 * unstamped node is content by definition — it is a component that lost its
 * stamp, never a wrapper.
 */
export const contentNodesOf = (
  nodes: readonly ComponentNode[],
  wrappers: ReadonlySet<string> = LAYOUT_WRAPPER_TYPES
): readonly ComponentNode[] =>
  nodes.flatMap((node) =>
    node.stamped && wrappers.has(node.name) && node.children.length > 0
      ? contentNodesOf(node.children, wrappers)
      : [node]
  )

// ---------------------------------------------------------------------------
// Unrendered stamps — a stamp with no box is not a component anyone sees
// ---------------------------------------------------------------------------

/** What {@link renderedNodesOf} kept, and the stamps it left out for having no box. */
export interface RenderedReading {
  readonly nodes: readonly ComponentNode[]
  /** Per stamped type, the nodes skipped for a zero-width or zero-height box. */
  readonly unrendered: Readonly<Record<string, number>>
}

/**
 * A tree without its stamped nodes that have NO rendered box.
 *
 * ## Why
 *
 * A stamp is a claim that a component is on the page, and G3 pairs components
 * by `(name, rank)`. A stamped element that occupies no box — a `display: none`
 * host (0 × 0), or an empty island marker such as the closed sidebar drawer's
 * `data-component-type="drawer"` span (0 px tall, 211–390 px wide) — is not a
 * component anyone sees, yet it would take a rank: that 0 px marker would take
 * the first `drawer` rank and pair with the board's record drawer, leaving the
 * live record drawer unmatched and cascading `order` through every row between.
 *
 * ## The rule
 *
 * A STAMPED node whose box has zero width OR zero height, and which no
 * `aria-controls` redirect gave a box ({@link resolveControlledGeometry}), is
 * skipped: its rendered descendants take its place (a zero-height wrapper can
 * still hold visible, overflowing children), it is counted per type in
 * `unrendered`, and it leaves every ancestor's `drawings`. An UNSTAMPED node is
 * always kept, box or not: it is a defect the report must keep showing.
 *
 * Never silent: the counts ride into `structure.json` and print as the
 * `unrendered stamps` line, so the run README can cite what was skipped.
 */
export const renderedNodesOf = (tree: readonly ComponentNode[]): RenderedReading => {
  const unrendered: Record<string, number> = {}
  const skipped = (node: ComponentNode): boolean => node.stamped && node.unrendered === true
  const skippedBelow = (nodes: readonly ComponentNode[]): number =>
    nodes.reduce((sum, n) => sum + (skipped(n) ? 1 : 0) + skippedBelow(n.children), 0)
  const walk = (nodes: readonly ComponentNode[]): readonly ComponentNode[] =>
    nodes.flatMap((node) => {
      if (skipped(node)) {
        unrendered[node.name] = (unrendered[node.name] ?? 0) + 1
        return walk(node.children)
      }
      return [
        {
          ...node,
          drawings: Math.max(0, node.drawings - skippedBelow(node.children)),
          children: walk(node.children),
        },
      ]
    })
  const nodes = walk(tree)
  return { nodes, unrendered }
}

/**
 * The unrendered-stamps line: which stamped types each side skipped for having
 * no box. Printed on every template page, `none` included, so the scope shows.
 */
export const formatUnrenderedStampsLine = (stamps: {
  readonly console: Readonly<Record<string, number>> | null
  readonly board: Readonly<Record<string, number>> | null
}): string => {
  const list = (counts: Readonly<Record<string, number>> | null): string => {
    if (counts === null) return '—'
    const parts = Object.entries(counts)
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .map(([type, n]) => `${type} ${String(n)}`)
    return parts.length === 0 ? 'none' : parts.join(', ')
  }
  return `${'unrendered stamps'.padEnd(32)} skipped live ${list(stamps.console)}; board ${list(stamps.board)}`
}

// ---------------------------------------------------------------------------
// Drawn-only — G3 over what the board draws, not over everything live stamps
// ---------------------------------------------------------------------------

/**
 * Every name a tree stamps, at any depth: the SET of types a board draws.
 *
 * All depths, not the top level: a board `button` nested in a `card` still
 * means "the board draws buttons", so a live `button` at the top level is one
 * the board has an opinion about.
 */
export const stampedNamesOf = (nodes: readonly ComponentNode[]): ReadonlySet<string> =>
  new Set(
    nodes.flatMap((node) => [
      ...(node.stamped ? [node.name] : []),
      ...stampedNamesOf(node.children),
    ])
  )

/** What a drawn-only filter kept, and what it took out of the ranking. */
export interface DrawnOnlyReading {
  readonly nodes: readonly ComponentNode[]
  /** The content count the UNFILTERED report ranks — `contentNodesOf(tree).length`. */
  readonly unfiltered: number
  /** Per type, the stamped live nodes descended through or dropped. */
  readonly excluded: Readonly<Record<string, number>>
}

/**
 * The live side restricted to the types the board draws.
 *
 * ## Why this mode exists
 *
 * A template board stamps only the components it DRAWS — a card, a button, a
 * code block, a table — and leaves its text, links and icons as plain markup.
 * The renderer stamps every component it renders, text and icons included. So
 * the unfiltered G3 reads every live `text` as a component the board is
 * missing, and "structural 0" is unreachable on any template.
 *
 * ## The rule
 *
 * After the layout wrappers are descended ({@link contentNodesOf}), a stamped
 * live node whose type — canonicalised into board vocabulary — is in `drawn` is
 * KEPT, with `drawings` recounted over its drawn descendants only (the board's
 * nested count only ever counts drawn types). Any other stamped node is
 * DESCENDED through: a `drawn` type nested inside it surfaces in its place, and
 * a node with none is dropped. Either way it is counted in `excluded`, so the
 * report can say what the comparison left out.
 *
 * An UNSTAMPED node is always kept. Its name is an island marker, not a type,
 * so the filter cannot judge it — and it is a defect the report must keep
 * showing, not a vocabulary difference to filter away.
 */
export const drawnOnlyNodesOf = (
  tree: readonly ComponentNode[],
  drawn: ReadonlySet<string>,
  canonical: (live: string) => string
): DrawnOnlyReading => {
  const excluded: Record<string, number> = {}
  const isDrawn = (node: ComponentNode): boolean => drawn.has(canonical(node.name))
  const drawnBelow = (nodes: readonly ComponentNode[]): number =>
    nodes.reduce((sum, n) => sum + (n.stamped && isDrawn(n) ? 1 : 0) + drawnBelow(n.children), 0)
  const walk = (nodes: readonly ComponentNode[]): readonly ComponentNode[] =>
    contentNodesOf(nodes).flatMap((node) => {
      if (!node.stamped) return [node]
      if (isDrawn(node)) return [{ ...node, drawings: drawnBelow(node.children) }]
      excluded[node.name] = (excluded[node.name] ?? 0) + 1
      return walk(node.children)
    })
  const nodes = walk(tree)
  return { nodes, unfiltered: contentNodesOf(tree).length, excluded }
}

/** The template-mode block of `capture-console.ts --help`. */
export const TEMPLATE_HELP = `  template mode (a PAIR map — \`{ "pairs": {...} }\`, see README.md):
  --map <path>            with --boards: shoot each pair's board frame. WITHOUT
                          --boards: read each pair's route, viewport, scheme and
                          sign-in role from the map (only when --map is written;
                          the console's route list is the default otherwise)
  --env <path>            per-role accounts: SEED_ADMIN_EMAIL/PASSWORD (falls
                          back to AUTH_ADMIN_*) and SEED_MEMBER_EMAIL/PASSWORD
  --clock <iso>           fix Date.now on BOTH sides before navigation, e.g.
                          2026-09-24T10:00:00+02:00 (an offset or Z is required).
                          Browser only: pin the SERVER to the same instant with
                          \`bun run app:template <slug> --clock <iso>\`
  --mask <selector>       paint every match flat #f0f on BOTH sides before the
                          shot; repeatable, added to each pair's own \`mask\`.
                          Works in console mode too. Recorded in capture.json
  --dataset <name>        live side only: capture the pairs whose \`dataset\` is
                          this (default ${DEFAULT_DATASET}). The board side shoots every pair
`
