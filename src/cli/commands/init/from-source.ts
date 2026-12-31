/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium init <dir> --from <tool>:<source>` — start a project from the tool
 * being left, in one command:
 *
 * 1. the source is checked before anything is written, in this order: the
 *    scheme is one `sovrium import fetch` reads, its token (or connection URL)
 *    variable is set, and the template `--template` names can receive what the
 *    tool brings (without the flag, the tool's default: `source-template.ts`);
 * 2. that template is scaffolded without its demo, with the support files;
 * 3. the source is fetched, read-only, into `<dir>/.sovrium/import/<scheme>/`;
 * 4. the snapshot is converted with `--write --apply`, plus `--pages` where the
 *    template gets a page per imported table.
 *
 * A failure at 3 or 4 keeps the scaffold, exits 1 and prints the two commands
 * that finish the job by hand from inside the project.
 */

import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { clashPrefixOf } from '@/cli/commands/import/plan-merge'
import {
  CONNECTION_URL_TOOLS,
  INIT_SNAPSHOT_ROOT,
  fetchRequestOf,
  type ConvertRequest,
  type FetchRequest,
} from '@/cli/commands/import/request'
import {
  isWebFacingTemplate,
  scaffoldFromTemplate,
  templateCatalog,
} from '@/cli/commands/init/from-template'
import { initGitRepository } from '@/cli/commands/init/git'
import { printInitSummary } from '@/cli/commands/init/init-summary'
import { projectRoadFor } from '@/cli/commands/init/product-record'
import { chooseSourceTemplate, type SourceTemplate } from '@/cli/commands/init/source-template'
import { scaffoldSupportFiles } from '@/cli/commands/init/support-files'
import { shellQuote } from '@/cli/runtime/next-steps'
import { CliExit, CliRefusal, refuseCommand } from '@/cli/runtime/run-command'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { ValueFlagReading } from '@/cli/runtime/flag-schema'
import type { ImportFetchSource } from '@/domain/models/import/import-source'

/** What `init.ts` hands over when `--from` is on the command line. */
export interface InitFromSourceOptions {
  readonly uri: string
  readonly targetDir: string
  readonly tokenEnv?: string | undefined
  readonly forceFlag: boolean
  readonly gitInit: boolean
  /** `--template`, in either spelling: the template the data lands in, else the tool's default. */
  readonly template: ValueFlagReading
  /** The flags `--from` is refused beside; each is checked before anything is read. */
  readonly fromUrl?: string | undefined
  readonly fromBundle?: string | undefined
  readonly typescript?: boolean
  readonly noDemo?: boolean
}

/** The flags that choose a project's starting config another way, as `--from` sees them. */
export const conflictingFlagOf = (options: InitFromSourceOptions): string | undefined => {
  const conflicts: readonly (readonly [string, boolean])[] = [
    ['--from-url', options.fromUrl !== undefined],
    ['--from-bundle', options.fromBundle !== undefined],
    ['--typescript', options.typescript === true],
    ['--no-demo', options.noDemo === true],
  ]
  return conflicts.find(([, given]) => given)?.[0]
}

/** Refuse `--from` beside another way to choose the starting config, naming both. */
const assertFromAlone = (options: InitFromSourceOptions): void => {
  const conflicting = conflictingFlagOf(options)
  if (conflicting === undefined) return
  const { value: named } = options.template
  const template = named === undefined ? '' : ` --template ${shellQuote(named)}`
  return refuseCommand({
    headline: `Cannot combine --from with ${conflicting}.`,
    detail:
      conflicting === '--no-demo'
        ? ['--from always leaves the template’s demo out, so --no-demo has nothing to add.']
        : [
            '--from starts the project from a template and scaffolds its app.yaml;',
            `${conflicting} chooses the starting config another way, and only one can win.`,
          ],
    guidance:
      conflicting === '--no-demo'
        ? `Drop --no-demo:\n  sovrium init <dir> --from ${options.uri}${template}`
        : `Pick one: start from your data with --from, or scaffold with ${conflicting}.`,
  })
}

/** Where the snapshot is kept, relative to the project: one folder per scheme. */
export const snapshotFolderOf = (source: ImportFetchSource): string =>
  `${INIT_SNAPSHOT_ROOT}/${source.scheme}`

/**
 * The two commands that finish the job by hand, from inside the project: the
 * fetch into the folder this run used, then the conversion `init` was about to
 * run. A variable other than the source's default is named again; a database
 * source's URI already names its variable. After a stop on a name the app
 * already has, `prefix` is what lets the same import finish beside it.
 */
export const resumeCommandsOf = (
  request: FetchRequest,
  pages: boolean,
  prefix?: string
): readonly string[] => {
  const folder = snapshotFolderOf(request.source)
  const tokenEnv =
    request.tokenEnv === request.source.tokenEnv || CONNECTION_URL_TOOLS.has(request.source.tool)
      ? ''
      : ` --token-env ${request.tokenEnv}`
  return [
    `sovrium import fetch ${request.uri} --out ${folder}${tokenEnv}`,
    `sovrium import ${folder} --write --apply${pages ? ' --pages' : ''}${prefix === undefined ? '' : ` --prefix ${prefix}`}`,
  ]
}

/** The conversion `init --from` runs on the snapshot it fetched. */
export const convertRequestOf = (
  request: FetchRequest,
  template: SourceTemplate
): ConvertRequest => ({
  input: snapshotFolderOf(request.source),
  config: undefined,
  from: request.source.tool,
  only: undefined,
  write: true,
  apply: true,
  json: false,
  report: undefined,
  prefix: undefined,
  pages: template.pages,
  into: template.slug,
})

/** What a stop thrown by the fetch or the conversion said, for the line before the resume commands. */
const reasonOf = (error: unknown): string => {
  if (error instanceof CliRefusal) return [error.headline, ...(error.detail ?? [])].join('\n')
  if (error instanceof CliExit) return error.stderr ?? `It stopped with exit code ${error.code}.`
  return error instanceof Error ? error.message : String(error)
}

/**
 * Fetch, then convert, from inside the project: both resolve the data
 * directory, the config and the snapshot against the working directory, as
 * the resume commands do. Returns why it stopped, and the prefix that would
 * have let it finish when a name was taken, or `undefined` when it did not stop.
 */
const importInto = async (
  projectDir: string,
  request: FetchRequest,
  template: SourceTemplate
): Promise<{ readonly reason: string; readonly prefix?: string } | undefined> => {
  const previous = process.cwd()
  process.chdir(projectDir)
  try {
    const { fetchSnapshot } = await import('@/cli/commands/import/fetch')
    const fetched = await fetchSnapshot(request)
    if (fetched._tag === 'Stopped') {
      return { reason: `The fetch stopped: ${fetched.message}.` }
    }
    const { runConvert } = await import('@/cli/commands/import')
    await runConvert(convertRequestOf(request, template), fetched.shown)
    return undefined
  } catch (error) {
    // Swallowed on purpose: the scaffold is already written, so a stop here is
    // reported with the commands that finish the job rather than as a crash.
    const prefix = clashPrefixOf(error)
    return { reason: reasonOf(error), ...(prefix === undefined ? {} : { prefix }) }
  } finally {
    process.chdir(previous)
  }
}

/** The checks that need no write: source, token, then a template that can receive the tool's data. */
const checkSource = async (
  options: InitFromSourceOptions
): Promise<{
  readonly request: FetchRequest
  readonly template: SourceTemplate
  readonly notice: string | undefined
}> => {
  assertFromAlone(options)
  const named = fetchRequestOf(options.uri, { tokenEnv: options.tokenEnv })
  const request = { ...named, out: snapshotFolderOf(named.source) }
  // Every check the fetch makes before its first request (the address, the
  // token, the origin), run now, before the first write.
  const { fetchRunnerOf } = await import('@/cli/commands/import/fetchers')
  fetchRunnerOf(request, request.source.domains)
  const choice = chooseSourceTemplate(templateCatalog(), request.source, options.template)
  if (choice._tag === 'Refused') {
    const { headline, detail, guidance } = choice
    return refuseCommand({ headline, detail, guidance })
  }
  return { request, template: choice.template, notice: choice.notice }
}

/** Refuse when the template's config is already there, unless `--force`. */
const assertNoConfig = async (projectDir: string, forceFlag: boolean): Promise<void> => {
  const config = join(projectDir, 'app.yaml')
  if (forceFlag || !(await Bun.file(config).exists())) return
  return refuseCommand({
    headline: `${config} already exists, so nothing was written.`,
    guidance: 'Start the project in a new directory, or pass --force to overwrite its app.yaml.',
  })
}

/** Run `sovrium init <dir> --from <source>`. */
export const handleInitFromSource = async (options: InitFromSourceOptions): Promise<void> => {
  const { request, template, notice } = await checkSource(options)
  const projectDir = resolve(options.targetDir)
  await assertNoConfig(projectDir, options.forceFlag)
  // Printed once nothing can refuse the run: it says where the data is going.
  if (notice !== undefined) printStderr(notice)

  await mkdir(projectDir, { recursive: true })
  const scaffolded = await scaffoldFromTemplate(template.slug, projectDir, {
    forceFlag: options.forceFlag,
    demo: false,
  })
  const supportFiles = await scaffoldSupportFiles(
    projectDir,
    isWebFacingTemplate(template.slug),
    projectRoadFor(template.slug, false, false)
  )

  const stopped = await importInto(projectDir, request, template)
  // Last, as a bare `init` does: the commit stages what is on disk, the import included.
  if (options.gitInit) await initGitRepository(projectDir)

  if (stopped === undefined) {
    printInitSummary([...scaffolded, ...supportFiles], options.targetDir, template.slug, 'start')
    return
  }
  printStderr(stopped.reason)
  return refuseCommand({
    headline: `The project is in ${options.targetDir}, but the ${request.source.tool} data was not imported.`,
    detail: [`The ${template.slug} template was written without its demo, and is kept.`],
    guidance: [
      'Fix the cause, then finish by hand from inside the project:',
      `  cd ${shellQuote(options.targetDir)}`,
      ...resumeCommandsOf(request, template.pages, stopped.prefix).map((command) => `  ${command}`),
    ].join('\n'),
  })
}
