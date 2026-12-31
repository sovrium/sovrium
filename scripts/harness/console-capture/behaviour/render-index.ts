/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `manifest.json` → `index.md`: the run folder's contact sheet.
 *
 * ## Two link rules, both load-bearing
 *
 * - **PNGs are linked with IMAGE syntax only.** `Docs Link Drift` walks every
 *   `*.md` on disk, `reviews/` included, and skips nothing but `![…](…)`. The
 *   PNGs are heavy and may be deleted while the index is kept, and a plain
 *   `[…](captures/…)` link would then fail the gate.
 * - **A site path is written as code, never as a link.** `/_admin/users` is a
 *   route on a booted server, not a file; a markdown link to it is a dead link
 *   by the gate's reading, and rightly so.
 *
 * ## No wall clock
 *
 * The output is a function of the manifest alone (and of `--diff-against`),
 * so a re-index of an unchanged run is byte-identical and the quality run
 * dirties nothing. The run's instant is the manifest's `clock`.
 *
 * Pure. The caller formats the result through the repository formatter before writing.
 */

import { escapeMarkdownTableCell } from '@/domain/kernel/markdown/markdown-escaping'
import { sortShots, totalsByHost } from './shot-record'
import type { BehaviourManifest, ShotRecord, Totals } from './shot-record'

/** What `--diff-against` needs of a previous manifest: its run id, and a sha256 per shot id. */
export interface DiffBase {
  readonly header: { readonly runId: string }
  readonly shots: readonly { readonly id: string; readonly sha256: readonly string[] }[]
}

export interface RenderOptions {
  /** `--diff-against`: a previous manifest; adds a column comparing sha256 by id. */
  readonly diffAgainst?: DiffBase
  /** Prefixed to every PNG path: `../` for an index written one folder down. */
  readonly prefix?: string
}

/** Table-cell safe: the canonical escaper (pipe AND backslash), no newline. */
const cell = (text: string): string => escapeMarkdownTableCell(text.replace(/\s*\n\s*/g, ' '))

const code = (text: string): string => `\`${text.replaceAll('`', "'")}\``

const images = (shot: ShotRecord, prefix = ''): string =>
  shot.files.length === 0
    ? '—'
    : shot.files
        .map(
          (file, i) =>
            `![${shot.id}${shot.files.length > 1 ? ` p${String(i + 1)}` : ''}](${prefix}${file})`
        )
        .join(' ')

/** Row key inside a host/dataset/surface section: scenario[/item]/state. */
const rowKeyOf = (shot: ShotRecord): string =>
  [shot.scenario, ...(shot.item === undefined ? [] : [shot.item]), shot.state].join('/')

const cellKeyOf = (shot: Pick<ShotRecord, 'viewport' | 'scheme'>): string =>
  `${shot.viewport.name}-${shot.scheme}`

const groupBy = <T>(items: readonly T[], key: (item: T) => string): ReadonlyMap<string, T[]> => {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return groups
}

const diffCell = (
  row: readonly ShotRecord[],
  previous: ReadonlyMap<string, DiffBase['shots'][number]>
): string => {
  const matched = row.filter((s) => previous.has(s.id))
  if (matched.length === 0) return 'new'
  const changed = matched.filter((s) => previous.get(s.id)?.sha256[0] !== s.sha256[0])
  return changed.length === 0
    ? matched.length === row.length
      ? 'same'
      : `same (${String(row.length - matched.length)} new)`
    : `changed ${String(changed.length)}/${String(row.length)}`
}

const headerLines = (m: BehaviourManifest): readonly string[] => {
  const { header: h, totals: t } = m
  return [
    `# Behaviour capture — ${code(h.folder)} — ${h.runId}`,
    '',
    `> Engine ${code(h.engine.sha)}${h.engine.dirty ? ' (dirty)' : ''} · version ${code(h.version)} · clock ${code(h.clock)} · seed day ${code(h.seedDay)}`,
    `> Matrix: ${h.matrix.viewports.join(', ')} × ${h.matrix.schemes.join(', ')}${h.narrowed ? ' (NARROWED by the command line)' : ''}`,
    `> Command: ${code(['bun run capture:behaviour', ...h.args].join(' '))}`,
    `> Totals: ${String(t.shots)} shots · ${String(t.captured)} captured · ${String(t.invalid)} invalid · ${String(t.degraded)} not captured · ${String(t.skipped)} skipped · ${String(t.notApplicable)} not applicable · ${String(t.noLoadingMarker)} loading shots with no marker · ${String(t.rateLimited)} 429s · ${String(t.serverErrors)} 5xx · ${String(t.pageErrors)} page errors · ${String(t.consoleErrors)} console errors · ${String(t.clipped)} clipped`,
    '> Local working material, gitignored whole: this index, the manifest (`manifest.json`, plus `manifest/` and `index/` when the folder holds several hosts), and the PNGs and `*.shot.json` under `captures/`.',
  ]
}

const hostLines = (m: BehaviourManifest): readonly string[] => [
  '## Hosts',
  '',
  '| Host | Kind | Console | Datasets | Skipped |',
  '| --- | --- | --- | --- | --- |',
  ...m.hosts.map(
    (h) =>
      `| ${code(h.host)} | ${h.hostKind} | ${h.console} | ${h.datasets
        .map((d) =>
          d.applicable
            ? d.dataset
            : `${d.dataset} (n/a${d.reason === undefined ? '' : `: ${cell(d.reason)}`})`
        )
        .join(', ')} | ${h.skipped === undefined ? '—' : cell(h.skipped)} |`
  ),
]

const sectionLines = (m: BehaviourManifest, options: RenderOptions): readonly string[] => {
  const columns = m.header.matrix.viewports.flatMap((v) =>
    m.header.matrix.schemes.map((s) => `${v}-${s}`)
  )
  const previous = new Map((options.diffAgainst?.shots ?? []).map((s) => [s.id, s]))
  const happy = sortShots(m.shots).filter((s) => s.fault === undefined)
  const sections = groupBy(happy, (s) => `${s.host} · ${s.dataset} · ${s.surface}`)
  return [...sections].flatMap(([title, shots]) => {
    const diffHead =
      options.diffAgainst === undefined ? [] : [`vs ${options.diffAgainst.header.runId}`]
    const rows = groupBy(shots, rowKeyOf)
    return [
      '',
      `## ${title}`,
      '',
      `| State | Route | ${[...columns, ...diffHead].join(' | ')} |`,
      `| --- | --- | ${[...columns, ...diffHead].map(() => '---').join(' | ')} |`,
      ...[...rows].map(([key, row]) => {
        const byCell = new Map(row.map((s) => [cellKeyOf(s), s]))
        const cells = columns.map((c) => {
          const shot = byCell.get(c)
          return shot === undefined ? '' : images(shot, options.prefix)
        })
        const diff = options.diffAgainst === undefined ? [] : [diffCell(row, previous)]
        return `| ${code(key)} | ${code(row[0]?.route ?? '')} | ${[...cells, ...diff].join(' | ')} |`
      }),
    ]
  })
}

/** A fault shot whose intercept never fired: the authoring defect (a wrong glob). */
export const isUntriggered = (shot: ShotRecord): boolean =>
  shot.fault !== undefined && shot.invalid?.includes('never triggered') === true

const faultLines = (m: BehaviourManifest, prefix = ''): readonly string[] => {
  const faults = sortShots(m.shots).filter((s) => s.fault !== undefined)
  if (faults.length === 0) return []
  return [
    '',
    '## Fault states',
    ...[...groupBy(faults, (s) => s.host)].flatMap(([host, shots]) => {
      const names = [...new Set(shots.map((s) => s.fault as string))].toSorted()
      const rows = groupBy(
        shots,
        (s) => `${s.route}${s.source === undefined ? '' : ` ← ${s.source.endpoint}`}`
      )
      return [
        '',
        `### ${host}`,
        '',
        `| Page ← source | ${names.join(' | ')} |`,
        `| --- | ${names.map(() => '---').join(' | ')} |`,
        ...[...rows].map(([key, row]) => {
          const cells = names.map((name) => {
            const hits = row.filter((s) => s.fault === name)
            return hits
              .map((s) =>
                s.notApplicable !== undefined
                  ? `n/a (${s.notApplicable})`
                  : isUntriggered(s)
                    ? 'declared, not triggered'
                    : `${images(s, prefix)}${s.invalid === undefined ? '' : ' INVALID'}`
              )
              .join(' ')
          })
          return `| ${code(key)} | ${cells.join(' | ')} |`
        }),
        '',
        `Declared but not triggered: ${String(shots.filter(isUntriggered).length)}.`,
      ]
    }),
  ]
}

const listLines = (title: string, entries: readonly string[]): readonly string[] => [
  '',
  `## ${title}`,
  '',
  ...(entries.length === 0 ? ['None.'] : entries),
]

const tallyRow = (host: string, t: Totals): string =>
  `| ${code(host)} | ${[t.shots, t.invalid, t.degraded, t.rateLimited, t.serverErrors, t.pageErrors, t.consoleErrors, t.clipped, t.darkNotApplied].map(String).join(' | ')} |`

const tallyLines = (m: BehaviourManifest): readonly string[] => [
  '',
  '## Per-host tallies',
  '',
  '| Host | Shots | Invalid | Not captured | 429s | 5xx | Page errors | Console errors | Clipped | Dark not applied |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...[...totalsByHost(m.shots)].map(([host, t]) => tallyRow(host, t)),
]

const summaryLines = (shots: readonly ShotRecord[]): readonly string[] => [
  ...listLines(
    'Invalid shots',
    shots
      .filter((s) => s.invalid !== undefined)
      .map((s) => `- ${code(s.id)} — ${cell(s.invalid ?? '')}`)
  ),
  ...listLines(
    'Not applicable',
    shots
      .filter((s) => s.notApplicable !== undefined)
      .map(
        (s) =>
          `- ${code(s.id)} — ${cell(s.notApplicable ?? '')}${s.source === undefined ? '' : ` (${code(s.source.endpoint)})`}`
      )
  ),
  ...listLines(
    'Skipped',
    shots
      .filter((s) => s.skipped !== undefined)
      .map((s) => `- ${code(s.id)} — skipped: ${cell(s.skipped ?? '')}`)
  ),
  ...listLines(
    'Not captured',
    shots
      .filter((s) => s.degraded !== undefined)
      .map((s) => `- ${code(s.id)} — ${cell(s.degraded ?? '')}`)
  ),
]

const onlyHost = (m: BehaviourManifest, host: string): BehaviourManifest => ({
  ...m,
  shots: m.shots.filter((s) => s.host === host),
})

/** The whole `index.md` in one file, newline-terminated (a single-host folder, or a test). */
export const renderIndex = (manifest: BehaviourManifest, options: RenderOptions = {}): string => {
  const shots = sortShots(manifest.shots)
  return `${[
    ...headerLines(manifest),
    '',
    ...hostLines(manifest),
    ...sectionLines(manifest, options),
    ...faultLines(manifest, options.prefix),
    ...summaryLines(shots),
    ...tallyLines(manifest),
  ].join('\n')}\n`
}

/**
 * The folder's `index.md` when it is split per host (schema 2): the header, the
 * hosts, the per-host tallies and every host's invalid / not-applicable /
 * skipped / not-captured summary, then the HOME host's grids and fault table,
 * and the paths of the other hosts' indexes (written as code — `index/<host>.md`).
 */
export const renderMainIndex = (
  manifest: BehaviourManifest,
  layout: { readonly home: string; readonly hostIndexes: readonly string[] },
  options: RenderOptions = {}
): string => {
  const home = onlyHost(manifest, layout.home)
  return `${[
    ...headerLines(manifest),
    '',
    ...hostLines(manifest),
    ...tallyLines(manifest),
    ...summaryLines(sortShots(manifest.shots)),
    ...sectionLines(home, options),
    ...faultLines(home, options.prefix),
    ...listLines(
      'Per-host indexes',
      layout.hostIndexes.map((file) => `- ${code(file)}`)
    ),
  ].join('\n')}\n`
}

/** `index/<host>.md`: one host's grids and fault table, PNG links one folder up. */
export const renderHostIndex = (
  manifest: BehaviourManifest,
  host: string,
  options: RenderOptions = {}
): string => {
  const mine = onlyHost(manifest, host)
  const prefix = options.prefix ?? '../'
  return `${[
    `# Behaviour capture — ${code(manifest.header.folder)} — ${manifest.header.runId} — ${host}`,
    '',
    "> One host of a split index; the folder's `index.md` holds the header, every host's tallies and summaries.",
    ...sectionLines(mine, { ...options, prefix }),
    ...faultLines(mine, prefix),
    ...summaryLines(sortShots(mine.shots)),
  ].join('\n')}\n`
}
