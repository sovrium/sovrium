/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium op` — change an app through one typed edit operation.
 *
 * `sovrium op --list` prints every operation with its description and the
 * JSON Schema of its arguments: the same listing the stdio MCP server serves as
 * its `{app}_<operation>` tools. `sovrium op <operation> --json '<arguments>'
 * [--project <dir>]` runs one, against the app in that directory (the current
 * one by default), and prints exactly one result object on stdout: exit 0 when
 * it is `done` or `found`, 1 otherwise.
 *
 * The operations exist on this command and on the stdio MCP server only,
 * never over HTTP (ADR-041): the operation table is
 * `src/domain/models/api/config/edit-operations.ts`, the program is the
 * `run-edit-operation` use-case, and every write goes through the guarded
 * writer of `_config_write_file`.
 */

import { join, resolve } from 'node:path'
import { listEditOperations } from '@/application/use-cases/config/config-mcp-tools'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { parseJsonWithoutPrototypeKeys } from '@/domain/kernel/format/json-text'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config/edit-operations'
import { parseConfigFileName, parseProjectDirJail } from '@/domain/models/process-env/desktop'
import {
  reserveStdoutForDesktopFrames,
  writeDesktopFrame,
} from '@/infrastructure/logging/log-format'
import { graphEnvOf, loadConfigGraph } from './mcp-config-graph'
import { runOperationIn } from './mcp-config-write-operations'
import type { EditOperationResult } from '@/domain/models/api/config'

/** The flags `sovrium op` reads. */
export const opFlags = defineFlags({
  list: flag.switch('--list'),
  json: flag.value('--json'),
  project: flag.value('--project'),
})

const USAGE =
  `Usage: sovrium op <operation> --json '<arguments>' [--project <dir>], or sovrium op --list. ` +
  `The operations: ${CORE_EDIT_OPERATIONS.map((operation) => operation.name).join(', ')}.`

/** The one line this command answers on stdout; whatever the engine logs goes to stderr. */
const printAnswer = (answered: unknown): void => writeDesktopFrame(`${JSON.stringify(answered)}\n`)

/** Print one result, and end with the exit code its status carries. */
const answer = (result: EditOperationResult): void => {
  printAnswer(result)
  if (result.status !== 'done' && result.status !== 'found') stopCommand(1)
}

const refusedWith = (summary: string): EditOperationResult => ({
  status: 'refused',
  reason: 'invalid-arguments',
  summary,
})

/** The config of the project directory, found as `sovrium start` finds it. */
const findConfig = async (projectDir: string): Promise<string | undefined> => {
  const named = parseConfigFileName(process.env)
  if (named !== undefined) return resolve(projectDir, named)
  const { discoverDefaultConfigFile } = await lazyImportSchema()
  const discovered = await discoverDefaultConfigFile(projectDir)
  return discovered === undefined ? undefined : join(projectDir, discovered)
}

/** The app's name, as written, for the writer's context. */
const appNameOf = async (
  project: Readonly<{ configPath: string; readsBeyondProject?: true }>
): Promise<string> => {
  const parsed = await loadConfigGraph(project.configPath, undefined, graphEnvOf(project))
    .then((graph) => graph.parsed)
    .catch(() => undefined)
  const named = (parsed as { readonly name?: unknown } | undefined)?.name
  return typeof named === 'string' && named !== '' ? named : 'sovrium'
}

/** Parse `--json`, or `undefined` when it is not one JSON value or carries a `__proto__` key. */
const parseArguments = (json: string | undefined): unknown =>
  json === undefined ? {} : parseJsonWithoutPrototypeKeys(json)

/** Handle `sovrium op`. */
export const handleOpCommand = async (options: {
  readonly operation: string | undefined
  readonly list: boolean
  readonly json: string | undefined
  readonly project: string | undefined
}): Promise<void> => {
  reserveStdoutForDesktopFrames()
  if (options.list) {
    printAnswer(listEditOperations())
    return
  }
  if (options.operation === undefined) return stopCommand(2, USAGE)
  const args = parseArguments(options.json)
  if (args === undefined)
    return answer(
      refusedWith('The arguments are not JSON. Send one object, for example {"query": "invoices"}.')
    )
  const projectDir = resolve(options.project ?? process.cwd())
  // Every write stays in the folder named here. A `$ref` may lead out of it only where the app
  // itself follows one: when nobody declared the folder a boundary, as the desktop app does.
  const isDeclared = parseProjectDirJail(process.env) !== undefined
  process.env['SOVRIUM_PROJECT_DIR'] = projectDir
  const configPath = await findConfig(projectDir)
  if (configPath === undefined)
    return answer({
      status: 'refused',
      reason: 'not-allowed-here',
      summary:
        'No app was found in this folder. Name the folder that holds the app with --project.',
    })
  const project = {
    projectDir,
    configPath,
    ...(isDeclared ? {} : { readsBeyondProject: true as const }),
  }
  const appName = await appNameOf(project)
  return answer(await runOperationIn({ appName, ...project }, options.operation, args))
}

/** `sovrium op`, as the dispatcher runs it. */
export const opCommand = withFlagsAsync(opFlags, ({ flags, positionalArgs }) =>
  handleOpCommand({
    operation: positionalArgs?.[0],
    list: flags.list,
    json: flags.json,
    project: flags.project,
  })
)
