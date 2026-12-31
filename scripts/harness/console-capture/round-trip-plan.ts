/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of `round-trip.ts`: its flags, the pair map it writes for the
 * live captures, the commands it runs, the verdicts it draws and the run README.
 * Nothing here opens a browser, boots a server or spawns a process.
 *
 * @see scripts/harness/console-capture/round-trip.ts — the runner
 */

import { basename, dirname, join, relative, resolve } from 'node:path'
import { templateStoriesDir } from '../../lib/template-names'
import { TEMPLATES_ROOT } from '../../lib/template-root'
import { DEFAULT_FLOOR_EPSILON, floorBarOf, floorKey, G4_CLOSING_BAR } from './gates'
import { HARNESS, CONSOLE_PARITY } from './parity-console-plan'
import type { IdOrderFinding, Tool } from './round-trip-gates'
import type { PageDiff } from './structure-report'

export const DEFAULT_CONFIGS = [
  `${TEMPLATES_ROOT}/hello-world/app.yaml`,
  'src/admin/app.ts',
] as const

/** `<templates root>/<slug>/…` — a config inside one shipped template. */
const TEMPLATE_CONFIG = new RegExp(`^${TEMPLATES_ROOT}/([^/]+)/`)

/** Any fixed instant: both renders of a round trip take the same one. */
export const DEFAULT_ROUND_TRIP_CLOCK = '2026-10-15T10:00:00Z'

export const DEFAULT_VIEWPORT: readonly [number, number] = [1280, 900]

export const MIGRATE_FIXTURE = `${HARNESS}/round-trip/migrate-fixture`

export type Scheme = 'light' | 'dark' | 'both'

export interface RoundTripArgs {
  readonly mode: 'round-trip' | 'migrate'
  readonly configs: readonly string[]
  /** The run folder's name, `YYYY-MM-DD` (a suffix letter for a second run of a day). */
  readonly date: string
  /** Write the run record beside the config's stories (`--record`); otherwise scratch only. */
  readonly record: boolean
  readonly clock: string
  readonly scheme: Scheme
  readonly viewport: readonly [number, number]
  readonly scratch: string | undefined
  /** `--edited <dir>`: edited tool files to import with `--write`, then render. */
  readonly edited: string | undefined
  /** The device pixel ratio the `--edited` rasters were drawn at. */
  readonly rasterDpr: number
  readonly keepData: boolean
  /** Migrate mode: the source tool's page export (a `<page>.html` or a folder of them). */
  readonly source: string | undefined
  readonly sourceSelectors: string | undefined
}

export const ROUND_TRIP_HELP = `round-trip — a page design round trip, measured

  bun run capture:round-trip -- [options]

  round-trip mode (the default), per --config:
    1. render every static page live (A), and twice more for the per-page floor
    2. export the bundle with --pages, check G5 on every page drawing
    3. per tool (claude-design, figma, penpot), into its own fresh copy: import
       the UNCHANGED tool file, --dry-run (no change) then --write (0 bytes,
       config sha256 unchanged)
    4. per tool, render that tool's copy (B) and compare A with B: G1, G2,
       G4 pixel-identical (a page's own floor where A does not reproduce
       itself), G3
  --config <path>       repeatable; default ${DEFAULT_CONFIGS.join(', ')}.
                        A TypeScript config runs steps 2-3 with --dry-run only
                        (its directory cannot be copied out of the repository)
  --edited <dir>        also import these edited tool files with --write, each
                        into a fresh copy: <dir>/claude-design/ (a canvas folder),
                        <dir>/figma/ (a pages folder), <dir>/penpot/<x>.penpot;
                        validate, render, and compare against
                        <dir>/rasters/<tool>/<page>.<scheme>.png when present (G1,
                        G2, G4 against the per-page floor)
  --raster-dpr <n>      the --edited rasters' device pixel ratio (default 1)

  migrate mode (--mode migrate): structural G3 only, never pixels
  --config <path>       the migrated config (default ${MIGRATE_FIXTURE}/app.yaml)
  --source <path>       the source tool's page export: <page>.html, or a folder
                        of them (default ${MIGRATE_FIXTURE}/source)
  --source-selectors <path>  which source elements are components and their
                        type vocabulary (default ${MIGRATE_FIXTURE}/source-selectors.json)

  both modes:
  --date <YYYY-MM-DD[x]>  the run folder's name (default today, UTC)
  --record              write README.md, scores.json and structure.json into
                        the config's stories (templates and the console only),
                        in a gitignored folder; without it the run stays in
                        --scratch
  --clock <iso>         seed, server and browser "now" (default ${DEFAULT_ROUND_TRIP_CLOCK})
  --scheme light|dark|both   default light
  --viewport <w>x<h>    default ${DEFAULT_VIEWPORT.join('x')}
  --scratch <dir>       where everything unrecorded goes (default: a temp dir)
  --keep-data           keep each booted host's temp copy

  Every boot of a config binds one port: ROUND_TRIP_PORT (e.g. in the worktree's
  gitignored .env.local), else a free one.
`

const flag = (argv: readonly string[], name: string): string | undefined => {
  const eq = argv.find((a) => a.startsWith(`${name}=`))
  if (eq !== undefined) return eq.slice(name.length + 1)
  const i = argv.indexOf(name)
  const value = i >= 0 ? argv[i + 1] : undefined
  if (i >= 0 && (value === undefined || value.startsWith('--')))
    throw new Error(`${name} needs a value`)
  return value
}

const repeated = (argv: readonly string[], name: string): readonly string[] =>
  argv.flatMap((a, i) => {
    if (a.startsWith(`${name}=`)) return [a.slice(name.length + 1)]
    if (a !== name) return []
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`)
    return [value]
  })

const KNOWN = new Set([
  '--mode',
  '--config',
  '--date',
  '--record',
  '--clock',
  '--scheme',
  '--viewport',
  '--scratch',
  '--edited',
  '--raster-dpr',
  '--keep-data',
  '--source',
  '--source-selectors',
])

const VALUE_FLAGS = new Set([...KNOWN].filter((f) => f !== '--record' && f !== '--keep-data'))

/** Parse the flags, refusing an unknown one (exit 2 in the runner). */
export const parseRoundTripArgs = (
  argv: readonly string[],
  today: string = new Date().toISOString().slice(0, 10)
): RoundTripArgs => {
  const unknown = argv.filter((a, i) => {
    if (!a.startsWith('--')) return i === 0 || !VALUE_FLAGS.has(argv[i - 1] ?? '')
    return !KNOWN.has(a.split('=')[0] ?? a)
  })
  if (unknown.length > 0) throw new Error(`unknown argument(s): ${unknown.join(', ')}`)
  const mode = flag(argv, '--mode') ?? 'round-trip'
  if (mode !== 'round-trip' && mode !== 'migrate')
    throw new Error(`--mode takes round-trip or migrate, got ${mode}`)
  const date = flag(argv, '--date') ?? today
  if (!/^\d{4}-\d{2}-\d{2}[a-z]?$/.test(date))
    throw new Error(`--date must be YYYY-MM-DD (or YYYY-MM-DDb), got ${date}`)
  const clock = flag(argv, '--clock') ?? DEFAULT_ROUND_TRIP_CLOCK
  if (Number.isNaN(Date.parse(clock)) || !/(Z|[+-]\d{2}:\d{2})$/.test(clock))
    throw new Error(`--clock must be an ISO instant with an offset or Z, got ${clock}`)
  const scheme = flag(argv, '--scheme') ?? 'light'
  if (scheme !== 'light' && scheme !== 'dark' && scheme !== 'both')
    throw new Error(`--scheme takes light, dark or both, got ${scheme}`)
  const viewportRaw = flag(argv, '--viewport') ?? DEFAULT_VIEWPORT.join('x')
  const viewport = /^(\d+)x(\d+)$/.exec(viewportRaw)
  if (viewport === null) throw new Error(`--viewport must be <width>x<height>, got ${viewportRaw}`)
  const rasterDpr = Number(flag(argv, '--raster-dpr') ?? '1')
  if (!Number.isFinite(rasterDpr) || rasterDpr <= 0)
    throw new Error('--raster-dpr must be a positive number')
  const configs = repeated(argv, '--config')
  const migrate = mode === 'migrate'
  const edited = flag(argv, '--edited')
  if (migrate && edited !== undefined) throw new Error('--edited is a round-trip flag')
  if (!migrate && (argv.includes('--source') || argv.includes('--source-selectors')))
    throw new Error('--source and --source-selectors are migrate flags (--mode migrate)')
  return {
    mode,
    configs:
      configs.length > 0 ? configs : migrate ? [`${MIGRATE_FIXTURE}/app.yaml`] : DEFAULT_CONFIGS,
    date,
    record: argv.includes('--record'),
    clock,
    scheme,
    viewport: [Number(viewport[1]), Number(viewport[2])],
    scratch: flag(argv, '--scratch'),
    edited,
    rasterDpr,
    keepData: argv.includes('--keep-data'),
    source: migrate ? (flag(argv, '--source') ?? `${MIGRATE_FIXTURE}/source`) : undefined,
    sourceSelectors: migrate
      ? (flag(argv, '--source-selectors') ?? `${MIGRATE_FIXTURE}/source-selectors.json`)
      : undefined,
  }
}

/** A short name for a config, used for its scratch folder and its record. */
export const configSlugOf = (repoRoot: string, config: string): string => {
  const rel = relative(repoRoot, resolve(repoRoot, config))
  const template = TEMPLATE_CONFIG.exec(rel)
  if (template?.[1] !== undefined) return template[1]
  if (rel.startsWith('src/admin/')) return 'console'
  return basename(dirname(resolve(repoRoot, config)))
}

/**
 * Where `--record` writes a run: beside the stories of the config's surface —
 * a template's `parity/`, or the console's, gitignored there. Undefined for any other config:
 * a fixture or a scratch config has no stories to record beside.
 */
export const recordDirOf = (
  repoRoot: string,
  config: string,
  mode: RoundTripArgs['mode'],
  date: string
): string | undefined => {
  const rel = relative(repoRoot, resolve(repoRoot, config))
  const folder = `${mode}-${date}`
  const template = TEMPLATE_CONFIG.exec(rel)
  if (template?.[1] !== undefined) return join(templateStoriesDir(template[1]), 'parity', folder)
  if (rel.startsWith('src/admin/')) return join(CONSOLE_PARITY, folder)
  return undefined
}

/** One page the round trip renders, with what its first answer was. */
export interface PlannedPage {
  readonly name: string
  readonly path: string
  /** The status A answered; a non-2xx is held on B as `expectStatus`. */
  readonly status: number
  readonly signIn: 'admin' | 'none'
}

/** A page left out of the live renders, and why. */
export interface SkippedPage {
  readonly name: string
  readonly path: string
  readonly reason: string
}

/** The slug a page's pair is filed under: the page name, which the tree and the node map key by. */
export const pairSlugOf = (page: Pick<PlannedPage, 'name'>): string => page.name

/** Which pages render: static paths that answer 2xx or 4xx-5xx; a dynamic path or a redirect is skipped. */
export const plannedPagesOf = (
  pages: readonly { readonly name: string; readonly path: string; readonly signIn: boolean }[],
  statusOf: (path: string) => number | undefined
): { readonly planned: readonly PlannedPage[]; readonly skipped: readonly SkippedPage[] } => {
  const planned: PlannedPage[] = []
  const skipped: SkippedPage[] = []
  for (const page of pages) {
    if (page.path.includes(':') || page.path.includes('*')) {
      skipped.push({ ...page, reason: 'dynamic path (no record to address)' })
      continue
    }
    const status = statusOf(page.path)
    if (status === undefined) skipped.push({ ...page, reason: 'no answer' })
    else if (status >= 300 && status < 400)
      skipped.push({ ...page, reason: `answers ${String(status)} (a redirect draws nothing)` })
    else planned.push({ ...page, status, signIn: page.signIn ? 'admin' : 'none' })
  }
  return { planned, skipped }
}

/**
 * The template-mode pair map the live captures read: one pair per page, shot
 * as the WHOLE `body` (`crop`), so a page longer than the viewport is compared
 * end to end. `board` and `frame` are required by the map and never read: no
 * board side is ever captured.
 */
export const pairMapOf = (
  pages: readonly PlannedPage[],
  options: { readonly viewport: readonly [number, number]; readonly scheme: Scheme }
): unknown => ({
  note: 'Generated by round-trip.ts: one pair per page, both sides live (A and B), never a board.',
  dpr: 1,
  pairs: Object.fromEntries(
    pages.map((page) => [
      pairSlugOf(page),
      {
        board: `${page.name}.page.html`,
        frame: 0,
        route: page.path,
        viewport: [...options.viewport],
        scheme: options.scheme,
        signIn: page.signIn,
        crop: 'body',
        ...(page.status >= 200 && page.status < 300 ? {} : { expectStatus: page.status }),
      },
    ])
  ),
})

export interface PlannedCommand {
  readonly step: string
  readonly argv: readonly string[]
  /** A gate's non-zero exit is a verdict; a capture's is a failure of the run. */
  readonly gate: boolean
}

const script = (name: string): readonly string[] => ['bun', 'run', `${HARNESS}/${name}`]

/** One live capture of every page of the map. */
export const captureCommand = (input: {
  readonly step: string
  readonly base: string
  readonly map: string
  readonly env: string
  readonly clock: string
  readonly scheme: Scheme
  readonly out: string
}): PlannedCommand => ({
  step: input.step,
  argv: [
    ...script('capture-console.ts'),
    ...['--base', input.base, '--map', input.map, '--env', input.env],
    ...['--clock', input.clock, '--dpr', '1', '--scheme', input.scheme, '--force'],
    ...['--out', input.out],
  ],
  gate: false,
})

/**
 * G1 + G2, and the scores G4 is drawn from. `bar: 'identical'` (the null round
 * trip, and the floor itself) passes no pixel bar: `round-trip.ts` holds each
 * page to {@link barOf}, which the comparer's flags cannot say. A `floor` file
 * (an edited import against its tool's raster) is the comparer's own G4.
 */
export const compareCommand = (input: {
  readonly step: string
  readonly current: string
  readonly target: string
  readonly diff: string
  readonly scores: string
  readonly bar: 'identical' | { readonly floor: string }
}): PlannedCommand => ({
  step: input.step,
  argv: [
    ...script('compare-captures.ts'),
    ...['--current', input.current, '--target', input.target, '--diff', input.diff],
    ...['--scores', input.scores, '--require-align', '--require-equal-height'],
    ...(input.bar === 'identical'
      ? []
      : ['--floor-from', input.bar.floor, '--floor-epsilon', String(DEFAULT_FLOOR_EPSILON)]),
  ],
  gate: true,
})

// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------

/** One tool's null import, as the run measured it. */
export interface ToolImport {
  readonly tool: Tool
  readonly file: string | undefined
  /** `<page>.<field> (<n>)` for every change the --dry-run reported. */
  readonly dryRunChanges: readonly string[]
  /** `written.bytes` of the --write report; null when the write leg did not run. */
  readonly writtenBytes: number | null
  /** Files whose sha256 moved over the --write leg. */
  readonly changedFiles: readonly string[]
  /** B, rendered from this tool's copy after its import, against A. Empty when not rendered. */
  readonly pages: readonly PageVerdict[]
  /** Why a leg did not run, or failed. */
  readonly error?: string
}

/** A tool's null import passes when nothing changed, nothing was written, no byte moved. */
export const toolImportPasses = (row: ToolImport): boolean =>
  row.error === undefined &&
  row.dryRunChanges.length === 0 &&
  (row.writtenBytes === null || row.writtenBytes === 0) &&
  row.changedFiles.length === 0

interface ScorePage {
  readonly slug: string
  readonly scheme: string
  readonly alignment: string
  readonly heightDelta: number | null
  readonly score: number | null
}

/** One page × scheme, every gate. */
export interface PageVerdict {
  readonly slug: string
  readonly scheme: string
  readonly g1: boolean
  readonly g2: boolean
  readonly g3: boolean | null
  readonly g4: boolean
  readonly g5: boolean | null
  readonly score: number | null
  readonly heightDelta: number | null
  readonly structural: number | null
  readonly g5Findings: number | null
}

/**
 * How G4 is held: `null` (the null round trip) and `edited` (an edited import
 * against its tool's raster), both read against the per-page A-against-A
 * floor.
 */
export interface G4Bar {
  readonly kind: 'null' | 'edited'
  readonly floors: Readonly<Record<string, number>>
}

/**
 * The G4 bar of one page, as a fraction.
 *
 * - `null`: pixel IDENTITY (`1`) wherever the page reproduces identically —
 *   A against a second shot of A at 100 %, or no floor measured. A page that
 *   does not reproduce itself (a caret, an animation frame) is held to its own
 *   floor less the epsilon instead: demanding of B what A cannot do twice
 *   would measure the page, not the round trip.
 * - `edited`: the page's floor, capped at the closing bar (`gates.ts`), and the
 *   closing bar itself where no floor was measured.
 */
export const barOf = (bar: G4Bar, slug: string, scheme: string): number => {
  const floor = bar.floors[floorKey(slug, scheme)]
  if (bar.kind === 'null')
    return floor === undefined || floor >= 1 ? 1 : floor - DEFAULT_FLOOR_EPSILON / 100
  return (floor === undefined ? G4_CLOSING_BAR : floorBarOf(floor, DEFAULT_FLOOR_EPSILON)) / 100
}

/** The verdict per page × scheme; `bar` as {@link barOf} reads it. */
export const pageVerdictsOf = (input: {
  readonly scores: readonly ScorePage[]
  readonly g3: readonly PageDiff[]
  readonly g5: Readonly<Record<string, readonly IdOrderFinding[]>>
  readonly bar: G4Bar
}): readonly PageVerdict[] =>
  input.scores.map((row) => {
    const diff = input.g3.find((d) => d.slug === row.slug)
    const g5 = input.g5[row.slug]
    return {
      slug: row.slug,
      scheme: row.scheme,
      g1: row.alignment === 'ok',
      g2: row.heightDelta === 0,
      g3: diff === undefined ? null : diff.structural === 0,
      g4: row.score !== null && row.score >= barOf(input.bar, row.slug, row.scheme),
      g5: g5 === undefined ? null : g5.length === 0,
      score: row.score,
      heightDelta: row.heightDelta,
      structural: diff?.structural ?? null,
      g5Findings: g5?.length ?? null,
    }
  })

const mark = (value: boolean | null): string => (value === null ? '—' : value ? 'pass' : 'FAIL')

const pct = (score: number | null): string =>
  score === null ? '—' : `${(score * 100).toFixed(2)} %`

/** Whether a page closes: every gate it was measured on passes. */
export const closes = (v: PageVerdict): boolean =>
  v.g1 && v.g2 && v.g4 && v.g3 !== false && v.g5 !== false

/** The printed line per page. */
export const verdictLine = (v: PageVerdict): string =>
  `${v.slug} (${v.scheme}): G1 ${mark(v.g1)} · G2 ${mark(v.g2)} (Δh ${String(v.heightDelta)}) · ` +
  `G3 ${mark(v.g3)} (${String(v.structural)}) · G4 ${mark(v.g4)} (${pct(v.score)}) · ` +
  `G5 ${mark(v.g5)} (${String(v.g5Findings)})`

/** Everything one config's round trip measured, for its README. */
export interface ConfigRun {
  readonly config: string
  readonly slug: string
  readonly dataset: string
  readonly skipped: readonly SkippedPage[]
  readonly g5: Readonly<Record<string, readonly IdOrderFinding[]>>
  readonly imports: readonly ToolImport[]
  /** The A-vs-A floor per page × scheme, as a fraction. */
  readonly floors: Readonly<Record<string, number>>
  readonly traffic: Readonly<Record<string, string>>
  /** A stage that stopped the config, with its message. */
  readonly failure?: string
  readonly edited: readonly EditedRun[]
}

/** One `--edited` tool file, imported with `--write` and rendered. */
export interface EditedRun {
  readonly tool: Tool
  readonly writtenBytes: number | null
  readonly changedFiles: readonly string[]
  readonly validated: boolean
  /** Null when no raster was supplied for the tool. */
  readonly pages: readonly PageVerdict[] | null
  readonly error?: string
}

/** Whether a config's whole round trip passed. */
export const configPasses = (run: ConfigRun): boolean =>
  run.failure === undefined &&
  run.imports.every((row) => toolImportPasses(row) && row.pages.every(closes)) &&
  Object.values(run.g5).every((f) => f.length === 0) &&
  run.edited.every(
    (e) => e.error === undefined && e.validated && (e.pages === null || e.pages.every(closes))
  )

/** The run README, one per config. */
export const renderRoundTripReadme = (input: {
  readonly date: string
  readonly clock: string
  readonly run: ConfigRun
  readonly viewport: readonly [number, number]
}): string => {
  const { run } = input
  const pages = run.imports.flatMap((row) => row.pages.map((v) => ({ tool: row.tool, v })))
  const closed = pages.filter(({ v }) => closes(v)).length
  const lines = [
    `# ${run.slug} round trip — ${input.date}`,
    '',
    `**Verdict: ${configPasses(run) ? 'null round trip holds' : 'null round trip BROKEN'}.** ` +
      `${String(closed)} of ${String(pages.length)} page render(s) (page × scheme × tool) ` +
      `pixel-identical after each tool's import; G5 on ${String(Object.keys(run.g5).length)} page drawing(s).`,
    '',
    '## How it was run',
    '',
    `- \`bun run capture:round-trip -- --config ${run.config} --date ${input.date}\``,
    `- Config copied to scratch; dataset \`${run.dataset}\`; server, seed and browser clock ` +
      `\`${input.clock}\` (\`SOVRIUM_DEV_CLOCK\`, \`--clock\`); one-second rate-limit window.`,
    `- Live captures at ${input.viewport.join('×')} CSS px, DPR 1, the whole \`body\` (\`crop\`).`,
    `- Requests / 429s: ${
      Object.entries(run.traffic)
        .map(([step, line]) => `${step} ${line.replace(/^requests /, '')}`)
        .join('; ') || 'none recorded'
    }.`,
    '- Each tool imports into its OWN fresh copy, and B is rendered from that copy, so one',
    "  tool's write never reaches the next tool's import.",
    '- G4 bar: 100 % (A against B pixel-identical) on every page whose A-against-A floor is',
    '  100 %; a page that does not reproduce itself is held to its own floor less 0.05 pp.',
    '- G3: `[data-component-type]` trees of A and B joined by type and rank (`diffSides`).',
    '- G5: `data-sovrium-id` stamps of each `pages/<name>.page.html` against its `.tree.json`,',
    '  per parent and per slot.',
    '',
    '## Null imports',
    '',
    '| Tool | Dry-run changes | Bytes written | Files changed | Verdict |',
    '| --- | --- | --- | --- | --- |',
    ...run.imports.map(
      (row) =>
        `| ${row.tool} | ${row.dryRunChanges.join(', ') || 'none'} | ` +
        `${row.writtenBytes === null ? '— (not run)' : String(row.writtenBytes)} | ` +
        `${row.changedFiles.join(', ') || 'none'} | ` +
        `${row.error === undefined ? mark(toolImportPasses(row)) : `FAIL — ${row.error}`} |`
    ),
    '',
    '## Gates per page',
    '',
    '| Tool | Page | Scheme | G1 | G2 Δh | G3 | G4 | Floor | G5 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...pages.map(
      ({ tool, v }) =>
        `| ${tool} | ${v.slug} | ${v.scheme} | ${mark(v.g1)} | ${String(v.heightDelta)} | ` +
        `${mark(v.g3)} (${String(v.structural)}) | ${pct(v.score)} | ` +
        `${pct(run.floors[`${v.slug}::${v.scheme}`] ?? null)} | ` +
        `${mark(v.g5)} (${String(v.g5Findings)}) |`
    ),
    '',
    '## G5 findings',
    '',
    ...(Object.values(run.g5).every((f) => f.length === 0)
      ? ['None.']
      : Object.entries(run.g5).flatMap(([page, findings]) =>
          findings.map((f) => `- \`${page}\` ${f.kind} \`${f.id}\`: ${f.detail}`)
        )),
    '',
    '## Pages not rendered',
    '',
    ...(run.skipped.length === 0
      ? ['None.']
      : run.skipped.map((s) => `- \`${s.name}\` (\`${s.path}\`): ${s.reason}`)),
    ...(run.edited.length === 0
      ? []
      : [
          '',
          '## Edited imports',
          '',
          ...run.edited.map(
            (e) =>
              `- ${e.tool}: ${String(e.writtenBytes)} byte(s) written, ` +
              `${e.changedFiles.join(', ') || 'no file changed'}; validate ${mark(e.validated)}; ` +
              (e.pages === null
                ? 'no raster supplied'
                : `${String(e.pages.filter(closes).length)}/${String(e.pages.length)} page(s) within floor`) +
              (e.error === undefined ? '' : `; ${e.error}`)
          ),
        ]),
    ...(run.failure === undefined ? [] : ['', '## Stopped', '', run.failure]),
    '',
  ]
  return lines.join('\n')
}
