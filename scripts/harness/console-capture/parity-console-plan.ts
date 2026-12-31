/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of `bun run parity:console`: its arguments, the datasets a run
 * boots the host on, the commands of each side, the pairs that failed to
 * capture, the gate verdict per pair, and the run README skeleton. Nothing here
 * boots, spawns or opens a browser.
 *
 * The boards themselves are NOT in this repository: the map is, and a run is
 * given the folder that holds them (`--boards`). {@link boardFolderProblems}
 * holds the two to each other before anything boots.
 *
 * One run folder is one acceptance record, whatever datasets its pairs need:
 * the live side runs once per dataset (`seeded`, `seed-only`, `empty`), each on
 * its own boot of the host, into the SAME capture folders (slugs never collide),
 * and the board side, the floor and G1/G2/G4 run once over all of them. G3 is
 * read per dataset and merged into one `structure.json`.
 *
 * @see scripts/harness/console-capture/parity-console.ts — the runner
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { listDirSync } from '../../lib/drift/walk'
import { G4_CLOSING_BAR } from './gates'
import { parsePairMap } from './template-mode'

export const HARNESS = 'scripts/harness/console-capture'
export const CONSOLE_PARITY = 'docs/user-stories/as-business-admin/admin/console/parity'
export const CONSOLE_SELECTORS = `${HARNESS}/console-selectors.json`

/** The board "now" the parity host's seed is written around (its README). */
export const DEFAULT_PARITY_CLOCK = '2026-10-15T10:00:00Z'

/** The closing rule's pixel bar (G4), as a fraction — the floor gate's cap too (`gates.ts`). */
export const G4_BAR = G4_CLOSING_BAR / 100

export interface ParityArgs {
  /** The run folder's name, `YYYY-MM-DD` (a suffix letter for a second run of a day). */
  readonly date: string
  /** The folder holding the console boards and their `canvas.json`; empty under `--serve`. */
  readonly boards: string
  readonly clock: string
  readonly only: readonly string[]
  /** Where the floor captures, the board copy and the env file go. */
  readonly scratch: string | undefined
  readonly map: string
  /** Boot, set up, print the address and the env file, and wait for ^C. */
  readonly serve: boolean
  readonly keepData: boolean
  /** Boot on the seed alone: the host's `setup` blocks are not run (the README says so). */
  readonly skipSetup: boolean
  /** `--empty`: boot unseeded with the bootstrap admin only (R3's empty table). */
  readonly empty: boolean
  /** `--ai mock`: boot the E2E AI mock and point the host at it (the assistant row). */
  readonly aiMock: boolean
  /** `--datasets a,b`: only these datasets' pairs. Absent = every dataset the selection needs. */
  readonly datasets: readonly string[] | undefined
}

/** The datasets the host can boot on, in the order a run takes them. */
export const DATASETS = ['seeded', 'seed-only', 'empty'] as const

export const PARITY_HELP = `parity:console — measure the console design boards against the parity host

  bun run parity:console -- --date <YYYY-MM-DD> --boards <dir> [options]

  --date <YYYY-MM-DD[x]>  REQUIRED (unless --serve). Writes ${CONSOLE_PARITY}/<date>/
                          {scores.json, structure.json, README.md}: one record for
                          every pair measured, whatever dataset each needs. Local
                          working material: the folder is gitignored
  --boards <dir>          REQUIRED (unless --serve). The folder holding the boards the
                          map names (*.dc.html) and their canvas.json. The boards are
                          not part of this repository
  --clock <iso>           seed, server and browser "now" (default ${DEFAULT_PARITY_CLOCK})
  --only <slug>           repeatable: measure only these pairs of the map
  --scratch <dir>         floor captures, flat board copy, env file (default: a temp dir)
  --map <path>            pair map (default ${CONSOLE_PARITY}/board-map.json)
  --serve                 boot and set up the host, print its address, wait for ^C
  --keep-data             keep the host's temp copy and data dir
  --ai mock               boot the E2E AI mock (the Overview assistant, ⌘K "Ask")
  --datasets <list>       seeded, seed-only, empty: measure only these datasets'
                          pairs. Default: every dataset the selected pairs name,
                          the host booted once per dataset
  --empty                 = --datasets empty (R3: unseeded, bootstrap admin only)
  --skip-setup            = --datasets seed-only (S5: the seed, no setup blocks)

  A pair that does not capture is recorded as failed, with its reason, and the
  run goes on; the summary counts it.
`

const BOARDS_ELSEWHERE =
  'the console boards are not part of this repository, so name the folder that holds ' +
  'their *.dc.html files and canvas.json'

const flag = (argv: readonly string[], name: string): string | undefined => {
  const eq = argv.find((a) => a.startsWith(`${name}=`))
  if (eq !== undefined) return eq.slice(name.length + 1)
  const i = argv.indexOf(name)
  const value = i >= 0 ? argv[i + 1] : undefined
  if (i >= 0 && (value === undefined || value.startsWith('--')))
    throw new Error(`${name} needs a value`)
  return value
}

const KNOWN = new Set([
  '--date',
  '--boards',
  '--clock',
  '--only',
  '--scratch',
  '--map',
  '--serve',
  '--keep-data',
  '--skip-setup',
  '--empty',
  '--ai',
  '--datasets',
])

const aiValue = (raw: string | undefined): boolean => {
  if (raw === undefined) return false
  if (raw !== 'mock') throw new Error(`--ai takes \`mock\`, got ${raw}`)
  return true
}

/**
 * The dataset `--serve` boots on: `seeded` (the seed, then the setup blocks and
 * the runtime state), `seed-only` under `--skip-setup`, `empty` under `--empty`.
 */
export const datasetOf = (args: Pick<ParityArgs, 'skipSetup' | 'empty'>): string =>
  args.empty ? 'empty' : args.skipSetup ? 'seed-only' : 'seeded'

/** The datasets a `--datasets` value names, refusing one the host cannot boot. */
const parseDatasets = (raw: string | undefined): readonly string[] | undefined => {
  if (raw === undefined) return undefined
  const names = raw.split(',').map((d) => d.trim())
  const unknown = names.filter((d) => !(DATASETS as readonly string[]).includes(d))
  if (unknown.length > 0 || names.length === 0)
    throw new Error(`--datasets takes ${DATASETS.join(', ')}; got ${raw}`)
  return names
}

/** One boot of the host: a dataset and the pairs measured on it. */
export interface DatasetGroup {
  readonly dataset: string
  readonly slugs: readonly string[]
}

/**
 * The boots a run needs: the measurable pairs of the map (`live-only` ones are
 * never captured), narrowed by `--only` and `--datasets`, grouped by the
 * dataset each pair names, in {@link DATASETS} order. An `--only` slug the map
 * does not measure is refused, never dropped: a filter that cannot match must
 * fail rather than widen or vanish.
 */
export const datasetGroupsOf = (
  map: unknown,
  args: Pick<ParityArgs, 'only' | 'datasets'>
): readonly DatasetGroup[] => {
  const { pairs } = parsePairMap(map)
  const unmatched = args.only.filter((slug) => !pairs.some((p) => p.slug === slug))
  if (unmatched.length > 0)
    throw new Error(`--only names no measurable pair of the map: ${unmatched.join(', ')}`)
  const chosen = pairs.filter(
    (p) =>
      (args.only.length === 0 || args.only.includes(p.slug)) &&
      (args.datasets === undefined || args.datasets.includes(p.dataset))
  )
  const order = [...DATASETS, ...new Set(chosen.map((p) => p.dataset))]
  const groups = [...new Set(order)].flatMap((dataset) => {
    const slugs = chosen.filter((p) => p.dataset === dataset).map((p) => p.slug)
    return slugs.length === 0 ? [] : [{ dataset, slugs }]
  })
  if (groups.length === 0) throw new Error('no measurable pair is selected')
  return groups
}

export const parseParityArgs = (argv: readonly string[]): ParityArgs => {
  const unknown = argv.filter((a) => a.startsWith('--') && !KNOWN.has(a.split('=')[0] ?? a))
  if (unknown.length > 0) throw new Error(`unknown flag(s): ${unknown.join(', ')}`)
  const serve = argv.includes('--serve')
  const date = flag(argv, '--date')
  if (!serve && (date === undefined || !/^\d{4}-\d{2}-\d{2}[a-z]?$/.test(date)))
    throw new Error('--date <YYYY-MM-DD> is required, e.g. --date 2026-10-16 (or 2026-10-16b)')
  const boards = flag(argv, '--boards')
  if (!serve && (boards === undefined || boards === ''))
    throw new Error(`--boards <dir> is required: ${BOARDS_ELSEWHERE}`)
  const clock = flag(argv, '--clock') ?? DEFAULT_PARITY_CLOCK
  if (Number.isNaN(Date.parse(clock)) || !/(Z|[+-]\d{2}:\d{2})$/.test(clock))
    throw new Error(`--clock must be an ISO instant with an offset or Z, got ${clock}`)
  const only = argv.flatMap((a, i) =>
    a === '--only' ? [argv[i + 1] ?? ''] : a.startsWith('--only=') ? [a.slice(7)] : []
  )
  if (only.some((o) => o === '' || o.startsWith('--'))) throw new Error('--only needs a slug')
  return {
    date: date ?? '',
    boards: boards ?? '',
    clock,
    only,
    scratch: flag(argv, '--scratch'),
    map: flag(argv, '--map') ?? `${CONSOLE_PARITY}/board-map.json`,
    serve,
    keepData: argv.includes('--keep-data'),
    skipSetup: argv.includes('--skip-setup') || argv.includes('--empty'),
    empty: argv.includes('--empty'),
    aiMock: aiValue(flag(argv, '--ai')),
    datasets:
      parseDatasets(flag(argv, '--datasets')) ??
      (argv.includes('--empty')
        ? ['empty']
        : argv.includes('--skip-setup')
          ? ['seed-only']
          : undefined),
  }
}

// ---------------------------------------------------------------------------
// The boards folder
// ---------------------------------------------------------------------------

/** What a `--boards` folder holds: its board files, and the frame each one is drawn in. */
export interface BoardFolder {
  readonly files: readonly string[]
  /** `canvas.json`'s `boards`: file name to frame size, CSS px. */
  readonly frames: Readonly<Record<string, { readonly w: number; readonly h: number }>>
}

/** Read a `--boards` folder. Throws, saying what is missing, rather than return an empty one. */
export const readBoardFolder = (dir: string): BoardFolder => {
  if (!existsSync(dir)) throw new Error(`--boards ${dir} does not exist: ${BOARDS_ELSEWHERE}`)
  const files = listDirSync({ root: dir })
    .map((path) => basename(path))
    .filter((name) => name.endsWith('.dc.html'))
  if (files.length === 0) throw new Error(`--boards ${dir} holds no *.dc.html: ${BOARDS_ELSEWHERE}`)
  const layout = join(dir, 'canvas.json')
  if (!existsSync(layout))
    throw new Error(`--boards ${dir} holds no canvas.json: ${BOARDS_ELSEWHERE}`)
  const { boards } = JSON.parse(readFileSync(layout, 'utf8')) as {
    readonly boards?: BoardFolder['frames']
  }
  if (boards === undefined) throw new Error(`${layout} declares no \`boards\``)
  return { files, frames: boards }
}

/** The annotation strip a console board draws above its screen, CSS px. */
const BOARD_STRIP = 24

/**
 * Where the map and the boards folder disagree, one line each; empty when a run
 * may start. A selected pair's board must be there, drawn at the pair's viewport
 * (its frame less the annotation strip; a cropped pair measures a region, so its
 * size is not the board's), and every board in the folder must have an entry in
 * the map: a board nobody named would be missing from the record in silence.
 */
export const boardFolderProblems = (
  map: { readonly pairs?: Readonly<Record<string, { readonly board?: string }>> },
  folder: BoardFolder,
  slugs: readonly string[]
): readonly string[] => {
  const named = new Set(Object.values(map.pairs ?? {}).map((pair) => pair.board))
  const selected = parsePairMap(map).pairs.filter((pair) => slugs.includes(pair.slug))
  return [
    ...selected.flatMap((pair) => {
      if (!folder.files.includes(pair.board))
        return [`pair \`${pair.slug}\`: no ${pair.board} in the boards folder`]
      if (pair.crop !== undefined) return []
      const frame = folder.frames[pair.board]
      if (frame === undefined) return [`${pair.board} has no frame in canvas.json`]
      const drawn = `${String(frame.w)}x${String(frame.h - BOARD_STRIP)}`
      const mapped = `${String(pair.viewport.width)}x${String(pair.viewport.height)}`
      return drawn === mapped
        ? []
        : [`pair \`${pair.slug}\`: viewport ${mapped}, but ${pair.board} draws ${drawn}`]
    }),
    ...folder.files
      .filter((name) => !named.has(name))
      .map((name) => `${name} is named by no pair of the map`),
  ]
}

/** Where a run's scratch outputs go, by dataset. */
export const scratchPaths = (scratch: string, dataset: string) => ({
  envFile: join(scratch, `parity-${dataset}.env`),
  structure: join(scratch, `structure-${dataset}.json`),
  failures: (step: string) => join(scratch, `failures-${step}-${dataset}.json`),
})

export interface PlannedCommand {
  /** The step's name, as the README's "How it was run" calls it. */
  readonly step: string
  readonly argv: readonly string[]
  /** Whether a non-zero exit is a verdict (a gate) rather than a capture's. */
  readonly gate: boolean
  /** A capture's `--failures-out`: a pair it could not take is read here, and the run goes on. */
  readonly failuresOut?: string
}

const script = (name: string): readonly string[] => ['bun', 'run', `${HARNESS}/${name}`]
const onlyFlags = (slugs: readonly string[]): readonly string[] =>
  slugs.flatMap((slug) => ['--only', slug])

/** The live side of one dataset, on its own boot of the host: two floor captures, the live capture, G3. */
export const planLiveCommands = (input: {
  readonly args: ParityArgs
  readonly baseUrl: string
  readonly scratch: string
  readonly runDir: string
  readonly group: DatasetGroup
}): readonly PlannedCommand[] => {
  const { args, baseUrl, scratch, runDir, group } = input
  const paths = scratchPaths(scratch, group.dataset)
  const live = [
    ...['--base', baseUrl, '--map', args.map, '--env', paths.envFile, '--clock', args.clock],
    ...['--dpr', '2', '--scheme', 'both', '--force', '--dataset', group.dataset],
    ...onlyFlags(group.slugs),
  ]
  const capture = (step: string, out: string): PlannedCommand => ({
    step,
    argv: [...script('capture-console.ts'), ...live, '--out', out],
    gate: false,
    failuresOut: paths.failures(step),
  })
  const withFailures = (c: PlannedCommand): PlannedCommand => ({
    ...c,
    argv: [...c.argv, '--failures-out', c.failuresOut ?? ''],
  })
  return [
    withFailures(capture('floor-a', join(scratch, 'floor-a'))),
    withFailures(capture('floor-b', join(scratch, 'floor-b'))),
    withFailures(capture('live', join(runDir, 'current-state'))),
    {
      step: 'G3',
      argv: [
        ...script('structure-report.ts'),
        ...['--base', baseUrl, '--boards', join(scratch, 'boards'), '--map', args.map],
        ...['--env', paths.envFile, '--clock', args.clock, '--require-board-fonts'],
        ...['--selectors', CONSOLE_SELECTORS, '--out', paths.structure],
        ...['--diff', '--drawn-only', '--dataset', group.dataset, ...onlyFlags(group.slugs)],
      ],
      gate: true,
    },
  ]
}

/** The board side, once per run: the board export, the target capture, then the floor and G1/G2/G4 over every dataset. */
export const planBoardCommands = (input: {
  readonly args: ParityArgs
  readonly scratch: string
  readonly runDir: string
  /** Every slug the live sides measured; empty = the whole map. */
  readonly slugs: readonly string[]
}): { readonly before: readonly PlannedCommand[]; readonly after: readonly PlannedCommand[] } => {
  const { args, scratch, runDir } = input
  const only = onlyFlags(args.only.length === 0 ? [] : input.slugs)
  const boards = join(scratch, 'boards')
  const failuresOut = join(scratch, 'failures-target.json')
  return {
    before: [
      {
        step: 'boards',
        argv: [
          ...script('export-board-fonts.ts'),
          ...['--out', boards, '--boards-from', args.boards, '--console-frames'],
        ],
        gate: false,
      },
    ],
    after: [
      {
        step: 'target',
        argv: [
          ...script('capture-console.ts'),
          ...['--boards', boards, '--map', args.map, '--require-board-fonts'],
          ...['--clock', args.clock, '--dpr', '2', '--scheme', 'both', '--force', ...only],
          ...['--out', join(runDir, 'target-state'), '--failures-out', failuresOut],
        ],
        gate: false,
        failuresOut,
      },
      {
        step: 'floor',
        argv: [
          ...script('compare-captures.ts'),
          ...['--current', join(scratch, 'floor-a'), '--target', join(scratch, 'floor-b')],
          ...['--diff', join(scratch, 'floor-diff'), '--scores', join(scratch, 'floor.json')],
          ...only,
        ],
        gate: true,
      },
      {
        step: 'G1 G2 G4',
        argv: [
          ...script('compare-captures.ts'),
          ...['--current', join(runDir, 'current-state'), '--target', join(runDir, 'target-state')],
          ...['--diff', join(runDir, 'diff'), '--scores', join(runDir, 'scores.json')],
          ...['--floor-from', join(scratch, 'floor.json'), '--require-equal-height'],
          ...['--require-align', '--exemptions', join(scratch, 'exemptions.json'), ...only],
        ],
        gate: true,
      },
    ],
  }
}

// ---------------------------------------------------------------------------
// Failed captures
// ---------------------------------------------------------------------------

/** A pair a capture step could not take: the run records it and goes on. */
export interface FailedCapture {
  readonly slug: string
  readonly scheme: string
  readonly step: string
  readonly dataset: string
  readonly reason: string
}

/**
 * Read a capture's `--failures-out` list (`slug (scheme): reason`, the line the
 * capture prints). A line that does not parse is kept whole as the reason, so a
 * failure is never lost to its own formatting.
 */
export const parseFailures = (
  lines: readonly string[],
  step: string,
  dataset: string
): readonly FailedCapture[] =>
  lines.map((line) => {
    const match = /^(\S+) \((light|dark)\): ([\s\S]*)$/.exec(line)
    return match === null
      ? { slug: line, scheme: '?', step, dataset, reason: line }
      : {
          slug: match[1] ?? '',
          scheme: match[2] ?? '',
          step,
          dataset,
          reason: (match[3] ?? '').split('\n')[0] ?? '',
        }
  })

// ---------------------------------------------------------------------------
// One structure.json for every dataset
// ---------------------------------------------------------------------------

interface StructureDocument {
  readonly sides?: readonly unknown[]
  readonly diff?: readonly unknown[]
  readonly [key: string]: unknown
}

/** Each row of a report, naming the dataset it was read on. */
const tagRows = (dataset: string, rows: readonly unknown[] | undefined): readonly unknown[] =>
  (rows ?? []).map((row) => (typeof row === 'object' && row !== null ? { ...row, dataset } : row))

/**
 * Merge the per-dataset G3 reports into one: the first report's settings, the
 * datasets in the order they ran, every side reading and every diff row, each
 * row naming its dataset.
 */
export const mergeStructures = (
  parts: readonly { readonly dataset: string; readonly report: StructureDocument }[]
): StructureDocument | undefined => {
  const [first] = parts
  if (first === undefined) return undefined
  return {
    ...first.report,
    datasets: parts.map((p) => p.dataset),
    sides: parts.flatMap((p) => tagRows(p.dataset, p.report.sides)),
    diff: parts.flatMap((p) => tagRows(p.dataset, p.report.diff)),
  }
}

/** The env file the capture signs in with: one seeded account per role. */
export const renderEnvFile = (accounts: {
  readonly admin?: string | undefined
  readonly member?: string | undefined
  readonly viewer?: string | undefined
  readonly password: string
}): string =>
  (['admin', 'member', 'viewer'] as const)
    .flatMap((role) => {
      const email = accounts[role]
      const key = `SEED_${role.toUpperCase()}`
      return email === undefined
        ? []
        : [`${key}_EMAIL=${email}`, `${key}_PASSWORD=${accounts.password}`]
    })
    .join('\n') + '\n'

// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------

interface ScorePage {
  readonly slug: string
  readonly scheme: string
  readonly alignment: string
  readonly heightDelta: number | null
  readonly score: number | null
}

interface StructurePage {
  readonly slug: string
  readonly structural: number
  readonly textDiffs?: readonly unknown[]
  readonly textRuns?: number
}

/** One measured pair, against the closing rule. */
export interface PairVerdict {
  readonly slug: string
  readonly scheme: string
  readonly dataset?: string
  /** The first capture step that could not take this pair, and why. */
  readonly failed?: FailedCapture
  readonly g1: boolean
  readonly g2: number | null
  readonly g3: number | null
  readonly g4: number | null
  readonly closed: boolean
}

/**
 * The closing rule: G1 aligns, G2 Δh is 0, G3 drawn-only is 0, G4 is at or
 * above 98.0 %. A pair missing any reading is not closed.
 */
export const verdictsOf = (
  scores: { readonly pages: readonly ScorePage[] },
  structure: { readonly diff?: readonly StructurePage[] } | undefined,
  context: {
    readonly failures?: readonly FailedCapture[]
    readonly datasetOf?: Readonly<Record<string, string>>
  } = {}
): readonly PairVerdict[] =>
  scores.pages.map((page) => {
    const g3 = structure?.diff?.find((d) => d.slug === page.slug)?.structural ?? null
    const g1 = page.alignment === 'ok'
    const failed = context.failures?.find(
      (f) => f.slug === page.slug && (f.scheme === page.scheme || f.scheme === '?')
    )
    const dataset = context.datasetOf?.[page.slug]
    return {
      slug: page.slug,
      scheme: page.scheme,
      ...(dataset === undefined ? {} : { dataset }),
      ...(failed === undefined ? {} : { failed }),
      g1,
      g2: page.heightDelta,
      g3,
      g4: page.score,
      closed: g1 && page.heightDelta === 0 && g3 === 0 && (page.score ?? 0) >= G4_BAR,
    }
  })

const pct = (score: number | null): string =>
  score === null ? '—' : `${(score * 100).toFixed(2)} %`

/** One printable line per pair, the shape every run pastes. */
export const gateLine = (v: PairVerdict): string =>
  `${v.slug} (${v.scheme}) G1 ${v.g1 ? 'ok' : 'FAIL'} · G2 Δh ${v.g2 === null ? '—' : String(v.g2)}` +
  ` · G3 ${v.g3 === null ? '—' : String(v.g3)} · G4 ${pct(v.g4)} — ${v.closed ? 'closed' : 'open'}` +
  (v.failed === undefined ? '' : ` · FAILED in ${v.failed.step}: ${v.failed.reason}`)

/** What a run did on one dataset: the setup blocks it ran before capturing. */
export interface DatasetRun {
  readonly dataset: string
  readonly slugs: readonly string[]
  /** The setup blocks run before the captures; empty = none. */
  readonly setups: readonly string[]
}

const DATASET_MEANING: Readonly<Record<string, string>> = {
  seeded: 'the seed, then',
  'seed-only': 'the seed alone, no setup block (the state these boards draw)',
  empty: 'UNSEEDED, the bootstrap admin only (the state these boards draw)',
}

const datasetLine = (run: DatasetRun): string =>
  `- \`${run.dataset}\` (${String(run.slugs.length)} pair(s)): ` +
  (run.setups.length === 0
    ? `${DATASET_MEANING[run.dataset] ?? 'its own boot'}.`
    : `${DATASET_MEANING[run.dataset] ?? 'its own boot, then'} its setup block(s) ` +
      `${run.setups.map((s) => `\`${s}\``).join(', ')} before any capture.`)

/**
 * The run README skeleton: verdict counts, how it was run (one line per
 * dataset), the gate table, the pairs that failed to capture and the
 * unmeasured boards. Attribution of each pair's largest regions is the
 * reviewer's, under the heading left for it.
 */
export const renderRunReadme = (input: {
  readonly date: string
  readonly clock: string
  readonly verdicts: readonly PairVerdict[]
  readonly traffic: Readonly<Record<string, string>>
  readonly liveOnly: readonly { readonly slug: string; readonly reason: string }[]
  readonly only: readonly string[]
  readonly runs: readonly DatasetRun[]
  readonly failures: readonly FailedCapture[]
}): string => {
  const { verdicts, failures } = input
  const count = (ok: (v: PairVerdict) => boolean): string =>
    `${String(verdicts.filter(ok).length)}/${String(verdicts.length)}`
  const scored = verdicts.flatMap((v) => (v.g4 === null ? [] : [v.g4]))
  const mean = scored.length === 0 ? null : scored.reduce((a, b) => a + b, 0) / scored.length
  const failedPairs = [...new Set(failures.map((f) => `${f.slug} (${f.scheme})`))]
  const rows = verdicts.map(
    (v) =>
      `| \`${v.slug}\` | ${v.scheme} | ${v.dataset ?? '—'} | ${v.g1 ? 'ok' : 'FAIL'} | ${v.g2 === null ? '—' : String(v.g2)} | ` +
      `${v.g3 === null ? '—' : String(v.g3)} | ${pct(v.g4)} | ` +
      `${v.closed ? 'closed — ≥ 98 %' : v.failed === undefined ? 'open' : 'failed to capture'} |`
  )
  return [
    `# console parity run — ${input.date}`,
    '',
    `**Verdict: ${count((v) => v.closed)} pairs closed.** G1 ${count((v) => v.g1)}, G2 ${count((v) => v.g2 === 0)}, ` +
      `G3 ${count((v) => v.g3 === 0)}, G4 ≥ 98.0 % ${count((v) => (v.g4 ?? 0) >= G4_BAR)}. ` +
      `Corpus mean ${pct(mean)}. Failed to capture: ${String(failedPairs.length)}.` +
      (input.only.length === 0 ? '' : ` Measured: ${input.only.join(', ')} (\`--only\`).`),
    '',
    '**The closing rule, per pair** (template-apps README): closed — ≥ 98 % when G1 aligns, ' +
      'G2 Δh is 0, G3 drawn-only is 0 and G4 is at or above 98.0 %, with its three largest block-level ' +
      'regions attributed; closed — accepted when it misses one of those numbers but every remaining ' +
      'region is attributed board, engine or accepted and the live page is clean.',
    '',
    '## How it was run',
    '',
    `- \`bun run parity:console -- --date ${input.date} --boards <dir>\`: the parity host (\`scripts/harness/console-capture/behaviour/parity/\`) ` +
      `booted from a temp copy once per dataset, seeded \`--today ${input.clock.slice(0, 10)}\`, server and browser clock \`${input.clock}\`, ` +
      '`RATE_LIMIT_WINDOW_SECONDS=1`. Each pair is measured on the dataset the map names for it:',
    ...input.runs.map((run) => `  ${datasetLine(run)}`),
    `- Requests / 429s: ${Object.entries(input.traffic)
      .map(([step, line]) => `${step} ${line}`)
      .join(', ')}.`,
    "- Boards: the console canvas, exported flat with `--console-frames` (each board's `.screen` is its frame, " +
      'the 24 px annotation strip excluded); `--require-board-fonts` passed.',
    '- Both sides: `--dpr 2 --scheme both`, `../board-map.json`. G4 floor: two captures of one live render per pair.',
    '- G1/G2/G4: `compare-captures.ts --floor-from floor.json --require-equal-height --require-align --exemptions exemptions.json` (`{}`).',
    '- G3: `structure-report.ts --selectors console-selectors.json --diff --drawn-only`, per dataset, merged.',
    '',
    '## Masks and exemptions',
    '',
    'None. `exemptions.json` is `{}`.',
    '',
    '## Gates per pair',
    '',
    '| Pair | Scheme | Dataset | G1 | G2 Δh | G3 | G4 | Closed as |',
    '| ---- | ------ | ------- | -- | ----- | -- | -- | --------- |',
    ...rows,
    '',
    '## Pairs that failed to capture',
    '',
    ...(failures.length === 0
      ? ['None.']
      : failures.map(
          (f) => `- \`${f.slug}\` (${f.scheme}, ${f.dataset}) — ${f.step}: ${f.reason}`
        )),
    '',
    '## Attribution, three largest block-level regions per pair',
    '',
    '_To be read off the board | live | overlay sheets and attributed board, engine or accepted._',
    '',
    '## Boards not measured (`live-only` in the map)',
    '',
    ...input.liveOnly.map((p) => `- \`${p.slug}\` — ${p.reason}`),
    '',
  ].join('\n')
}
