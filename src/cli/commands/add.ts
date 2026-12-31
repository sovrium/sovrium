/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium add [<resource>] [--list] [--json] [--dry-run]`
 *
 * Installs one optional resource (a design critic, a copy editor, a browser
 * the AI can drive) into the current project, from the catalogue in
 * `add-catalogue.ts`. None is installed by default: `sovrium add --list` says
 * what exists and when each one helps, and a person or their AI picks one.
 *
 * - An `mcp` resource is merged into `.mcp.json` (`add-mcp-json.ts`).
 * - A `skill` resource is downloaded, checked against its sha256 and written
 *   add-only into both skills folders (`add-skill-install.ts`).
 *
 * The verb never installs into the app's config: that is `sovrium library
 * add`, and a library name typed here is answered with that verb. It writes
 * only inside the project, never over a file the person wrote, and never runs
 * anything it downloaded.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { refuseCommand, stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { parseConfigFileName } from '@/domain/models/process-env/desktop'
import { printLine } from '@/infrastructure/logging/cli-output'
import {
  OPTIONAL_RESOURCES,
  closestResourceId,
  findResource,
  type McpResource,
  type OptionalResource,
  type SkillResource,
} from './add-catalogue'
import { mergeMcpServer } from './add-mcp-json'
import {
  downloadArchive,
  nodeSkillFileSystem,
  planSkillFiles,
  writeSkillFiles,
  type DownloadOutcome,
  type WriteOutcome,
} from './add-skill-install'
import { libraryEntryIdNamed } from './library/entry-named'

/** The flags `sovrium add` reads beyond the dispatcher's `--json` and `--dry-run`. */
export const addFlags = defineFlags({
  list: flag.switch('--list'),
})

const MCP_FILE = '.mcp.json'
const LIST_COMMAND = 'sovrium add --list'

// =============================================================================
// Reading the catalogue
// =============================================================================

/** The catalogue as `--list --json` prints it: one object per row, every field. */
export const renderCatalogueJson = (): string => JSON.stringify(OPTIONAL_RESOURCES, null, 2)

/** The catalogue for a person: id, name, kind and licence, then the reason, one row each. */
export const renderCatalogueText = (): string => {
  const width = Math.max(...OPTIONAL_RESOURCES.map((resource) => resource.id.length)) + 2
  return [
    'Optional resources: proposed when they help, never installed by default.',
    '',
    ...OPTIONAL_RESOURCES.flatMap((resource) => [
      `  ${resource.id.padEnd(width)}${resource.name} (${resource.kind}, ${resource.licence}, ${resource.publisher})`,
      `  ${' '.repeat(width)}${resource.reason}`,
      ...(resource.requires.length === 0
        ? []
        : [`  ${' '.repeat(width)}Needs: ${resource.requires.join(', ')}`]),
    ]),
    '',
    'Install one with `sovrium add <id>`; add --dry-run to see what it would write.',
  ].join('\n')
}

// =============================================================================
// Refusals
// =============================================================================

/** Refuse a name that is not in the catalogue: the library's verb, or the closest id. */
const refuseUnknown = async (name: string): Promise<never> => {
  const libraryId = await libraryEntryIdNamed(name)
  if (libraryId !== undefined)
    return refuseCommand({
      headline: `"${name}" is in the library, not among the optional resources: nothing was installed.`,
      guidance: `The library installs it into the app's config: run \`sovrium library add ${libraryId}\`.`,
    })
  const closest = closestResourceId(name)
  return refuseCommand({
    headline: `Sovrium knows no optional resource named "${name}": nothing was installed.`,
    guidance: `${closest === undefined ? '' : `Did you mean ${closest}? `}Run \`${LIST_COMMAND}\` to see them all.`,
  })
}

/** The project's config file, found as `sovrium start` finds it, or a refusal. */
const projectConfig = async (projectDir: string): Promise<string> => {
  const named = parseConfigFileName(process.env)
  if (named !== undefined) return basename(named)
  const { discoverDefaultConfigFile } = await lazyImportSchema()
  const discovered = await discoverDefaultConfigFile(projectDir)
  return (
    discovered ??
    refuseCommand({
      headline: 'This folder is not a Sovrium project: nothing was installed.',
      guidance:
        'Run `sovrium init` first, or run `sovrium add` from the folder that holds the app config.',
    })
  )
}

// =============================================================================
// Installing
// =============================================================================

const licenceLine = (resource: OptionalResource): string =>
  `Licence: ${resource.licence}, from ${resource.publisher} (${resource.homepage}).`

const needsLines = (resource: OptionalResource): readonly string[] =>
  resource.requires.length === 0 ? [] : [`It needs: ${resource.requires.join(', ')}.`]

/** The step after Impeccable: the records it reads, written by the design-system export. */
const nextSteps = (resource: OptionalResource, config: string): readonly string[] =>
  resource.id === 'impeccable'
    ? [
        '',
        'Impeccable reads the design records of the app. Write them with:',
        `  sovrium design-system ${config} --format design-md --output DESIGN.md`,
      ]
    : []

const installMcp = async (
  projectDir: string,
  resource: McpResource,
  dryRun: boolean
): Promise<void> => {
  const path = join(projectDir, MCP_FILE)
  const kind = await nodeSkillFileSystem.kindOf(path)
  if (kind !== undefined && kind !== 'file')
    return refuseCommand({
      headline: `${MCP_FILE} is not a plain file in this project: nothing was written.`,
      guidance: `Add the "${resource.id}" server to it by hand, or replace it with a file.`,
    })
  const current = kind === undefined ? undefined : await readFile(path, 'utf-8')
  const outcome = mergeMcpServer(current, resource.id, resource.install.server)
  if (outcome.kind === 'already-there')
    return printLine(
      `${resource.name} is already there: ${MCP_FILE} has its "${resource.id}" server.`
    )
  if (outcome.kind === 'taken')
    return refuseCommand({
      headline: `${MCP_FILE} already has a "${resource.id}" server with another entry: it is kept as you wrote it.`,
      guidance: `Remove or rename that server in ${MCP_FILE}, then run \`sovrium add ${resource.id}\` again.`,
    })
  if (outcome.kind === 'unreadable')
    return refuseCommand({
      headline: `${MCP_FILE} cannot be merged (${outcome.reason}): nothing was written.`,
      guidance: `Fix the file, or add the "${resource.id}" server to it by hand.`,
    })
  const entry = JSON.stringify(resource.install.server)
  if (dryRun)
    return printLine(
      [
        `Would add the "${resource.id}" server to ${MCP_FILE}${current === undefined ? ' (a new file)' : ''}:`,
        `  ${entry}`,
        licenceLine(resource),
        ...needsLines(resource),
        'Nothing was written (--dry-run).',
      ].join('\n')
    )
  // A new file is created exclusively; an existing one was read as a plain file just above.
  await writeFile(path, outcome.text, { flag: current === undefined ? 'wx' : 'w' })
  printLine(
    [
      `Added ${resource.name} to ${MCP_FILE}: ${entry}`,
      licenceLine(resource),
      ...needsLines(resource),
      'Restart your AI client so it starts the new server.',
    ].join('\n')
  )
}

const downloadRefusal = (resource: SkillResource, outcome: DownloadOutcome): never => {
  const { url } = resource.install
  const headline =
    outcome.kind === 'unreachable'
      ? `${resource.name} could not be downloaded from ${url} (${outcome.detail}): nothing was written.`
      : outcome.kind === 'refused'
        ? `${url} answered ${outcome.status}: nothing was written.`
        : outcome.kind === 'too-large'
          ? `${url} is larger than any release it pins: nothing was written.`
          : `The download from ${url} is not the release Sovrium pins (its sha256 is ${outcome.kind === 'checksum-mismatch' ? outcome.actual : 'unknown'}): nothing was written.`
  return refuseCommand({
    headline,
    guidance:
      outcome.kind === 'unreachable'
        ? 'Check the network, then run the command again.'
        : 'Run the command again later; if it keeps failing, report it with `sovrium report`.',
  })
}

const writeRefusal = (outcome: Exclude<WriteOutcome, { kind: 'installed' }>): never =>
  refuseCommand({
    headline:
      outcome.kind === 'kept'
        ? `These files exist with other content and are kept as they are: ${outcome.paths.join(', ')}. Nothing was written.`
        : outcome.kind === 'unsafe-path'
          ? `${outcome.path} is a link or not a folder: nothing was written outside the project.`
          : `The install stopped part-way (${outcome.kind === 'failed' ? outcome.detail : 'unknown'}); every file it wrote was removed.`,
    guidance: 'Move the files or folders named above aside, then run the command again.',
  })

const installSkill = async (
  projectDir: string,
  resource: SkillResource,
  options: { readonly dryRun: boolean; readonly config: string }
): Promise<void> => {
  const { url, sha256, folder } = resource.install
  const destinations = ['.agents/skills/', '.claude/skills/'].map((root) => `${root}${folder}/`)
  if (options.dryRun)
    return printLine(
      [
        `Would download ${resource.name} from ${url}`,
        `  and check its sha256: ${sha256}`,
        `Would write its files, adding only, into ${destinations.join(' and ')}`,
        licenceLine(resource),
        ...nextSteps(resource, options.config),
        '',
        'Nothing was written (--dry-run).',
      ].join('\n')
    )
  const download = await downloadArchive(resource.install)
  if (download.kind !== 'downloaded') return downloadRefusal(resource, download)
  const plan = planSkillFiles(download.bytes, resource.install)
  if (plan.kind === 'bad-archive')
    return refuseCommand({
      headline: `The archive at ${url} cannot be installed (${plan.reason}): nothing was written.`,
      guidance: 'Report it with `sovrium report`.',
    })
  const written = await writeSkillFiles(projectDir, folder, plan.files, nodeSkillFileSystem)
  if (written.kind === 'already-there')
    return printLine(`${resource.name} is already there, in ${destinations.join(' and ')}.`)
  if (written.kind !== 'installed') return writeRefusal(written)
  printLine(
    [
      `Added ${resource.name} (${written.written.length} files) to ${destinations.join(' and ')}.`,
      licenceLine(resource),
      ...nextSteps(resource, options.config),
    ].join('\n')
  )
}

// =============================================================================
// The verb
// =============================================================================

/** Handle `sovrium add`. */
export const handleAddCommand = async (options: {
  readonly name: string | undefined
  readonly list: boolean
  readonly json: boolean
  readonly dryRun: boolean
  readonly projectDir: string
}): Promise<void> => {
  if (options.list || options.name === undefined)
    return printLine(options.json ? renderCatalogueJson() : renderCatalogueText())
  const resource = findResource(options.name) ?? (await refuseUnknown(options.name))
  const config = await projectConfig(options.projectDir)
  if (resource.kind === 'mcp') return installMcp(options.projectDir, resource, options.dryRun)
  return installSkill(options.projectDir, resource, { dryRun: options.dryRun, config })
}

/** `sovrium add`, as the dispatcher runs it. */
export const addCommand = withFlagsAsync(addFlags, ({ flags, positionalArgs, json, dryRun }) => {
  if ((positionalArgs?.length ?? 0) > 1)
    return Promise.resolve(
      stopCommand(2, 'Usage: sovrium add [<resource>] [--list] [--json] [--dry-run]')
    )
  return handleAddCommand({
    name: positionalArgs?.[0],
    list: flags.list,
    json: json === true,
    dryRun: dryRun === true,
    projectDir: resolve(process.cwd()),
  })
})
