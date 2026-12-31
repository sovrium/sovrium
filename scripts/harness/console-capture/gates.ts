/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The VERDICT half of the comparer: which rows fail, and which are excused.
 *
 * `compare-captures.ts` measures; this decides. They are separate modules for
 * two reasons beyond the line ceiling that forced the split. The metric is
 * about pixels and the verdict is about policy, and they move on different
 * clocks — the pixel rules have not changed since review 1 while the gates
 * gained three flags in one afternoon. And the types here are STRUCTURAL
 * ({@link GatedRow}), so this file depends on nothing: a gate reads eight
 * fields off a scored row and needs no opinion about how they were obtained.
 *
 * Four gates, and what matters is that G1 and G2 stop being diagnostics printed
 * beside a score and start deciding the exit code. See {@link gateFailures}.
 *
 * @see scripts/harness/console-capture/compare-captures.ts
 */

/** What a gate reads off a scored row, and nothing more. */
export interface GatedRow {
  readonly slug: string
  readonly scheme: string
  readonly alignment: string
  /** `matched / compared`, 0..1. Null whenever the pair could not be compared. */
  readonly score: number | null
  readonly heightDelta: number
  readonly currentHeight: number
  readonly targetHeight: number
  /** The ruling that excuses this row from every gate, or null. */
  readonly exempt: string | null
}

/** The two flags that decide what is excused. */
export interface ExemptionOptions {
  readonly exemptMissingDark: boolean
  readonly exemptions: Exemptions
}

/** Everything the four gates read. */
export interface GateOptions {
  readonly threshold: number | undefined
  readonly requireEqualHeight: boolean
  readonly requireAlign: boolean
  readonly floors: Floors
  readonly floorEpsilon: number
}

/**
 * Per-slug, per-scheme excuses, each CITING a ruling.
 *
 * `{ "design-system--foundations": { "dark": "D6-6" } }` — the value is the
 * decision that excuses the row, and it is required. An exemption with no
 * citation is a lowered threshold wearing a costume: it hides the same row and
 * leaves nobody able to say who decided that, or when it stops applying.
 */
export type Exemptions = Readonly<Record<string, Readonly<Record<string, string>>>>

/** Which gate a row failed, and what to do about it. */
export type Gate = 'threshold' | 'height' | 'align' | 'floor'

/** Per-page identical-render floors, keyed by {@link floorKey}. */
export type Floors = Readonly<Record<string, number>>

/**
 * How much below its own floor a row may still sit, in PERCENTAGE POINTS.
 *
 * Not zero, because the floor is itself a measurement: two runs of the same
 * calibration differ in the last thousandths, and a gate that demands a row
 * reproduce a measurement exactly is measuring the measurement. 0.05 pp is an
 * order of magnitude under the smallest real finding review 2 recorded.
 */
export const DEFAULT_FLOOR_EPSILON = 0.05

/**
 * The closing bar, in PERCENT: a pair closes at a G4 score of 98.0 % or more. A
 * floor never RAISES the bar above it: a deterministic page reproduces at 100
 * %, and a floor gate of `floor - epsilon` alone would then demand pixel
 * identity with a drawing. The floor only LOWERS the bar, for a page whose own
 * reproduction falls short of 98 %.
 */
export const G4_CLOSING_BAR = 98

/**
 * The score a floored row must reach, in percent: `min(closing bar, floor - epsilon)`.
 * Every row that passed `floor - epsilon` still passes; only rows held above
 * the closing bar by their own floor are relaxed to it.
 */
export const floorBarOf = (floor: number, epsilon: number): number =>
  Math.min(G4_CLOSING_BAR, floor * 100 - epsilon)

/** The key a floor is stored under: a floor is per page AND per scheme. */
export const floorKey = (slug: string, scheme: string): string => `${slug}::${scheme}`

/**
 * Read per-page floors out of a `scores.json` produced by two captures of the
 * SAME render — see the header for how that file is made.
 *
 * A row with no score contributes no floor: a pair that could not be compared
 * says nothing about what identical costs. A file yielding NO floors throws
 * rather than silently gating nothing, which is the vacuous-gate failure this
 * script keeps finding in other people's tools.
 */
export const readFloors = (raw: unknown): Floors => {
  const rows = (raw as { pages?: unknown } | null | undefined)?.pages
  if (!Array.isArray(rows))
    throw new TypeError('--floor-from needs a scores.json with a `pages` array')
  const floors = Object.fromEntries(
    rows.flatMap((r) => {
      const { slug, scheme, score } = r as { slug?: unknown; scheme?: unknown; score?: unknown }
      return typeof slug === 'string' && typeof scheme === 'string' && typeof score === 'number'
        ? [[floorKey(slug, scheme), score] as const]
        : []
    })
  )
  if (Object.keys(floors).length === 0)
    throw new Error(
      '--floor-from named a scores.json with no scored page in it — a floor file that floors ' +
        'nothing is a gate that passes on an empty set'
    )
  return floors
}

/** One row's failure of one gate. A row can fail several. */
export interface GateFailure {
  readonly gate: Gate
  readonly slug: string
  readonly scheme: string
  readonly detail: string
}

/** A row with its exemption resolved, whatever else that row carries. */
export type Exempted<T> = T & { readonly exempt: string | null }

/**
 * Read an exemption map, in either shape: the bare object, or the
 * `{ "exemptions": { ... } }` envelope a hand-written file tends to grow.
 *
 * Every citation is REQUIRED to be a non-empty string, and a violation names
 * the slug and the scheme rather than being coerced away — see
 * {@link Exemptions} for why the citation is the whole point of the file.
 */
export const parseExemptions = (raw: unknown): Exemptions => {
  const body =
    typeof raw === 'object' &&
    raw !== null &&
    typeof (raw as { exemptions?: unknown }).exemptions === 'object' &&
    (raw as { exemptions?: unknown }).exemptions !== null
      ? (raw as { exemptions: unknown }).exemptions
      : raw
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new Error('exemptions file must be an object keyed by slug')
  return Object.fromEntries(
    Object.entries(body as Record<string, unknown>).map(([slug, schemes]) => {
      if (typeof schemes !== 'object' || schemes === null || Array.isArray(schemes))
        throw new Error(`exemptions[${slug}] must be an object keyed by scheme`)
      return [
        slug,
        Object.fromEntries(
          Object.entries(schemes as Record<string, unknown>).map(([scheme, citation]) => {
            if (typeof citation !== 'string' || citation.trim() === '')
              throw new Error(
                `exemptions[${slug}][${scheme}] must cite a ruling — an exemption with no ` +
                  'citation is a lowered threshold wearing a costume'
              )
            return [scheme, citation]
          })
        ),
      ]
    })
  )
}

/**
 * The ruling that excuses a row, or `undefined` when nothing does.
 *
 * `--exempt-missing-dark` is deliberately NARROW: it excuses a DARK row that is
 * `missing-side`, and nothing else. Those are the pairs that have no dark
 * board, not a scoring failure, and it must not quietly also excuse a dark row
 * that scored badly, which is a finding.
 */
export const exemptionFor = (
  page: Pick<GatedRow, 'slug' | 'scheme' | 'alignment'>,
  options: ExemptionOptions
): string | undefined => {
  const cited = options.exemptions[page.slug]?.[page.scheme]
  if (cited !== undefined) return cited
  return options.exemptMissingDark && page.scheme === 'dark' && page.alignment === 'missing-side'
    ? '--exempt-missing-dark'
    : undefined
}

/**
 * Attach each row's exemption before anything reads it.
 *
 * Generic in the row so the caller keeps its own type: the comparer's rows
 * carry SSIM, part counts and a diff file list that no gate reads, and a
 * signature written in terms of the comparer's own row type would drag the
 * whole metric module in here to say nothing.
 */
export const withExemptions = <T extends Pick<GatedRow, 'slug' | 'scheme' | 'alignment'>>(
  pages: readonly T[],
  options: ExemptionOptions
): readonly Exempted<T>[] =>
  pages.map((page) => ({ ...page, exempt: exemptionFor(page, options) ?? null }))

/**
 * The score verdict for one row: its own floor where it has one, the corpus
 * threshold where it does not.
 *
 * Never both. A row the floor file covers is judged by the per-page number and
 * not additionally by the corpus-wide one — two verdicts on one score is two
 * lines saying the same thing, and the per-page one is the better of the two.
 */
const scoreFailures = (
  page: GatedRow,
  at: (gate: Gate, detail: string) => GateFailure,
  options: Pick<GateOptions, 'threshold' | 'floors' | 'floorEpsilon'>
): readonly GateFailure[] => {
  const floor = options.floors[floorKey(page.slug, page.scheme)]
  if (floor !== undefined) {
    const bar = floorBarOf(floor, options.floorEpsilon)
    if (page.score !== null && page.score * 100 >= bar) return []
    const why =
      `min(${String(G4_CLOSING_BAR)}% closing bar, floor ${(floor * 100).toFixed(2)}% ` +
      `- ${String(options.floorEpsilon)}pp)`
    return [
      at(
        'floor',
        page.score === null
          ? `not scored (${page.alignment}); bar ${bar.toFixed(2)}% = ${why}`
          : `${(page.score * 100).toFixed(2)}% < ${bar.toFixed(2)}% = ${why}`
      ),
    ]
  }
  if (options.threshold === undefined) return []
  if (page.score !== null && page.score * 100 >= options.threshold) return []
  return [
    at(
      'threshold',
      page.score === null
        ? `not scored (${page.alignment})`
        : `${(page.score * 100).toFixed(2)}% < ${String(options.threshold)}%`
    ),
  ]
}

/**
 * Every gate failure across the corpus — the run's verdict, as rows.
 *
 * Four gates, and each one decides the exit code:
 *
 * - `threshold` — the pixel score against one corpus-wide number.
 * - `floor` (G4) — the pixel score against THIS page's own identical-render
 *   floor, capped at the closing bar ({@link floorBarOf}), which is the shape a
 *   per-page gate actually has. It applies only to rows the floor file covers;
 *   the rest fall back to `threshold`, and the coverage is printed so a floor
 *   file covering three rows cannot look like a corpus-wide gate.
 * - `height` (G2) — `heightDelta === 0`. The pixel score is computed over the
 *   COMMON INTERSECTION, so missing height is cropped away before comparison
 *   and a page can be 4,324 px short at 98.28 %. A score is therefore not
 *   evidence of equal height, and nothing but this gate is.
 * - `align` (G1) — part counts and widths agree, i.e. `alignment === 'ok'`.
 *
 * An exempt row contributes NO failures, to any gate. That is what makes the
 * exit code the verdict for the light corpus while the dark pairs are on disk
 * unscored: `--threshold 95 --exempt-missing-dark`.
 */
export const gateFailures = (
  pages: readonly GatedRow[],
  options: GateOptions
): readonly GateFailure[] =>
  pages.flatMap((p) => {
    if (p.exempt !== null) return []
    const at = (gate: Gate, detail: string): GateFailure => ({
      gate,
      slug: p.slug,
      scheme: p.scheme,
      detail,
    })
    return [
      ...scoreFailures(p, at, options),
      ...(options.requireEqualHeight && p.heightDelta !== 0
        ? [
            at(
              'height',
              `${p.heightDelta > 0 ? '+' : ''}${String(p.heightDelta)}px — current ` +
                `${String(p.currentHeight)}, target ${String(p.targetHeight)}`
            ),
          ]
        : []),
      // An invalid capture fails under EVERY flag setting: it is not a pair at all.
      ...((options.requireAlign || p.alignment === 'invalid-capture') && p.alignment !== 'ok'
        ? [at('align', p.alignment)]
        : []),
    ]
  })
