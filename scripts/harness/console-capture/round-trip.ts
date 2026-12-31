/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run capture:round-trip` — a page design round trip, measured end to end.
 *
 * **round-trip mode** (the default), per `--config`:
 *
 * 1. Copy the config tree to scratch. Every later step reads and writes the
 *    COPY, so `src/templates/` is never touched.
 * 2. Boot it (`behaviour/host-boot.ts`: temp copy, seed on the clock day,
 *    `SOVRIUM_DEV_CLOCK`, one-second rate-limit window), probe each static
 *    page's status, write a template-mode pair map with one pair per page (the
 *    whole `body`, `crop`), capture it twice — A, and the floor's second shot —
 *    and read A's G3 tree. Stop the host.
 * 3. `sovrium design-system <copy> --format bundle --pages`, then G5 on every
 *    page drawing (`round-trip-gates.ts`).
 * 4. Per tool — Claude Design's canvas folder, Figma's pages folder, the Penpot
 *    file — `design-system import --pages --from <tool>` on the UNCHANGED file,
 *    into the tool's OWN fresh copy (one tool's write must never reach the next
 *    tool's import): `--dry-run --json` must report no change, `--write --json`
 *    must write 0 bytes, and no file of the copy may change sha256.
 * 5. Boot that copy, capture B and read B's tree; G1 + G2, G4 at pixel identity
 *    (the page's own floor where A does not reproduce itself, `barOf`) and G3
 *    (`round-trip-structure.ts`).
 *
 * Every boot of a config binds ONE port (`ROUND_TRIP_PORT`, else a free one):
 * a page printing `$app.origin` would otherwise differ between A and B by its
 * port alone.
 * 6. `--edited <dir>`: each edited tool file into a FRESH copy with `--write`,
 *    `sovrium validate`, render, and — with a raster beside it — G1 + G2 + G4
 *    against the tool's own picture, held to the per-page floor from step 2.
 *
 * A TypeScript config (`src/admin/app.ts`) runs steps 3-4 with `--dry-run`
 * only: its directory resolves imports through the repository's tsconfig paths,
 * so it cannot be copied out to be written into or booted.
 *
 * **migrate mode** (`--mode migrate`): structural G3 between a source tool's
 * page export and the migrated config's exported design tree
 * (`round-trip-migrate.ts`). No server, no pixels.
 *
 * Every run goes to `--scratch`; `--record` writes `README.md`, `scores.json`
 * and `structure.json` beside the config's stories instead, in a
 * folder that is gitignored whole.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Result from 'effect/Result'
import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import { loadSchemaFromFile } from '@/infrastructure/config'
import { printJournal, printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive } from '../../lib/effect/command-service'
import { bootHost, copyFilter, freePort } from './behaviour/host-boot'
import { parseSeedUsers, profileOf } from './behaviour/host-profile'
import { fail, RunError, writeFormatted } from './behaviour/run-output'
import { renderEnvFile } from './parity-console-plan'
import {
  exportBundle,
  g5Of,
  importArgs,
  nullImport,
  readJson,
  runCommand,
  sovrium,
  TAG,
} from './round-trip-cli'
import {
  changedFiles,
  hashTree,
  TOOLS,
  writtenBytesOf,
  type IdOrderFinding,
  type Tool,
} from './round-trip-gates'
import {
  designTreeOf,
  migrateDiffOf,
  parseSourceSelectors,
  sourceTreeOf,
} from './round-trip-migrate'
import {
  captureCommand,
  compareCommand,
  configPasses,
  configSlugOf,
  pageVerdictsOf,
  pairMapOf,
  parseRoundTripArgs,
  plannedPagesOf,
  recordDirOf,
  renderRoundTripReadme,
  ROUND_TRIP_HELP,
  verdictLine,
  type ConfigRun,
  type EditedRun,
  type PlannedPage,
  type RoundTripArgs,
} from './round-trip-plan'
import { writeRasterTarget } from './round-trip-rasters'
import {
  diffReadings,
  probeStatuses,
  readLiveSide,
  type SideReadings,
} from './round-trip-structure'
import type { BootedHost } from './behaviour/host-boot'
import type { HostProfile } from './behaviour/host-profile'
import type { App } from '@/domain/models/app'

const TYPESCRIPT = new Set(['.ts', '.mts', '.tsx'])

/**
 * The one port every boot of a config binds: `ROUND_TRIP_PORT` (a worktree's
 * gitignored `.env.local`, which Bun loads), else one the OS calls free now.
 */
const roundTripPort = (): number => {
  const raw = process.env['ROUND_TRIP_PORT']
  if (raw === undefined || raw === '') return freePort()
  const port = Number(raw)
  if (!Number.isInteger(port) || port <= 0 || port > 65_535)
    throw new Error(`ROUND_TRIP_PORT must be a port number, got ${raw}`)
  return port
}

/** The host profile of a scratch copy: its seed users and whether it has auth. */
const profileOfCopy = (slug: string, copy: string, hasAuth: boolean): HostProfile => {
  const usersFile = join(copy, 'seed', 'users.yaml')
  return profileOf({
    host: slug,
    kind: 'template',
    dir: copy,
    hasSeed: existsSync(join(copy, 'seed')),
    hasAuth,
    seedUsers: existsSync(usersFile)
      ? parseSeedUsers(Bun.YAML.parse(readFileSync(usersFile, 'utf8')))
      : [],
  })
}

/** Who signs in on a booted copy: the seed's admin when it has one, else the bootstrap admin. */
const adminOf = (profile: HostProfile, host: BootedHost, dataset: string) =>
  dataset === 'seeded' && profile.seededAdmin !== undefined
    ? { email: profile.seededAdmin, password: host.seedPassword }
    : host.admin

/** One live side: boot the copy, capture every page into `out`, read its G3 tree. */
const liveSide = (input: {
  readonly args: RoundTripArgs
  readonly profile: HostProfile
  readonly dataset: 'seeded' | 'empty'
  readonly copy: string
  readonly work: string
  readonly pages: readonly PlannedPage[] | 'probe'
  readonly declared: readonly { name: string; path: string; signIn: boolean }[]
  readonly captures: readonly { readonly step: string; readonly out: string }[]
  readonly traffic: Record<string, string>
  /** Every boot of one config binds this port, so `$app.origin` renders alike. */
  readonly port: number
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { args } = input
      const host = yield* bootHost(input.profile, input.dataset, {
        clock: args.clock,
        seedDay: args.clock.slice(0, 10),
        keepData: args.keepData,
        sourceDir: input.copy,
        port: input.port,
      }).pipe(Effect.mapError((e) => new RunError({ message: `boot (${e.stage}): ${e.message}` })))
      const admin = adminOf(input.profile, host, input.dataset)
      const plan =
        input.pages === 'probe'
          ? plannedPagesOf(
              input.declared,
              yield* Effect.tryPromise({
                try: () =>
                  probeStatuses({ base: host.baseUrl, pages: input.declared, admin, ...args }),
                catch: fail,
              })
            )
          : { planned: input.pages, skipped: [] }
      const map = join(input.work, 'pair-map.json')
      const env = join(input.work, 'sign-in.env')
      writeFileSync(map, `${JSON.stringify(pairMapOf(plan.planned, args), null, 2)}\n`)
      writeFileSync(env, renderEnvFile({ admin: admin.email, password: admin.password }))
      for (const capture of input.captures)
        yield* runCommand(
          captureCommand({ ...capture, base: host.baseUrl, map, env, ...args }),
          input.traffic
        )
      const g3 = yield* Effect.tryPromise({
        try: () =>
          readLiveSide({
            base: host.baseUrl,
            pages: plan.planned,
            viewport: args.viewport,
            scheme: args.scheme === 'dark' ? 'dark' : 'light',
            clock: args.clock,
            admin,
          }),
        catch: fail,
      })
      for (const failure of g3.failures) printJournal(TAG, `G3 read failed — ${failure}`)
      return { plan, readings: g3.readings }
    })
  )

const scoresOf = (path: string) =>
  existsSync(path)
    ? ((readJson<{ pages?: unknown }>(path).pages as Parameters<
        typeof pageVerdictsOf
      >[0]['scores']) ?? [])
    : []

/** `--edited`: each tool's edited file, written into a fresh copy, validated, rendered. */
const editedLegs = (input: {
  readonly args: RoundTripArgs
  readonly edited: string
  readonly source: string
  readonly slug: string
  readonly hasAuth: boolean
  readonly dataset: 'seeded' | 'empty'
  readonly work: string
  readonly runDir: string
  readonly pages: readonly PlannedPage[]
  readonly floorFile: string
  readonly floors: Readonly<Record<string, number>>
  readonly traffic: Record<string, string>
  readonly port: number
}) =>
  Effect.gen(function* () {
    const runs: EditedRun[] = []
    for (const tool of TOOLS) {
      const toolDir = join(input.edited, tool)
      if (!existsSync(toolDir)) continue
      const file =
        tool === 'penpot'
          ? readdirSync(toolDir)
              .filter((f) => f.endsWith('.penpot'))
              .map((f) => join(toolDir, f))[0]
          : toolDir
      const leg = `edited-${tool}`
      if (file === undefined) {
        runs.push({
          tool,
          writtenBytes: null,
          changedFiles: [],
          validated: false,
          pages: null,
          error: `no .penpot file in ${toolDir}`,
        })
        continue
      }
      const copy = join(input.work, leg, 'config')
      cpSync(input.source, copy, { recursive: true, filter: copyFilter })
      const config = join(copy, 'app.yaml')
      const before = hashTree(copy)
      const write = yield* sovrium(importArgs(file, tool, config, '--write'))
      const changed = changedFiles(before, hashTree(copy))
      const validated = (yield* sovrium(['validate', config])).exitCode === 0
      const current = join(input.runDir, 'current-state', leg)
      const rendered = yield* liveSide({
        args: input.args,
        profile: profileOfCopy(input.slug, copy, input.hasAuth),
        dataset: input.dataset,
        copy,
        work: join(input.work, leg),
        pages: input.pages,
        declared: [],
        captures: [{ step: leg, out: current }],
        traffic: input.traffic,
        port: input.port,
      }).pipe(Effect.result)
      const rasters = join(input.edited, 'rasters', tool)
      const target = join(input.work, leg, 'target-state')
      const scores = join(input.work, leg, 'scores.json')
      const written =
        Result.isSuccess(rendered) && existsSync(rasters)
          ? writeRasterTarget({ rasters, current, target, dpr: input.args.rasterDpr })
          : 0
      if (written > 0)
        yield* runCommand(
          compareCommand({
            step: `${leg} G1/G2/G4`,
            current,
            target,
            diff: join(input.runDir, 'diff', leg),
            scores,
            bar: { floor: input.floorFile },
          }),
          input.traffic
        )
      runs.push({
        tool,
        writtenBytes: write.json === undefined ? null : (writtenBytesOf(write.json) ?? 0),
        changedFiles: changed,
        validated,
        pages:
          written === 0
            ? null
            : pageVerdictsOf({
                scores: scoresOf(scores),
                g3: [],
                g5: {},
                bar: { kind: 'edited', floors: input.floors },
              }),
        ...(Result.isFailure(rendered) ? { error: rendered.failure.message } : {}),
      })
    }
    return runs
  })

/** Render B from one tool's copy and compare it with A: G1, G2, G4 at 100 %, and G3. */
const sideBOf = (input: {
  readonly args: RoundTripArgs
  readonly tool: Tool
  readonly profile: HostProfile
  readonly dataset: 'seeded' | 'empty'
  readonly copy: string
  readonly work: string
  readonly runDir: string
  readonly planned: readonly PlannedPage[]
  readonly a: SideReadings
  readonly g5: Readonly<Record<string, readonly IdOrderFinding[]>>
  readonly floors: Readonly<Record<string, number>>
  readonly traffic: Record<string, string>
  readonly port: number
}) =>
  Effect.gen(function* () {
    const current = join(input.runDir, 'current-state', input.tool)
    const side = yield* liveSide({
      args: input.args,
      profile: input.profile,
      dataset: input.dataset,
      copy: input.copy,
      work: join(input.work, input.tool),
      pages: input.planned,
      declared: [],
      captures: [{ step: `B ${input.tool}`, out: current }],
      traffic: input.traffic,
      port: input.port,
    })
    const scores = join(input.work, input.tool, 'scores.json')
    yield* runCommand(
      compareCommand({
        step: `${input.tool} G1/G2/G4`,
        current,
        target: join(input.runDir, 'target-state'),
        diff: join(input.runDir, 'diff', input.tool),
        scores,
        bar: 'identical',
      }),
      input.traffic
    )
    const g3 = diffReadings(input.a, side.readings)
    return {
      g3,
      scores: existsSync(scores) ? readJson<unknown>(scores) : null,
      pages: pageVerdictsOf({
        scores: scoresOf(scores),
        g3,
        g5: input.g5,
        bar: { kind: 'null', floors: input.floors },
      }),
    }
  })

/** The whole round trip of one config. A stage that cannot run stops the config, recorded. */
const roundTripConfig = (args: RoundTripArgs, config: string, scratch: string) =>
  Effect.gen(function* () {
    const absolute = resolve(REPO_ROOT, config)
    const slug = configSlugOf(REPO_ROOT, config)
    const work = join(scratch, slug)
    const record = args.record ? recordDirOf(REPO_ROOT, config, 'round-trip', args.date) : undefined
    if (args.record && record === undefined)
      return yield* new RunError({
        message: `--record: ${config} has no stories folder to record beside (templates and the console only)`,
      })
    const runDir = record === undefined ? join(work, 'run') : join(REPO_ROOT, record)
    mkdirSync(work, { recursive: true })
    mkdirSync(runDir, { recursive: true })
    const traffic: Record<string, string> = {}
    const port = yield* Effect.try({ try: roundTripPort, catch: fail })
    const app = (yield* Effect.tryPromise({
      try: () => loadSchemaFromFile(absolute),
      catch: fail,
    })) as unknown as App
    const declared = (app.pages ?? []).map((page) => ({
      name: page.name,
      path: primaryPagePath(page.path),
      signIn: !checkPageAccess(page.access, app).allowed,
    }))
    // A TypeScript config resolves its imports through the repository's
    // tsconfig paths, so it is read in place, dry-run only, and never booted.
    const source = TYPESCRIPT.has(extname(absolute)) ? undefined : dirname(absolute)
    const copy = source === undefined ? undefined : join(work, 'config')
    if (copy !== undefined && source !== undefined)
      cpSync(source, copy, { recursive: true, filter: copyFilter })
    const exported = copy === undefined ? absolute : join(copy, basename(absolute))
    const profile =
      copy === undefined ? undefined : profileOfCopy(slug, copy, app.auth !== undefined)
    const dataset =
      profile?.datasets.find((d) => d.dataset === 'seeded')?.applicable === true
        ? ('seeded' as const)
        : ('empty' as const)
    const run: { -readonly [K in keyof ConfigRun]: ConfigRun[K] } = {
      config,
      slug,
      dataset: copy === undefined ? 'none (not rendered)' : dataset,
      skipped: [],
      g5: {},
      imports: [],
      floors: {},
      traffic,
      edited: [],
    }
    const g3ByTool: Record<string, unknown> = {}
    const scoresByTool: Record<string, unknown> = {}
    const stages = Effect.gen(function* () {
      let planned: readonly PlannedPage[] = []
      let a: SideReadings = {}
      if (profile !== undefined && copy !== undefined) {
        const sideA = yield* liveSide({
          args,
          profile,
          dataset,
          copy,
          work,
          pages: 'probe',
          declared,
          captures: [
            { step: 'A', out: join(runDir, 'target-state') },
            { step: 'floor', out: join(work, 'floor-b') },
          ],
          traffic,
          port,
        })
        ;({ planned } = sideA.plan)
        run.skipped = sideA.plan.skipped
        a = sideA.readings
        yield* runCommand(
          compareCommand({
            step: 'floor',
            current: join(runDir, 'target-state'),
            target: join(work, 'floor-b'),
            diff: join(work, 'floor-diff'),
            scores: join(work, 'floor.json'),
            bar: 'identical',
          }),
          traffic
        )
        run.floors = Object.fromEntries(
          scoresOf(join(work, 'floor.json')).flatMap((row) =>
            row.score === null ? [] : [[`${row.slug}::${row.scheme}`, row.score]]
          )
        )
      }
      const bundle = join(work, 'bundle')
      yield* exportBundle(exported, bundle)
      run.g5 = g5Of(bundle)
      for (const tool of TOOLS) {
        const leg = yield* nullImport({ tool, bundle, config: exported, source, work })
        let { row } = leg
        if (profile !== undefined && leg.copy !== undefined && row.error === undefined) {
          const b = yield* Effect.result(
            sideBOf({
              args,
              tool,
              profile,
              dataset,
              copy: leg.copy,
              work,
              runDir,
              planned,
              a,
              g5: run.g5,
              floors: run.floors,
              traffic,
              port,
            })
          )
          if (Result.isSuccess(b)) {
            row = { ...row, pages: b.success.pages }
            g3ByTool[tool] = b.success.g3
            scoresByTool[tool] = b.success.scores
          } else row = { ...row, error: `B: ${b.failure.message}` }
        }
        run.imports = [...run.imports, row]
      }
      if (args.edited !== undefined && source !== undefined)
        run.edited = yield* editedLegs({
          args,
          edited: resolve(REPO_ROOT, args.edited),
          source,
          slug,
          hasAuth: app.auth !== undefined,
          dataset,
          work,
          runDir,
          pages: planned,
          floorFile: join(work, 'floor.json'),
          floors: run.floors,
          traffic,
          port,
        })
    })
    const outcome = yield* Effect.result(stages)
    if (Result.isFailure(outcome)) run.failure = outcome.failure.message
    yield* writeRecord({ args, run, runDir, g3: g3ByTool, scores: scoresByTool })
    for (const row of run.imports) {
      console.log(
        `${slug} ${row.tool}: dry-run ${row.dryRunChanges.join(', ') || 'no change'}; ` +
          `written ${String(row.writtenBytes)}; files ${row.changedFiles.join(', ') || 'unchanged'}` +
          (row.error === undefined ? '' : `; ${row.error}`)
      )
      for (const verdict of row.pages) console.log(`  ${row.tool} ${verdictLine(verdict)}`)
    }
    for (const [page, findings] of Object.entries(run.g5))
      for (const finding of findings)
        console.log(`${slug} G5 ${page}: ${finding.kind} ${finding.id} — ${finding.detail}`)
    printJournal(
      TAG,
      `${slug}: ${configPasses(run) ? 'null round trip holds' : 'null round trip BROKEN'}` +
        (run.failure === undefined ? '' : ` — stopped: ${run.failure}`) +
        ` (${runDir})`
    )
    return run
  })

/** The run's three files: structure.json, scores.json, README.md. */
const writeRecord = (input: {
  readonly args: RoundTripArgs
  readonly run: ConfigRun
  readonly runDir: string
  readonly g3: Readonly<Record<string, unknown>>
  readonly scores: Readonly<Record<string, unknown>>
}) =>
  Effect.tryPromise({
    try: async () => {
      const { args, run, runDir } = input
      const structure = {
        mode: 'round-trip',
        config: run.config,
        dataset: run.dataset,
        g3: input.g3,
        g5: run.g5,
        imports: run.imports.map(({ pages: _pages, ...row }) => row),
        skipped: run.skipped,
        edited: run.edited,
        ...(run.failure === undefined ? {} : { failure: run.failure }),
      }
      await writeFormatted(
        join(runDir, 'structure.json'),
        `${JSON.stringify(structure, null, 2)}\n`
      )
      const verdicts = Object.fromEntries(run.imports.map((row) => [row.tool, row.pages]))
      await writeFormatted(
        join(runDir, 'scores.json'),
        `${JSON.stringify({ floors: run.floors, verdicts, tools: input.scores }, null, 2)}\n`
      )
      await writeFormatted(
        join(runDir, 'README.md'),
        renderRoundTripReadme({ date: args.date, clock: args.clock, run, viewport: args.viewport })
      )
    },
    catch: fail,
  })

/** `--mode migrate`: structural G3 of every source page against the migrated config's tree. */
const migrate = (args: RoundTripArgs, scratch: string) =>
  Effect.gen(function* () {
    const config = args.configs[0] as string
    const selectorsFile = resolve(REPO_ROOT, args.sourceSelectors as string)
    const selectors = parseSourceSelectors(readJson<unknown>(selectorsFile), selectorsFile)
    const source = resolve(REPO_ROOT, args.source as string)
    const sources =
      existsSync(join(source)) && !source.endsWith('.html')
        ? readdirSync(source)
            .filter((f) => f.endsWith('.html'))
            .map((f) => join(source, f))
        : [source]
    const bundle = join(scratch, 'migrate-bundle')
    yield* exportBundle(resolve(REPO_ROOT, config), bundle)
    const diffs = sources.map((file) => {
      const page = basename(file, '.html')
      const treeFile = join(bundle, 'pages', `${page}.tree.json`)
      const migrated = existsSync(treeFile)
        ? designTreeOf(readJson<{ nodes: [] }>(treeFile).nodes)
        : []
      return {
        ...migrateDiffOf(page, migrated, sourceTreeOf(readFileSync(file, 'utf8'), selectors)),
        ...(existsSync(treeFile) ? {} : { missing: 'the migrated config has no such page' }),
      }
    })
    for (const diff of diffs) {
      console.log(`${diff.slug}: structural ${String(diff.structural)}`)
      for (const row of diff.rows)
        if (row.consoleDrawings === null)
          console.log(`  ${row.section}: only in the source — unmapped or dropped by the migration`)
        else if (row.boardDrawings === null)
          console.log(`  ${row.section}: only in the migrated config`)
        else if (row.order !== 0 || row.consoleDrawings !== row.boardDrawings)
          console.log(
            `  ${row.section}: migrated ${String(row.consoleDrawings)} nested, source ` +
              `${String(row.boardDrawings)}, rank moved ${String(row.order)}`
          )
    }
    const record = args.record ? recordDirOf(REPO_ROOT, config, 'migrate', args.date) : undefined
    if (args.record && record === undefined)
      return yield* new RunError({
        message: `--record: ${config} has no stories folder to record beside (templates and the console only)`,
      })
    const runDir = record === undefined ? join(scratch, 'migrate-run') : join(REPO_ROOT, record)
    mkdirSync(runDir, { recursive: true })
    yield* Effect.tryPromise({
      try: () =>
        writeFormatted(
          join(runDir, 'structure.json'),
          `${JSON.stringify({ mode: 'migrate', config, source: args.source, diff: diffs }, null, 2)}\n`
        ),
      catch: fail,
    })
    printJournal(
      TAG,
      `migrate G3: ${String(diffs.filter((d) => d.structural === 0).length)}/${String(diffs.length)} page(s) structural 0 (${runDir})`
    )
    return diffs.every((d) => d.structural === 0) ? 0 : 1
  })

const program = (args: RoundTripArgs) =>
  Effect.gen(function* () {
    const scratch = args.scratch ?? mkdtempSync(join(tmpdir(), 'sovrium-round-trip-'))
    mkdirSync(scratch, { recursive: true })
    printJournal(TAG, `scratch ${scratch}`)
    if (args.mode === 'migrate') return yield* migrate(args, scratch)
    const runs: ConfigRun[] = []
    for (const config of args.configs) runs.push(yield* roundTripConfig(args, config, scratch))
    return runs.every(configPasses) ? 0 : 1
  })

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(ROUND_TRIP_HELP)
  } else {
    const parsed = (() => {
      try {
        return parseRoundTripArgs(argv)
      } catch (error) {
        printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
        return undefined
      }
    })()
    if (parsed === undefined) process.exitCode = 2
    else {
      const controller = new AbortController()
      process.once('SIGINT', () => controller.abort())
      process.once('SIGTERM', () => controller.abort())
      const exit = await Effect.runPromiseExit(
        program(parsed).pipe(Effect.provide(CommandServiceLive)),
        { signal: controller.signal }
      )
      if (Exit.isSuccess(exit)) process.exitCode = exit.value
      else {
        printStderr(
          controller.signal.aborted
            ? 'Interrupted — every booted host was stopped.'
            : `Error: ${String(exit.cause)}`
        )
        process.exitCode = controller.signal.aborted ? 130 : 1
      }
    }
  }
}
