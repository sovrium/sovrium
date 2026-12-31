/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * G3-text: the TYPE inside each paired component, board against live.
 *
 * ## Why G3 needs a second reading
 *
 * G3 pairs components by `(name, rank)` and compares their boxes: height,
 * position, nested count. A KPI whose figure is drawn at 22 px medium on the
 * board and rendered at 30 px semibold live sits in the SAME 82 px card, so the
 * row is clean and the difference only reaches the pixel score — where it is
 * one anonymous block among many. A box oracle cannot see a font decision.
 *
 * So each component also carries its TEXT RUNS: every element with visible
 * text of its own, with the computed `font-size`, `font-weight`, `color`
 * (resolved to sRGB hex), `line-height` and `text-transform`, plus the height of
 * the text's own box (a wrapped title is taller). They are read in the browser
 * by `readComponents` (`frame-capture.ts`); this file is the pure half — how the
 * runs of a paired kit are paired, and what counts as a difference.
 *
 * ## The pairing, and why it is anchored on the copy
 *
 * Within one paired kit the runs are aligned by their TEXT first — a longest
 * common subsequence over exact strings, which tolerates a run added or dropped
 * on one side without shifting every run after it. The runs between two anchors
 * are then paired in order, so a figure whose COPY differs ("38" drawn, "83"
 * computed) still meets its counterpart; the entry keeps both strings.
 *
 * ## Drawn-only, always
 *
 * Only the runs the BOARD draws are compared. A live run with no board
 * counterpart is not reported — the renderer writes captions, sr-only labels
 * and helper text a drawing leaves out, exactly the asymmetry `--drawn-only`
 * handles for components. A board run with no live counterpart IS reported, as
 * `missing`: the board drew text the page does not show.
 *
 * ## Counted apart from G3
 *
 * `G3-text` is its own verdict, per pair, and does not enter `structural`: a
 * pair can be structural 0 with G3-text 4, which is precisely the case it
 * exists for.
 *
 * @see scripts/harness/console-capture/frame-capture.ts — `readComponents`
 * @see scripts/harness/console-capture/structure-report.ts — the join
 */

/** One run of text as the browser computed it. */
export interface TextRun {
  /** Document order across the whole reading — how a kit's runs are merged. */
  readonly seq: number
  /** The element's own text, whitespace-collapsed. */
  readonly text: string
  /** Computed `font-size`, CSS px. */
  readonly fontSize: number
  /** Computed `font-weight`, numeric. */
  readonly fontWeight: number
  /** Computed `color`, resolved to sRGB `#rrggbb` (`#rrggbbaa` when not opaque). */
  readonly color: string
  /** Computed `line-height`, CSS px, or `normal`. */
  readonly lineHeight: number | 'normal'
  /** Computed `text-transform` — `uppercase` is a drawing decision like a size. */
  readonly textTransform: string
  /** The text's own box, CSS px: first line's top to last line's bottom. */
  readonly height: number
  /** How many line boxes the run occupies — 2 or more means it wraps. */
  readonly lines: number
}

/** The compared half of a run. */
export type TextMetrics = Omit<TextRun, 'seq' | 'text'>

/** A field G3-text compares, or `missing` for a board run the page does not show. */
export type TextField = keyof TextMetrics | 'missing'

/** Anything that holds runs and nested nodes — a `ComponentNode` or a fixture. */
export interface TextHolder {
  readonly texts?: readonly TextRun[]
  readonly children: readonly TextHolder[]
}

/**
 * Every run inside a node, its own and its descendants', in DOCUMENT order.
 *
 * The reader gives each run to the nearest component around it, so a card's
 * title belongs to the card and its figure to the nested `kpi`; the kit compared
 * is the top-level one, so both are gathered here and merged back by `seq`.
 */
export const allTextsOf = (node: TextHolder): readonly TextRun[] =>
  [...(node.texts ?? []), ...node.children.flatMap((child) => allTextsOf(child))].sort(
    (a, b) => a.seq - b.seq
  )

/** One board run and the live run it was paired with, if any. */
export interface TextPair {
  /** The run's index among the kit's BOARD runs — the `run` of a diff. */
  readonly index: number
  readonly board: TextRun
  readonly live: TextRun | undefined
}

/** Longest common subsequence of two string lists, as index pairs in order. */
const lcsPairs = (
  a: readonly string[],
  b: readonly string[]
): readonly (readonly [number, number])[] => {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      (table[i] as number[])[j] =
        a[i] === b[j]
          ? ((table[i + 1] as number[])[j + 1] as number) + 1
          : Math.max(
              (table[i + 1] as number[])[j] as number,
              (table[i] as number[])[j + 1] as number
            )
  const out: (readonly [number, number])[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push([i, j])
      i += 1
      j += 1
    } else if (
      ((table[i + 1] as number[])[j] as number) >= ((table[i] as number[])[j + 1] as number)
    )
      i += 1
    else j += 1
  }
  return out
}

/**
 * Pair a kit's board runs with its live runs: exact-copy anchors first, then
 * the runs between two anchors in order. Every board run gets an entry; live
 * runs left over are dropped (drawn-only — see the file header).
 */
export const pairTextRuns = (
  board: readonly TextRun[],
  live: readonly TextRun[]
): readonly TextPair[] => {
  const anchors = lcsPairs(
    board.map((r) => r.text),
    live.map((r) => r.text)
  )
  const partner = new Map<number, number>(anchors.map(([b, l]) => [b, l]))
  // The gaps between consecutive anchors (and before the first / after the last).
  const bounds = [[-1, -1] as const, ...anchors, [board.length, live.length] as const]
  for (let k = 0; k < bounds.length - 1; k += 1) {
    const [b0, l0] = bounds[k] as readonly [number, number]
    const [b1, l1] = bounds[k + 1] as readonly [number, number]
    for (let offset = 0; b0 + 1 + offset < b1 && l0 + 1 + offset < l1; offset += 1)
      partner.set(b0 + 1 + offset, l0 + 1 + offset)
  }
  return board.map((run, index) => {
    const l = partner.get(index)
    return { index, board: run, live: l === undefined ? undefined : live[l] }
  })
}

/**
 * The tolerances, and why each is not zero.
 *
 * Both sides are computed styles in the same Chromium, so a real difference is
 * never subtle — the smallest one that matters is a 1–2 px monospace size. The
 * slack only absorbs how a value is WRITTEN: a size in `rem` against one in
 * `px`, a colour in `oklch()` against its sRGB hex (one byte of rounding per
 * channel), a box height rounded to whole pixels.
 */
export const TEXT_TOLERANCE = {
  fontSize: 0.25,
  lineHeight: 0.5,
  height: 1,
  colorChannel: 2,
} as const

const channels = (hex: string): readonly number[] | undefined => {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex)
  if (m === null) return undefined
  const rgb = m[1] as string
  return [0, 2, 4].map((i) => parseInt(rgb.slice(i, i + 2), 16)).concat(parseInt(m[2] ?? 'ff', 16))
}

/** Whether two resolved colours are the same colour, written two ways. */
export const sameColor = (a: string, b: string): boolean => {
  const x = channels(a)
  const y = channels(b)
  if (x === undefined || y === undefined) return a === b
  return x.every((v, i) => Math.abs(v - (y[i] as number)) <= TEXT_TOLERANCE.colorChannel)
}

const sameLineHeight = (a: number | 'normal', b: number | 'normal'): boolean =>
  a === 'normal' || b === 'normal' ? a === b : Math.abs(a - b) <= TEXT_TOLERANCE.lineHeight

/**
 * The fields on which a board run and its live counterpart differ, in a fixed order.
 *
 * `line-height` counts only when the run WRAPS on either side. On one line it
 * moves no glyph — the text box is the font's own, whatever the line box — and
 * the first crm reading showed what counting it anyway does: the sidebar's
 * 20.25 px against 21.21 px flagged every label of an identical rail, burying
 * the KPI figures under 90 rows of nothing. Where a single-line line-height
 * does change a component's height, G3's box comparison already says so.
 * `lines` itself is not compared: a wrap shows up in `height`.
 */
export const differingFields = (board: TextMetrics, live: TextMetrics): readonly TextField[] => [
  ...(Math.abs(board.fontSize - live.fontSize) > TEXT_TOLERANCE.fontSize
    ? (['fontSize'] as const)
    : []),
  ...(board.fontWeight === live.fontWeight ? [] : (['fontWeight'] as const)),
  ...(sameColor(board.color, live.color) ? [] : (['color'] as const)),
  ...(Math.max(board.lines, live.lines) < 2 || sameLineHeight(board.lineHeight, live.lineHeight)
    ? []
    : (['lineHeight'] as const)),
  ...(board.textTransform === live.textTransform ? [] : (['textTransform'] as const)),
  ...(Math.abs(board.height - live.height) > TEXT_TOLERANCE.height ? (['height'] as const) : []),
]

/** One differing run, as `structure.json` records it and the report prints it. */
export interface TextDiff {
  /** The row label of the kit (board vocabulary). */
  readonly kit: string
  /** The kit's rank among its name on the page: 0 = the first `kpi`. */
  readonly rank: number
  /** The run's index among the kit's board runs. */
  readonly run: number
  /** The board's copy, first 40 characters. */
  readonly text: string
  /** The live copy, first 40 characters — only when it differs from the board's. */
  readonly liveText?: string
  readonly fields: readonly TextField[]
  readonly board: TextMetrics
  /** Null for a `missing` run. */
  readonly live: TextMetrics | null
}

const metricsOf = ({ seq: _seq, text: _text, ...metrics }: TextRun): TextMetrics => metrics

/** Clip a copy to what a diff entry keeps. */
export const clipText = (text: string): string => (text.length > 40 ? text.slice(0, 40) : text)

/** The differing runs of one paired kit. */
export const diffTextRuns = (
  kit: string,
  rank: number,
  board: readonly TextRun[],
  live: readonly TextRun[]
): readonly TextDiff[] =>
  pairTextRuns(board, live).flatMap(({ index, board: b, live: l }): readonly TextDiff[] => {
    if (l === undefined)
      return [
        {
          kit,
          rank,
          run: index,
          text: clipText(b.text),
          fields: ['missing'],
          board: metricsOf(b),
          live: null,
        },
      ]
    const fields = differingFields(b, l)
    if (fields.length === 0) return []
    return [
      {
        kit,
        rank,
        run: index,
        text: clipText(b.text),
        ...(l.text === b.text ? {} : { liveText: clipText(l.text) }),
        fields,
        board: metricsOf(b),
        live: metricsOf(l),
      },
    ]
  })

const show = (field: keyof TextMetrics, m: TextMetrics): string => {
  const v = m[field]
  return typeof v === 'number' && field !== 'fontWeight' && field !== 'lines'
    ? `${String(v)}px`
    : String(v)
}

/** One diff, one line: `kpi#0 run 1 "38" fontSize 22px→30px, fontWeight 500→600`. */
export const formatTextDiff = (diff: TextDiff): string => {
  const where = `${diff.kit}#${String(diff.rank)} run ${String(diff.run)} ${JSON.stringify(diff.text)}`
  if (diff.live === null) return `  ${where} missing live`
  const { live } = diff
  const changes = diff.fields
    .filter((f): f is keyof TextMetrics => f !== 'missing')
    .map((f) => `${f} ${show(f, diff.board)}→${show(f, live)}`)
  return (
    `  ${where}${diff.liveText === undefined ? '' : ` (live ${JSON.stringify(diff.liveText)})`} ` +
    changes.join(', ')
  )
}

/** How many diff lines a page prints before it says how many more there are. */
export const TEXT_LINES_SHOWN = 12

/**
 * The page's G3-text block: its verdict, then the first
 * {@link TEXT_LINES_SHOWN} differing runs. `structure.json` keeps them all.
 */
export const formatTextBlock = (diffs: readonly TextDiff[], compared: number): string => {
  const kits = new Set(diffs.map((d) => `${d.kit}#${String(d.rank)}`)).size
  const head =
    `${'G3-text'.padEnd(32)} ${String(diffs.length)} of ${String(compared)} board run(s) differ` +
    (diffs.length === 0 ? '' : ` in ${String(kits)} kit(s)`)
  const shown = diffs.slice(0, TEXT_LINES_SHOWN).map(formatTextDiff)
  const more =
    diffs.length > TEXT_LINES_SHOWN
      ? [`  … ${String(diffs.length - TEXT_LINES_SHOWN)} more in structure.json`]
      : []
  return [head, ...shown, ...more].join('\n')
}
