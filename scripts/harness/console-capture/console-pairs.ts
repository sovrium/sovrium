/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of CONSOLE parity: what a console board map and a console
 * selector config add to template mode, and nothing else.
 *
 * The console boards (a design canvas; a run is given its folder, `--boards`) are measured with template mode against the
 * parity host (`behaviour/parity/`). Four things a template map never
 * needed:
 *
 * 1. **A pair may be unmeasurable.** A toast, an offline shell or a failed read
 *    is a state the harness cannot stage deterministically. The map still names
 *    such a board — one entry per board is the point of the map — but marks it
 *    `"live-only": true` with a `reason`, and every reader skips it
 *    ({@link isLiveOnly}, {@link liveOnlyPairsOf}).
 * 2. **An overlay is reached by a walk, not one click.** `state` is a list of
 *    steps in the behaviour scenarios' closed vocabulary
 *    (`behaviour/scenario-schema.ts`), decoded here so a typo fails the map
 *    rather than the capture. `language` sets the signed-in account's console
 *    language for the pair and restores English after it. `clock` pins the
 *    BROWSER's "now" for this pair alone, where a board draws another day as
 *    today than the run's clock (A2 marks Oct 14 under an Oct 15 run); the
 *    server keeps the run's clock ({@link withPairClock}).
 * 3. **The boards stamp nothing.** A template board stamps `data-kit`; a console
 *    board is drawn with classes. So the console selector config names KINDS —
 *    `{ "<kind>": { "board": <css>, "live": <css> } }` — and both pages are
 *    stamped `data-parity-kind="<kind>"` before G3 reads them, which keeps the
 *    G3 reader itself unchanged ({@link parseKinds}).
 * 4. **A modal is a surface of its own, wherever the DOM puts it.** A kind marked
 *    `"overlay": true` is lifted out of the component it is nested in before
 *    ranking ({@link hoistOverlays}): the CSV import dialog is mounted inside
 *    the grid's toolbar, so read in place it was a drawing of the toolbar and
 *    its row read "missing live" beside the board's top-level dialog.
 *
 * Kept free of Playwright, like `template-mode.ts`, which imports it.
 *
 * @see scripts/harness/console-capture/console-state.ts — the browser half
 */

import { parseClock } from '../../lib/dev-clock'
import { decodeStep, type Step } from './behaviour/scenario-schema'
import type { ComponentNode } from './template-mode'

/** The attribute every console kind is stamped with, on both sides. */
export const KIND_ATTRIBUTE = 'data-parity-kind'

/** What a console pair adds to a template pair. */
export interface PairState {
  /** Steps run on the live page after it settles, before the shot. */
  readonly state?: readonly Step[]
  /** The console language of the signed-in account for this pair (`fr`). */
  readonly language?: string
  /** The browser's fixed "now" for this pair, UTC ISO; the run's `--clock` otherwise. */
  readonly clock?: string
}

/** One kind of console component: how each side finds it. */
export interface ConsoleKind {
  readonly board: string
  readonly live: string
  /** A modal surface: read as a top-level component wherever it is mounted ({@link hoistOverlays}). */
  readonly overlay?: true
}

/** Kind name → selectors, in the order they are stamped. */
export type ConsoleKinds = Readonly<Record<string, ConsoleKind>>

/**
 * What a console selector config adds to a template one. Console boards stamp
 * nothing: `kinds` are stamped on both sides first. `backdrop` names, per side,
 * the scrim an open modal paints over the page: while one is visible, a stamped
 * component that is neither inside an `overlay` kind nor holding one is BEHIND
 * the modal and is not stamped at all (`stampKinds`, `console-state.ts`). A
 * board paints the page behind a sheet as a blurred picture with nothing
 * stamped in it, while the live page renders it for real, so without this the
 * live side reports every badge behind the sheet as a component the board lacks.
 */
export interface ConsoleSelectors {
  readonly kinds?: ConsoleKinds
  readonly backdrop?: ConsoleBackdrop
}

/** The scrim of an open modal, per side. */
export interface ConsoleBackdrop {
  readonly board: string
  readonly live: string
}

const isRecord = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw)

/** Whether a raw pair entry is marked unmeasurable. */
export const isLiveOnly = (raw: unknown): boolean => isRecord(raw) && raw['live-only'] === true

/**
 * Every unmeasurable pair of a raw map, with its reason. A `live-only` entry
 * with no reason is refused: the reason is the only thing such an entry carries.
 */
export const liveOnlyPairsOf = (
  raw: unknown
): readonly { readonly slug: string; readonly board: string; readonly reason: string }[] => {
  const pairs = isRecord(raw) && isRecord(raw['pairs']) ? raw['pairs'] : {}
  return Object.entries(pairs).flatMap(([slug, entry]) => {
    if (!isLiveOnly(entry) || !isRecord(entry)) return []
    const { reason, board } = entry
    if (typeof reason !== 'string' || reason.trim() === '')
      throw new Error(`pair \`${slug}\` is live-only and must say why in \`reason\``)
    return [{ slug, board: typeof board === 'string' ? board : '', reason }]
  })
}

/** Read a pair's `state`, `language` and `clock`. Absent keys give an empty object. */
export const parsePairState = (slug: string, raw: Record<string, unknown>): PairState => {
  const { state, language, clock } = raw
  if (state !== undefined && !Array.isArray(state))
    throw new Error(`pair \`${slug}\`: \`state\` must be a list of scenario steps`)
  if (language !== undefined && (typeof language !== 'string' || !/^[a-z]{2}$/.test(language)))
    throw new Error(`pair \`${slug}\`: \`language\` must be a two-letter code, e.g. "fr"`)
  if (clock !== undefined && typeof clock !== 'string')
    throw new Error(
      `pair \`${slug}\`: \`clock\` must be an ISO instant, e.g. "2026-10-14T10:00:00Z"`
    )
  const steps = (state ?? []).map((step: unknown, i: number) => {
    const decoded = decodeStep(step, `pair \`${slug}\` state[${String(i)}]`)
    if (decoded.kind === 'shot')
      throw new Error(`pair \`${slug}\` state[${String(i)}]: the pair IS the shot`)
    return decoded
  })
  return {
    ...(steps.length === 0 ? {} : { state: steps }),
    ...(language === undefined ? {} : { language }),
    ...(clock === undefined ? {} : { clock: parseClock(clock).toISOString() }),
  }
}

/**
 * The capture options of one target: the run's, with the pair's own browser
 * clock on the LIVE side (no `boards`). A board is a drawing and has no clock.
 */
export const withPairClock = <
  O extends { readonly clock?: string | undefined; readonly boards?: string | undefined },
>(
  options: O,
  target: { readonly console?: PairState | undefined }
): O =>
  options.boards === undefined && target.console?.clock !== undefined
    ? { ...options, clock: target.console.clock }
    : options

/**
 * Read a selector config's optional `kinds`. A kind name is an attribute VALUE
 * the G3 reader pairs by rank, so it must not be a layout wrapper G3 descends
 * through (`grid`, `container`…) — a name such as `records-grid` is used instead.
 */
export const parseKinds = (raw: unknown): ConsoleSelectors => {
  const kinds = isRecord(raw) ? raw['kinds'] : undefined
  const backdrop = parseBackdrop(isRecord(raw) ? raw['backdrop'] : undefined)
  if (kinds === undefined) {
    if (backdrop !== undefined) throw new Error('--selectors: `backdrop` needs `kinds`')
    return {}
  }
  if (!isRecord(kinds) || Object.keys(kinds).length === 0)
    throw new Error('--selectors: `kinds` must be a non-empty object of { board, live }')
  const out: Record<string, ConsoleKind> = {}
  for (const [name, entry] of Object.entries(kinds)) {
    if (!/^[a-z][a-z0-9-]*$/.test(name))
      throw new Error(`--selectors: kind \`${name}\` must be kebab-case`)
    const board = isRecord(entry) ? entry['board'] : undefined
    const live = isRecord(entry) ? entry['live'] : undefined
    if (typeof board !== 'string' || board === '' || typeof live !== 'string' || live === '')
      throw new Error(`--selectors: kind \`${name}\` needs non-empty \`board\` and \`live\``)
    const overlay = isRecord(entry) ? entry['overlay'] : undefined
    if (overlay !== undefined && overlay !== true)
      throw new Error(`--selectors: kind \`${name}\`: \`overlay\` is \`true\` or absent`)
    out[name] = overlay === true ? { board, live, overlay } : { board, live }
  }
  if (backdrop !== undefined && overlayKindsOf(out).size === 0)
    throw new Error('--selectors: `backdrop` needs at least one `overlay` kind')
  return backdrop === undefined ? { kinds: out } : { kinds: out, backdrop }
}

const parseBackdrop = (raw: unknown): ConsoleBackdrop | undefined => {
  if (raw === undefined) return undefined
  const board = isRecord(raw) ? raw['board'] : undefined
  const live = isRecord(raw) ? raw['live'] : undefined
  if (typeof board !== 'string' || board === '' || typeof live !== 'string' || live === '')
    throw new Error('--selectors: `backdrop` needs non-empty `board` and `live`')
  return { board, live }
}

/** The names of the kinds marked `overlay`. Empty without kinds. */
export const overlayKindsOf = (kinds: ConsoleKinds | undefined): ReadonlySet<string> =>
  new Set(
    Object.entries(kinds ?? {})
      .filter(([, kind]) => kind.overlay === true)
      .map(([name]) => name)
  )

/** What one subtree gives up: itself without its overlays, and the overlays. */
interface Lifted {
  readonly node: ComponentNode
  readonly overlays: readonly ComponentNode[]
}

const weightOf = (node: ComponentNode): number => (node.stamped ? 1 : 0) + node.drawings

const liftFrom = (node: ComponentNode, overlays: ReadonlySet<string>): Lifted => {
  const isOverlay = (child: ComponentNode): boolean => child.stamped && overlays.has(child.name)
  const parts = node.children.map((child) =>
    isOverlay(child) ? undefined : liftFrom(child, overlays)
  )
  const found = node.children.flatMap((child, i) =>
    isOverlay(child) ? [child] : (parts[i]?.overlays ?? [])
  )
  if (found.length === 0) return { node, overlays: [] }
  return {
    node: {
      ...node,
      drawings: node.drawings - found.reduce((sum, o) => sum + weightOf(o), 0),
      children: parts.flatMap((part) => (part === undefined ? [] : [part.node])),
    },
    overlays: found,
  }
}

/**
 * Lift every overlay nested in another component to the top level, after the
 * top-level nodes, in document order — the paint order of a modal, and where a
 * portal would have put it. The host loses the overlay's weight from its
 * `drawings` (and so do its ancestors) and its texts with its children, so
 * nothing is counted twice. An overlay nested in an overlay rides with its
 * outer one; a top-level overlay stays where it is. Applied to both sides.
 */
export const hoistOverlays = (
  nodes: readonly ComponentNode[],
  overlays: ReadonlySet<string>
): readonly ComponentNode[] => {
  if (overlays.size === 0) return nodes
  const lifted = nodes.map((node) =>
    node.stamped && overlays.has(node.name) ? { node, overlays: [] } : liftFrom(node, overlays)
  )
  return [...lifted.map((l) => l.node), ...lifted.flatMap((l) => l.overlays)]
}
