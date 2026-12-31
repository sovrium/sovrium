/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` — migrate an app out of another tool (ADR-022 A14).
 *
 * ```
 * sovrium import fetch <source-uri> [--out <dir>] [--token-env <VAR>] [--only …] [--skip-attachments]
 * sovrium import <snapshot | file> [--config <file>] [--from <tool>] [--only …]
 *                [--dry-run | --write] [--apply] [--prefix <p>] [--json] [--report <file>]
 * sovrium import <source-uri> --write --apply      # fetch, then convert, then seed
 * ```
 *
 * Two stages, the network on one side of a folder and nothing on the other:
 * `fetch` (`import/fetch.ts`) is the only egress; the conversion below reads a
 * snapshot or an export file offline, deterministically, with no AI, and
 * writes files only — config entries or sidecars, and seed files under the
 * gitignored `seed/import/`. A dry run is the default. Every refusal happens
 * before the first byte is written.
 */

import { dirname, extname, resolve } from 'node:path'
import { Effect } from 'effect'
import { writeStdout } from '@/cli/commands/document-output'
import { applyRecords } from '@/cli/commands/import/apply-records'
import {
  announceStarted,
  importErrorEvent,
  printImportEvent,
} from '@/cli/commands/import/ci-events'
import { readImportInput, type ImportInput } from '@/cli/commands/import/input'
import { matchRunOf } from '@/cli/commands/import/match-file'
import { prepareOfficeInput, readOfficeSource } from '@/cli/commands/import/office-sources'
import { MigratedPagesLive } from '@/cli/commands/import/pages-converter'
import { planMigration, type MigrationPlan } from '@/cli/commands/import/plan'
import { tellingOf } from '@/cli/commands/import/plan-match'
import {
  convertMigratedPages,
  migratedPagesTargetOf,
  refuseRefusedPages,
} from '@/cli/commands/import/plan-pages'
import { printOutcome } from '@/cli/commands/import/print-outcome'
import {
  importFlags,
  readConvertRequest,
  refuseRecordsOfNobody,
  refuseTemplateFlag,
  refuseTokenFlag,
  type ConvertRequest,
  type ImportFlags,
} from '@/cli/commands/import/request'
import { chooseTool, readSource } from '@/cli/commands/import/sources'
import { readStarterShell } from '@/cli/commands/import/starter-shell'
import { checkConfigHalf, writeMigration } from '@/cli/commands/import/write'
import { writeBucketFiles } from '@/cli/commands/import/write-buckets'
import { readExistingConnections, type LibraryWrite } from '@/cli/commands/import/write-library'
import { rootFormatOf } from '@/cli/commands/library/add-config'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { CliExit, withFlagsAsync } from '@/cli/runtime/run-command'
import { IMPORT_REPORT_FORMAT, type ImportReport } from '@/domain/models/import/import-report'
import { findFetchSource } from '@/domain/models/import/import-source'
import { documentKindOf } from '@/domain/models/import/vendors/document-file-service'
import {
  parseImportDocumentCeilings,
  type ImportDocumentCeilings,
} from '@/domain/models/process-env/import-document'
import { refuse } from './app-prelude'
import { readAppStoredNames } from './app-prelude-stored-names'
import { loadConfigForValidationWithSources } from './validate'
import type { ImportSourceTool } from '@/domain/models/import/import-source'

/** The config to import into: `--config`, else the one discovered in the working directory. */
const resolveConfig = async (config: string | undefined): Promise<string> => {
  if (config !== undefined) {
    const path = resolve(process.cwd(), config)
    return (await Bun.file(path).exists()) ? path : refuse(`Error: No config file at "${config}".`)
  }
  const { discoverDefaultConfigFile } = await lazyImportSchema()
  const discovered = await discoverDefaultConfigFile(process.cwd())
  return discovered === undefined
    ? refuse(`Error: No app config found in ${process.cwd()}. Name one with --config.`)
    : resolve(process.cwd(), discovered)
}

const reportOf = (input: {
  readonly request: ConvertRequest
  readonly read: ImportInput
  readonly tool: ImportSourceTool
  readonly forced: boolean
  readonly plan: MigrationPlan
  readonly written: ImportReport['written']
}): ImportReport => ({
  format: IMPORT_REPORT_FORMAT,
  version: 1,
  source: {
    input: input.request.input,
    tool: input.tool,
    exportKind: input.read.exportKind,
    forced: input.forced,
    ...(input.read.kind === 'snapshot' ? { snapshot: input.read.display } : {}),
  },
  ...(input.written === undefined ? {} : { written: input.written }),
  unmapped: input.plan.unmapped,
  todo: input.plan.todo,
  ...input.plan.sections,
})

/**
 * Run `work` with whatever it prints sent to stderr: the seed run and the
 * migrations it applies log as they go, and stdout carries the report alone —
 * one JSON document under `--json`.
 */
const onStderr = async <A>(work: () => Promise<A>): Promise<A> => {
  const stdout = process.stdout.write.bind(process.stdout)
  const { log } = console
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write
  console.log = console.error
  try {
    return await work()
  } finally {
    process.stdout.write = stdout
    console.log = log
  }
}

/** Write, then — with `--apply` — seed what was written and store the bucket files. */
const writeAndApply = async (
  request: ConvertRequest,
  configPath: string,
  read: ImportInput & { readonly assets?: ReadonlyMap<string, Uint8Array> },
  { plan, library }: { readonly plan: MigrationPlan; readonly library: LibraryWrite | undefined }
): Promise<ImportReport['written']> => {
  const written = await writeMigration({
    configPath,
    format: rootFormatOf(configPath),
    additions: plan.additions,
    seed: plan.seed,
    snapshotRoot: read.kind === 'snapshot' ? read.path : undefined,
    ...(read.assets === undefined ? {} : { assetBytes: read.assets }),
    ...(library === undefined ? {} : { library }),
    envNames: plan.connectionEnv,
    ...(plan.match === undefined ? {} : { match: plan.match }),
  })
  const projectRoot = dirname(configPath)
  const snapshotRoot = read.kind === 'snapshot' ? read.path : undefined
  const bucketsChanged = await writeBucketFiles(projectRoot, plan.bucketFiles, snapshotRoot)
  const changed = { ...written, unchanged: written.unchanged && !bucketsChanged }
  if (!request.apply) return changed
  const { storeBucketFiles } = await import('@/cli/commands/seed/bucket-files')
  const done =
    plan.seed === undefined
      ? undefined
      : await onStderr(() =>
          applyRecords({ configPath, projectRoot }, request.organization, plan.match)
        )
  await onStderr(() =>
    storeBucketFiles(configPath, projectRoot, {
      files: plan.bucketFiles,
      organization: request.organization,
      migrated: done !== undefined,
    })
  )
  return done === undefined
    ? changed
    : {
        ...changed,
        gitignore: [...changed.gitignore, ...done.gitignore],
        applied: done.applied,
      }
}

/** Write what was planned. A dry run writes nothing, and refuses what writing would refuse. */
const landPlan = async (
  ...landing: Parameters<typeof writeAndApply>
): Promise<ImportReport['written']> => {
  const [request, configPath, , { plan, library }] = landing
  if (request.write) return writeAndApply(...landing)
  await checkConfigHalf(configPath, rootFormatOf(configPath), {
    additions: plan.additions,
    library,
    texts: plan.match?.texts ?? new Map(),
  })
  return undefined
}

/**
 * The library's connections and the ones the config already holds, for a
 * source with automations; none at all otherwise, so no other import pays for them.
 */
const connectionsOf = async (hasFlows: boolean, configPath: string, parsed: unknown) => {
  if (!hasFlows) return { library: undefined, connections: { connection: () => undefined } }
  const { loadLibraryConnections } = await import('@/cli/commands/library/connections')
  const library = await loadLibraryConnections()
  const existing = await readExistingConnections(configPath, parsed)
  return { library, connections: { connection: library.connection, existing } }
}

/** What writing the plan's library connections reads, when it has any. */
const libraryWriteOf = async (
  plan: MigrationPlan,
  library: LibraryWrite['library'] | undefined,
  parsed: unknown
): Promise<LibraryWrite | undefined> => {
  if (library === undefined || plan.library.length === 0) return undefined
  const { getCurrentVersion } = await import('./update')
  return { connections: plan.library, library, version: await getCurrentVersion(), parsed }
}

/**
 * `--pages` in an app with no `auth` block is refused before anything is read:
 * a starter page asks for a signed-in visitor, such an app has none, and an
 * import never opens a table to everyone to make up for it.
 */
const refusePagesWithoutAuth = async (request: ConvertRequest): Promise<void> => {
  if (!request.pages) return
  const { parsed } = await loadConfigForValidationWithSources(await resolveConfig(request.config))
  if ((parsed as Readonly<Record<string, unknown>> | undefined)?.['auth'] !== undefined) return
  refuse(
    'Error: --pages writes pages that ask for a signed-in visitor, and this app declares no auth block, so no one could open them.\n\n' +
      '  Add an auth block (auth: { strategies: [{ type: emailAndPassword }] }), or import without --pages.\n' +
      '  An import never makes records public: to publish a table, write permissions: { read: all } on it yourself.'
  )
}

/** The input to convert: the path given, or — for a source URI — the snapshot a fetch writes first. */
const inputOf = async (flags: ImportFlags, request: ConvertRequest): Promise<string> => {
  if (findFetchSource(request.input) === undefined || (await Bun.file(request.input).exists())) {
    return request.input
  }
  const { runFetch } = await import('@/cli/commands/import/fetch')
  return runFetch(flags, ['fetch', request.input])
}

/**
 * The source's pages, converted, when it has any. The page converter runs
 * first: the forms its pages hold join the forms part.
 */
const migratedPagesOf = (
  hasPages: boolean,
  read: ImportInput,
  tool: ImportSourceTool,
  parsed: unknown
) =>
  hasPages
    ? {
        // A synchronous conversion inside a plain object builder; it never waits.
        migratedPages: Effect.runSync(
          convertMigratedPages(read, tool, migratedPagesTargetOf(parsed)).pipe(
            Effect.provide(MigratedPagesLive)
          )
        ),
      }
    : {}

/** The shell partial a run's starter pages include, read only when it asks for `--pages`. */
const shellOf = async (pages: boolean, configPath: string, parsed: unknown) => {
  const pagesShell = pages ? await readStarterShell(configPath, parsed) : undefined
  return pagesShell === undefined ? {} : { pagesShell }
}

/**
 * The document ceilings: a value that is not a whole number refuses the run.
 * Read only for a document, so a stray value never refuses a CSV import or an
 * `init --from`: when the run starts for a document extension, and before the
 * reader for a file forced with `--from document`.
 */
const documentCeilings = (): ImportDocumentCeilings => {
  const parsed = parseImportDocumentCeilings(process.env)
  return parsed.ok ? parsed.ceilings : refuse(`Error: ${parsed.error}`)
}

/** The ceilings of an input whose extension names a document, else `undefined`. */
const ceilingsAtStart = (inputPath: string): ImportDocumentCeilings | undefined =>
  documentKindOf(extname(inputPath)) === undefined ? undefined : documentCeilings()

/** A document read into a form, its reader loaded only when one is imported. */
const readDocumentOf = async (
  read: ImportInput,
  tool: ImportSourceTool,
  ceilings: ImportDocumentCeilings | undefined
) => {
  if (tool !== 'document') return undefined
  const { readDocumentSource } = await import('@/cli/commands/import/document-sources')
  return readDocumentSource(read, tool, ceilings ?? documentCeilings())
}

/** The source read into the intermediate models, by the reader its tool or its file kind asks for. */
const sourceOf = async (
  read: ImportInput,
  tool: ImportSourceTool,
  ceilings: ImportDocumentCeilings | undefined
) =>
  readOfficeSource(await prepareOfficeInput(read, tool), tool) ??
  (await readDocumentOf(read, tool, ceilings)) ??
  readSource(read, tool)

/** `--apply` with records or files to store names whose they are, in an app serving organisations. */
const refuseApplyForNobody = (
  request: ConvertRequest,
  plan: MigrationPlan,
  parsed: unknown
): void => {
  if (request.apply && (plan.seed !== undefined || plan.bucketFiles.length > 0)) {
    refuseRecordsOfNobody(parsed, request.organization)
  }
}

/**
 * Convert one snapshot or export file into a config, and — with `write` and
 * `apply` — write and seed it, then print the report. Shared by `sovrium import`
 * and `sovrium init --from`, which hands it the snapshot it just fetched.
 *
 * @param request - what the conversion was asked for.
 * @param inputPath - the snapshot folder or export file to read.
 */
export const runConvert = async (request: ConvertRequest, inputPath: string): Promise<void> => {
  await refusePagesWithoutAuth(request)
  const ceilings = ceilingsAtStart(inputPath)
  const read = await readImportInput(inputPath, ceilings?.maxBytes)
  announceStarted(request)
  const configPath = await resolveConfig(request.config)
  // Judged once, with the migration in place (`planMigration`): a config that only
  // validates once the imported tables exist — a trigger on one of them — is accepted.
  const loaded = await loadConfigForValidationWithSources(configPath)
  const { tool, forced } = chooseTool(read, request.from)
  const source = await sourceOf(read, tool, ceilings)
  const { library, connections } = await connectionsOf(
    source.flows !== undefined,
    configPath,
    loaded.parsed
  )
  const match =
    source.tables === undefined ? undefined : await matchRunOf(configPath, read, request)
  const plan = await planMigration({
    tool,
    source,
    parsed: loaded.parsed,
    stored: await readAppStoredNames(dirname(configPath), process.env),
    refSources: loaded.refSources,
    only: request.only,
    prefix: request.prefix,
    pages: request.pages,
    ...(match === undefined ? {} : { match }),
    ...(await shellOf(request.pages === true || match !== undefined, configPath, loaded.parsed)),
    ...connections,
    ...migratedPagesOf(source.pages === true, read, tool, loaded.parsed),
  })
  if (request.write) refuseRefusedPages(plan.sections.pages)
  refuseApplyForNobody(request, plan, loaded.parsed)
  const written = await landPlan(
    request,
    configPath,
    source.assets === undefined ? read : { ...read, assets: source.assets },
    { plan, library: await libraryWriteOf(plan, library, loaded.parsed) }
  )
  const report = reportOf({ request, read, tool, forced, plan, written })
  await printOutcome(request, report, tellingOf(plan))
}

/**
 * Run `sovrium import`.
 *
 * @param args - the command line, its flags, and the positional arguments after `import`.
 */
const runImport = async (args: {
  readonly argv: readonly string[]
  readonly flags: ImportFlags
  readonly positional: readonly string[]
}): Promise<void> => {
  const { argv, flags, positional } = args
  refuseTokenFlag(flags, argv)
  refuseTemplateFlag(flags)
  if (positional[0] === 'fetch') {
    const { runFetch } = await import('@/cli/commands/import/fetch')
    await runFetch(flags, positional)
    return
  }
  const request = readConvertRequest(flags, positional)
  // Before a fetch writes its snapshot, so a refused run leaves nothing behind
  await refusePagesWithoutAuth(request)
  await runConvert(request, await inputOf(flags, request)).catch(async (stop: unknown) => {
    // The runner prints the stop and exits: --ci says it as an event too, --json as an answer.
    if (request.ci === true) printImportEvent(importErrorEvent(stop))
    if (request.json && stop instanceof CliExit && stop.refused !== undefined)
      await writeStdout(`${JSON.stringify({ refused: stop.refused })}\n`)
    throw stop
  })
}

/** Handle `sovrium import`. */
export const handleImportCommand = withFlagsAsync(importFlags, ({ argv, flags, positionalArgs }) =>
  runImport({ argv, flags, positional: positionalArgs ?? [] })
)
