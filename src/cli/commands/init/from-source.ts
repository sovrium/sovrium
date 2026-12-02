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
 *    variable is set, and a catalogued template lists the tool in `importFrom`;
 * 2. that template is scaffolded without its demo, with the support files;
 * 3. the source is fetched, read-only, into `<dir>/.sovrium/import/<scheme>/`;
 * 4. the snapshot is converted with `--write --apply`, plus `--pages` for a
 *    template built on the tables-base archetype.
 *
 * A failure at 3 or 4 keeps the scaffold, exits 1 and prints the two commands
 * that finish the job by hand from inside the project.
 */

import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  CONNECTION_URL_TOOLS,
  INIT_SNAPSHOT_ROOT,
  fetchRequestOf,
  type ConvertRequest,
  type FetchRequest,
} from '@/cli/commands/import/request'
import { scaffoldSupportFiles } from '@/cli/commands/init'
import { designRecordsRoadFor } from '@/cli/commands/init/design-records'
import {
  isWebFacingTemplate,
  scaffoldFromTemplate,
  templateCatalog,
} from '@/cli/commands/init/from-template'
import { initGitRepository } from '@/cli/commands/init/git'
import { printInitSummary } from '@/cli/commands/init/init-summary'
import { templateForImportTool, type TemplateCatalog } from '@/cli/commands/templates-catalog'
import { shellQuote } from '@/cli/runtime/next-steps'
import { CliExit, CliRefusal, refuseCommand } from '@/cli/runtime/run-command'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { ImportFetchSource, ImportSourceTool } from '@/domain/models/import/import-source'

/** What `init.ts` hands over when `--from` is on the command line. */
export interface InitFromSourceOptions {
  readonly uri: string
  readonly targetDir: string
  readonly tokenEnv?: string | undefined
  readonly forceFlag: boolean
  readonly gitInit: boolean
  /** The flags `--from` is refused beside; each is checked before anything is read. */
  readonly templateName?: string | undefined
  readonly fromUrl?: string | undefined
  readonly fromBundle?: string | undefined
  readonly typescript?: boolean
  readonly noDemo?: boolean
}

/** The flags that choose a project's starting config another way, as `--from` sees them. */
export const conflictingFlagOf = (options: InitFromSourceOptions): string | undefined => {
  const conflicts: readonly (readonly [string, boolean])[] = [
    ['--template', options.templateName !== undefined],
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
  return refuseCommand({
    headline: `Cannot combine --from with ${conflicting}.`,
    detail:
      conflicting === '--no-demo'
        ? ['--from always leaves the template’s demo out, so --no-demo has nothing to add.']
        : [
            '--from chooses the template from the tool it names, and scaffolds its app.yaml;',
            `${conflicting} chooses the starting config another way, and only one can win.`,
          ],
    guidance:
      conflicting === '--no-demo'
        ? `Drop --no-demo:\n  sovrium init <dir> --from ${options.uri}`
        : `Pick one: start from your data with --from, or scaffold with ${conflicting}.`,
  })
}

/** Where the snapshot is kept, relative to the project: one folder per scheme. */
export const snapshotFolderOf = (source: ImportFetchSource): string =>
  `${INIT_SNAPSHOT_ROOT}/${source.scheme}`

/** The template an import lands in, and whether it gets a page per imported table. */
export interface SourceTemplate {
  readonly slug: string
  readonly pages: boolean
}

/** The template a tool's data lands in, from the catalogue alone; `undefined` when none is built. */
export const sourceTemplateOf = (
  catalog: TemplateCatalog,
  tool: ImportSourceTool
): SourceTemplate | undefined => {
  const slug = templateForImportTool(catalog, tool)
  return slug === undefined
    ? undefined
    : { slug, pages: catalog[slug]?.archetype === 'tables-base' }
}

/**
 * The two commands that finish the job by hand, from inside the project: the
 * fetch into the folder this run used, then the conversion `init` was about to
 * run. A variable other than the source's default is named again; a database
 * source's URI already names its variable.
 */
export const resumeCommandsOf = (request: FetchRequest, pages: boolean): readonly string[] => {
  const folder = snapshotFolderOf(request.source)
  const tokenEnv =
    request.tokenEnv === request.source.tokenEnv || CONNECTION_URL_TOOLS.has(request.source.tool)
      ? ''
      : ` --token-env ${request.tokenEnv}`
  return [
    `sovrium import fetch ${request.uri} --out ${folder}${tokenEnv}`,
    `sovrium import ${folder} --write --apply${pages ? ' --pages' : ''}`,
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
 * the resume commands do. Returns why it stopped, or `undefined` when it did not.
 */
const importInto = async (
  projectDir: string,
  request: FetchRequest,
  template: SourceTemplate
): Promise<string | undefined> => {
  const previous = process.cwd()
  process.chdir(projectDir)
  try {
    const { fetchSnapshot } = await import('@/cli/commands/import/fetch')
    const fetched = await fetchSnapshot(request)
    if (fetched._tag === 'Stopped') return `The fetch stopped: ${fetched.message}.`
    const { runConvert } = await import('@/cli/commands/import')
    await runConvert(convertRequestOf(request, template), fetched.shown)
    return undefined
  } catch (error) {
    // Swallowed on purpose: the scaffold is already written, so a stop here is
    // reported with the commands that finish the job rather than as a crash.
    return reasonOf(error)
  } finally {
    process.chdir(previous)
  }
}

/** The checks that need no write: source, token, then a template built for the tool. */
const checkSource = async (
  options: InitFromSourceOptions
): Promise<{ readonly request: FetchRequest; readonly template: SourceTemplate }> => {
  assertFromAlone(options)
  const named = fetchRequestOf(options.uri, { tokenEnv: options.tokenEnv })
  const request = { ...named, out: snapshotFolderOf(named.source) }
  // Every check the fetch makes before its first request (the address, the
  // token, the origin), run now, before the first write.
  const { fetchRunnerOf } = await import('@/cli/commands/import/fetchers')
  fetchRunnerOf(request, request.source.domains)
  const template = sourceTemplateOf(templateCatalog(), request.source.tool)
  if (template !== undefined) return { request, template }
  return refuseCommand({
    headline: `No template is built for ${request.source.tool} yet, so nothing was written.`,
    detail: ['The template --from uses is the one whose catalogue entry lists the tool.'],
    guidance:
      'Start from any template, then bring the data in from inside the project:\n' +
      `  sovrium init ${shellQuote(options.targetDir)} --template <name>\n` +
      `  sovrium import fetch ${request.uri}`,
  })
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
  const { request, template } = await checkSource(options)
  const projectDir = resolve(options.targetDir)
  await assertNoConfig(projectDir, options.forceFlag)

  await mkdir(projectDir, { recursive: true })
  const scaffolded = await scaffoldFromTemplate(template.slug, projectDir, {
    forceFlag: options.forceFlag,
    demo: false,
  })
  const supportFiles = await scaffoldSupportFiles(
    projectDir,
    isWebFacingTemplate(template.slug),
    designRecordsRoadFor(template.slug, false)
  )

  const stopped = await importInto(projectDir, request, template)
  // Last, as a bare `init` does: the commit stages what is on disk, the import included.
  if (options.gitInit) await initGitRepository(projectDir)

  if (stopped === undefined) {
    printInitSummary([...scaffolded, ...supportFiles], options.targetDir, template.slug, 'start')
    return
  }
  printStderr(stopped)
  return refuseCommand({
    headline: `The project is in ${options.targetDir}, but the ${request.source.tool} data was not imported.`,
    detail: [`The ${template.slug} template was written without its demo, and is kept.`],
    guidance: [
      'Fix the cause, then finish by hand from inside the project:',
      `  cd ${shellQuote(options.targetDir)}`,
      ...resumeCommandsOf(request, template.pages).map((command) => `  ${command}`),
    ].join('\n'),
  })
}
