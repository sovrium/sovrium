/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a capture run captures: the target shape, and the pure rules that turn
 * a route list, the console board map or a template PAIR map into targets.
 *
 * Split out of `capture-console.ts`, which re-exports every name here, so that
 * file stays within its size ceiling and so the template-mode half of target
 * resolution sits beside the console half it mirrors. Nothing here opens a
 * browser.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 */

import { slugForRoute } from './capture-routes'
import {
  boardFor,
  DEFAULT_DATASET,
  NO_PAD,
  parsePairMap,
  schemesOfPair,
  type Pad,
  type SignInRole,
} from './template-mode'
import type { PairState } from './console-pairs'
import type { MaskRecord } from './frame-capture'

type Scheme = 'light' | 'dark'

/**
 * Per-slug capture options, declared beside the page in BOTH maps.
 *
 * Both halves of a pair need pinning or neither is: `board-map.json` carries the
 * board's, `routes.json` carries the console's, and they are read by the same
 * {@link parseCaptureOverrides} into the same field so the two sides cannot
 * drift in shape. A block on one side only is the mismatch this exists to
 * close, seen from the other direction.
 *
 * A capture option that a slug needs and the command line does not carry is a
 * fact about THAT PAGE, not about the run: `code` and `code-editor` split 2/2
 * like their console twins only at `dpr 1` / `maxPartHeight 4000`, and a
 * default recapture silently reopens `part-count-mismatch` on both. Writing it
 * down beside the board is what makes an unremembered flag impossible.
 *
 * Resolution order is DEFAULT < per-slug < explicit flag. The flag wins so an
 * operator deliberately re-shooting one page at another scale is not overruled
 * by a file; the per-slug value wins over the built-in default so the ordinary
 * "recapture everything" run is correct with no flags at all.
 */
export interface CaptureOverrides {
  readonly dpr?: number
  readonly maxPartHeight?: number
}

/** One capture target: a route (console mode) or a board file (boards mode). */
export interface CaptureTarget {
  /** Folder name under `--out`. Route path minus the leading `/`, `/` -> `--`. */
  readonly slug: string
  /** Path to request, relative to the served base. */
  readonly path: string
  /** Boards mode only: the board file serving the dark scheme, when one exists. */
  readonly darkPath?: string
  /** Free-form grouping carried through from `routes.json`, for the summary. */
  readonly group?: string
  /** This slug's own capture options, from `routes.json` or `board-map.json`. */
  readonly capture?: CaptureOverrides
  // ── Template mode only (a pair map), all absent in console mode ───────────
  /** 0-based `.f` frame inside the board, light scheme. Present = frame mode. */
  readonly frame?: number
  /** 0-based `.f` frame for the dark scheme. */
  readonly darkFrame?: number
  /** Live viewport, both axes, CSS px — the frame's own size. */
  readonly viewportSize?: { readonly width: number; readonly height: number }
  /** The schemes this pair is captured in; absent = every scheme of the run. */
  readonly schemes?: readonly Scheme[]
  /** Who is signed in on the live side. */
  readonly signInRole?: SignInRole
  /** This pair's own masks, on top of `--mask`. */
  readonly mask?: readonly string[]
  /** Clicked on the live side before the shot. */
  readonly open?: string
  /** Console pairs: the live walk and language before the shot (`console-state.ts`). */
  readonly console?: PairState
  /** The status the live route must answer; absent = any 2xx. */
  readonly expectStatus?: number
  /**
   * This side's crop: the element whose padded box is shot instead of the
   * viewport (live) or the whole frame (board, inside the frame). Absent = no crop.
   */
  readonly crop?: TargetCrop
}

/** One side's crop, as a capture applies it. */
export interface TargetCrop {
  readonly selector: string
  readonly pad: Pad
}

/**
 * The capture options in force for one target: default, then the slug's own,
 * then whatever the command line explicitly said.
 *
 * Pure and separate because the ORDER is the decision — see
 * {@link CaptureOverrides}. `explicit` carries only the flags that were
 * actually written, which is why `parseArgs` records their presence rather than
 * only their value: a `--dpr` left at its default is indistinguishable from an
 * absent one by value alone, and would silently overrule every per-slug entry.
 */
export const resolveCaptureOptions = (input: {
  readonly defaults: { readonly dpr: number; readonly maxPartHeight: number }
  readonly perSlug: CaptureOverrides | undefined
  readonly explicit: CaptureOverrides
}): { readonly dpr: number; readonly maxPartHeight: number } => ({
  dpr: input.explicit.dpr ?? input.perSlug?.dpr ?? input.defaults.dpr,
  maxPartHeight:
    input.explicit.maxPartHeight ?? input.perSlug?.maxPartHeight ?? input.defaults.maxPartHeight,
})

/**
 * Apply `--only` to the resolved target list.
 *
 * Three rules:
 *
 * 1. an EMPTY filter means "everything" — that is what no `--only` looks like;
 * 2. a NON-EMPTY filter always narrows, and can never widen. `parseArgs`
 *    guarantees the set is empty only when the flag was genuinely absent, so
 *    the two cases can never be confused here;
 * 3. a value matching no target is an ERROR naming the value, not a silent
 *    omission. A typo'd slug would leave a shorter run that looks successful.
 */
export const selectTargets = (
  all: readonly CaptureTarget[],
  only: readonly string[]
): readonly CaptureTarget[] => {
  if (only.length === 0) return all
  const wanted = new Set(only)
  const unmatched = only.filter((slug) => !all.some((t) => t.slug === slug))
  if (unmatched.length > 0)
    throw new Error(
      `--only named ${String(unmatched.length)} slug(s) that no target matches: ` +
        `${unmatched.join(', ')}. ${String(all.length)} target(s) were resolved; check the ` +
        'spelling against routes.json or board-map.json'
    )
  // Filtered in the CORPUS's order, not the flag's, so a run's output ordering
  // does not depend on the order the slugs happened to be typed in.
  return all.filter((t) => wanted.has(t.slug))
}

/**
 * Read one entry's `capture` block, refusing a value that is not a positive
 * number rather than coercing it.
 *
 * Shared by BOTH maps — `routes.json` for the console side, `board-map.json`
 * for the board side — so a block means the same thing wherever it is written,
 * and a shape error is reported the same way.
 *
 * A `maxPartHeight` of `"4000"` or `0` would reach `planParts` and either throw
 * far from its cause or split the page into nonsense, and the whole point of
 * writing the option down is that nobody has to remember it — so it has to be
 * right in the file, not right at the call site.
 */
export const parseCaptureOverrides = (slug: string, raw: unknown): CaptureOverrides => {
  if (raw === undefined) return {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new Error(`board map entry \`${slug}\`: \`capture\` must be an object`)
  const read = (key: 'dpr' | 'maxPartHeight'): readonly [typeof key, number][] => {
    const value = (raw as Record<string, unknown>)[key]
    if (value === undefined) return []
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
      throw new Error(
        `board map entry \`${slug}\`: \`capture.${key}\` must be a positive number, got ` +
          `${JSON.stringify(value)}`
      )
    return [[key, value]]
  }
  return Object.fromEntries([...read('dpr'), ...read('maxPartHeight')])
}

/**
 * Read a route list in either shape: a bare array, or the `{ routes: [...] }`
 * envelope `scripts/harness/console-capture/design-system-routes.json` actually
 * uses. Accepting both means neither side has to know what the other wrote.
 */
export const parseRoutesDocument = (raw: unknown): readonly CaptureTarget[] => {
  const rows = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { routes?: unknown }).routes)
      ? ((raw as { routes: unknown[] }).routes as unknown[])
      : undefined
  if (!rows) throw new Error('routes file must be an array, or an object with a `routes` array')
  return rows.map((row, i) => {
    const entry = row as { route?: unknown; slug?: unknown; group?: unknown; capture?: unknown }
    if (typeof entry.route !== 'string' || entry.route === '')
      throw new Error(`routes[${String(i)}] has no \`route\` string`)
    const slug =
      typeof entry.slug === 'string' && entry.slug !== '' ? entry.slug : slugForRoute(entry.route)
    const overrides = parseCaptureOverrides(slug, entry.capture)
    return {
      slug,
      path: entry.route,
      ...(typeof entry.group === 'string' ? { group: entry.group } : {}),
      ...(Object.keys(overrides).length > 0 ? { capture: overrides } : {}),
    }
  })
}

/** Turn the board map into capture targets, one per mapped slug. */
export const targetsFromBoardMap = (raw: unknown): readonly CaptureTarget[] => {
  const { boards } = raw as {
    boards?: Record<string, { light?: string; dark?: string; capture?: unknown }>
  }
  if (!boards || typeof boards !== 'object') throw new Error('board map has no `boards` object')
  return Object.entries(boards).map(([slug, entry]) => {
    if (typeof entry.light !== 'string')
      throw new TypeError(`board map entry \`${slug}\` has no \`light\` board file`)
    const overrides = parseCaptureOverrides(slug, entry.capture)
    return {
      slug,
      path: `/${entry.light}`,
      group: 'board',
      ...(typeof entry.dark === 'string' ? { darkPath: `/${entry.dark}` } : {}),
      ...(Object.keys(overrides).length > 0 ? { capture: overrides } : {}),
    }
  })
}

/**
 * Turn a TEMPLATE pair map into capture targets for one side.
 *
 * Board side: every pair, whatever its dataset — the boards do not depend on
 * which data dir the live app was booted on. `path` / `darkPath` are the board
 * files of the pair's two schemes and `frame` / `darkFrame` their frames.
 *
 * Live side: only the pairs whose `dataset` is the run's `--dataset`, so an
 * empty-state frame is captured by a second run against an unseeded instance
 * into the SAME `--out`, and the two runs never overwrite each other.
 *
 * A map-wide `dpr` is folded into each pair's `capture` block, under the pair's
 * own value — the resolution order is still default < map < pair < flag.
 */
export const targetsFromPairMap = (
  raw: unknown,
  side: 'board' | 'live',
  dataset: string = DEFAULT_DATASET
): readonly CaptureTarget[] => {
  const map = parsePairMap(raw)
  return map.pairs
    .filter((pair) => side === 'board' || pair.dataset === dataset)
    .map((pair) => {
      const overrides = {
        ...(map.dpr === undefined ? {} : { dpr: map.dpr }),
        ...parseCaptureOverrides(pair.slug, pair.capture),
      }
      const light = boardFor(pair, 'light')
      const dark = boardFor(pair, 'dark')
      const frames = {
        ...(light.frame === undefined ? {} : { frame: light.frame }),
        ...(dark.frame === undefined ? {} : { darkFrame: dark.frame }),
      }
      const common = {
        slug: pair.slug,
        ...frames,
        schemes: schemesOfPair(pair.scheme, ['light', 'dark']),
        ...(pair.mask.length === 0 ? {} : { mask: pair.mask }),
        ...(Object.keys(overrides).length > 0 ? { capture: overrides } : {}),
      }
      const pad = pair.pad ?? NO_PAD
      if (side === 'board')
        return {
          ...common,
          path: `/${light.board}`,
          group: 'board',
          ...(pair.scheme === 'light' ? {} : { darkPath: `/${dark.board}` }),
          ...(pair.crop?.board === undefined ? {} : { crop: { selector: pair.crop.board, pad } }),
        }
      return {
        ...common,
        path: pair.route,
        group: 'pair',
        viewportSize: pair.viewport,
        signInRole: pair.signIn,
        ...(pair.open === undefined ? {} : { open: pair.open }),
        ...(pair.console === undefined ? {} : { console: pair.console }),
        ...(pair.expectStatus === undefined ? {} : { expectStatus: pair.expectStatus }),
        ...(pair.crop === undefined ? {} : { crop: { selector: pair.crop.live, pad } }),
      }
    })
}
/**
 * The template-mode fields of a manifest, and ONLY the ones in force.
 *
 * Every key is omitted when it has nothing to say, which is what keeps a
 * console capture's `capture.json` byte-identical to the one written before
 * template mode existed: no masks, no clock and no frame add no key at all.
 */
export const manifestExtras = (
  options: { readonly clock?: string | undefined },
  maskRecords: readonly MaskRecord[],
  frame: number | undefined,
  crop?: CropRecord
): {
  readonly frame?: number
  readonly mask?: readonly MaskRecord[]
  readonly clock?: string
  readonly crop?: CropRecord
} => ({
  ...(frame === undefined ? {} : { frame }),
  ...(maskRecords.length === 0 ? {} : { mask: maskRecords }),
  ...(options.clock === undefined ? {} : { clock: options.clock }),
  ...(crop === undefined ? {} : { crop }),
})

/** What a cropped shot records in `capture.json`: the rule, and the box it produced. */
export interface CropRecord extends TargetCrop {
  /** The shot's box, DOCUMENT coordinates, CSS px, padding included. */
  readonly box: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
}
