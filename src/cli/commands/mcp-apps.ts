/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium mcp --apps <file>`: ONE stdio server for every app in "Your apps".
 *
 * The person's AI tool holds one entry, and that one process reaches each app
 * the desktop app lists, one app per call. It serves `sovrium_apps` and the
 * edit operations as `sovrium_<operation>`, each naming its app in an optional
 * `app` argument (`config-mcp-apps-tools.ts`); never a whole-file tool, never a
 * tool named after an app, never a per-app prompt.
 *
 * `--app <id>` beside the list serves ONE app's window: the same operations,
 * with no `app` argument and no `sovrium_apps`, every call going to the listed
 * app with that id (an `app` sent anyway is passed over). The list still says
 * where the app is, so an id it no longer holds is refused, nothing written.
 *
 * ─── ONE JAIL PER CALL, AND NOTHING SHARED BETWEEN CALLS ────────────────────
 *
 * The one-project form anchors its folder into `process.env.SOVRIUM_PROJECT_DIR`
 * once per process. This form never does: each call resolves its app, then
 * hands the guarded writer that app's folder AND an environment of its own (its
 * jail, data directory, history, lock and status files, all inside that folder),
 * built for the call and dropped with it. The process environment is read,
 * never written, so two calls for two apps cannot see each other's folder,
 * whatever the order or interleaving.
 *
 * Every rule `sovrium mcp` keeps holds here too: stdout carries JSON-RPC and
 * nothing else, the operations exist only with `MCP_CONFIG_WRITE=1`, and the
 * transport is stdio alone (no HTTP instance serves a list).
 */

import { resolve } from 'node:path'
import { Server } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { readOffset } from '@/application/use-cases/config/config-mcp-answers'
import {
  APPS_TOOL_NAME,
  appsFormOperationNamed,
  compileAppsFormTools,
  compileWindowFormTools,
} from '@/application/use-cases/config/config-mcp-apps-tools'
import {
  fitOperationResult,
  type ToolCandidate,
  type UnservedToolContext,
} from '@/application/use-cases/config/config-mcp-operation-answers'
import { refuseCommand } from '@/cli/runtime/run-command'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { windowList } from '@/domain/kernel/format/answer-window'
import {
  chooseApp,
  chooseWindowApp,
  type AppChoice,
  type ByHandEditOperationName,
  type EditOperationResult,
  type SovriumAppsAnswer,
} from '@/domain/models/api/config'
import { parseMcpConfigWrite } from '@/domain/models/process-env/mcp'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { readServedApps, type ServedApp } from './mcp-apps-list'
import { writeContextOf } from './mcp-apps-write-context'
import { runByHandOperationIn, runOperationIn } from './mcp-config-write-operations'
import {
  DrainingStdioTransport,
  ToolCallQueue,
  toolResult,
  unservedToolResult,
  type StdioToolResult,
} from './mcp-transport'
import { getCurrentVersion } from './update'
import type { PersonsConsent } from './mcp-config-write-hold'

/** Options of the several-apps form. */
export interface McpAppsCommandOptions {
  /** `--apps <file>`: the list of apps the desktop app keeps. */
  readonly listPath?: string | undefined
  /** `--app <id>`: the one listed app a window serves. */
  readonly appId?: string | undefined
  /** `--project <dir>`, which this form refuses beside `--apps`. */
  readonly projectDir?: string | undefined
}

const textResult = (payload: unknown, isError = false): StdioToolResult =>
  toolResult(payload, isError)

const refused = (
  reason: Extract<EditOperationResult, { status: 'refused' }>['reason'],
  summary: string,
  suggestions?: ReadonlyArray<string>
): EditOperationResult => ({
  status: 'refused',
  reason,
  summary,
  ...(suggestions === undefined ? {} : { suggestions }),
})

/**
 * `sovrium_apps`: every listed app, by id, business name and folder name; never
 * a path. A long list comes in parts, each carrying `partial`.
 */
const answerApps = async (
  listPath: string,
  args: Readonly<Record<string, unknown>>
): Promise<StdioToolResult> => {
  const served = await readServedApps(listPath)
  if (served.kind === 'unreadable') {
    const answer: SovriumAppsAnswer = {
      apps: [],
      summary: 'The list of your apps could not be read. Open Sovrium, then ask again.',
    }
    return textResult(answer)
  }
  return textResult(
    windowList({
      items: served.apps.map((app) => app.listed),
      offset: readOffset(args),
      build: (apps, partial) => ({ apps, ...(partial === undefined ? {} : { partial }) }),
      nextArgs: (offset) => ({ offset }),
      how: 'The apps come in parts: call again with partial.next for the following ones.',
    })
  )
}

/** The operation's own arguments: `app` chose the app and is not one of them. */
const withoutApp = (args: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'app'))

/** The configuration an operation may change in `app`, or why it takes none. */
const editableConfig = (
  app: Readonly<ServedApp>
): { readonly configPath: string } | { readonly refusal: EditOperationResult } => {
  const { configPath } = app
  if (configPath === undefined)
    return {
      refusal: refused(
        'missing-prerequisite',
        `${app.listed.name} has no configuration to change.`
      ),
    }
  if (detectFormat(configPath) === 'typescript')
    return {
      refusal: refused(
        'not-allowed-here',
        `${app.listed.name} is written as code, which these operations never change. Nothing was changed.`
      ),
    }
  return { configPath }
}

/** Run `operation` in the one app it names, confined to that app's folder. */
const runInApp = async (
  app: Readonly<ServedApp>,
  operation: string,
  args: Readonly<Record<string, unknown>>,
  consent: PersonsConsent = {}
): Promise<EditOperationResult> => {
  const config = editableConfig(app)
  if ('refusal' in config) return config.refusal
  return runOperationIn(
    { ...writeContextOf(app, config.configPath), ...consent },
    operation,
    withoutApp(args)
  )
}

/**
 * Run a by-hand operation (`set_brand`, the desktop's Rename) in the window's app,
 * under the same refusals and guarded writer as the operations its AI is served.
 */
export const runByHandInApp = async (
  app: Readonly<ServedApp>,
  operation: ByHandEditOperationName,
  args: Readonly<Record<string, unknown>>,
  { keepTaken }: Pick<PersonsConsent, 'keepTaken'> = {}
): Promise<EditOperationResult> => {
  const config = editableConfig(app)
  if ('refusal' in config) return config.refusal
  return runByHandOperationIn(
    { ...writeContextOf(app, config.configPath), keepTaken },
    operation,
    args
  )
}

/**
 * Run the operation a window's served tool stands for in the listed app with
 * `appId`, read again from the list for this call: the one door the desktop
 * builder (`sovrium assist`) changes its app through, so the jail, the app's
 * resolution and the refusal of an id the list no longer holds are this form's.
 */
export const runWindowOperation = async (
  window: { readonly listPath: string; readonly appId: string },
  served: string,
  args: Readonly<Record<string, unknown>>,
  consent: PersonsConsent = {}
): Promise<EditOperationResult> => {
  const { listPath, appId } = window
  const operation = appsFormOperationNamed(served)
  if (operation === undefined)
    return refused('invalid-arguments', `There is no operation called "${served}".`)
  const listed = await readServedApps(listPath)
  const apps = listed.kind === 'listed' ? listed.apps : []
  const choice = chooseWindowApp(
    apps.map((app) => app.listed),
    appId
  )
  if (choice.kind === 'refused') return refused(choice.reason, choice.summary, choice.suggestions)
  const app = apps.find((candidate) => candidate.listed.id === choice.app.id)
  if (app === undefined) return refused('unknown-name', 'That app is not listed.')
  return runInApp(app, operation, args, consent)
}

/** Run `operation` in the app `choose` picks from the list, read again for this call. */
const answerInChosenApp = async (
  listPath: string,
  choose: (apps: ReadonlyArray<ServedApp['listed']>) => AppChoice,
  operation: string,
  args: Readonly<Record<string, unknown>>
): Promise<StdioToolResult> => {
  const served = await readServedApps(listPath)
  const apps = served.kind === 'listed' ? served.apps : []
  const choice = choose(apps.map((app) => app.listed))
  if (choice.kind === 'refused')
    return textResult(refused(choice.reason, choice.summary, choice.suggestions), true)
  const app = apps.find((candidate) => candidate.listed.id === choice.app.id)
  if (app === undefined) return textResult(refused('unknown-name', 'That app is not listed.'), true)
  const result = await runInApp(app, operation, args)
  return textResult(fitOperationResult(result), result.status === 'refused')
}

/**
 * One operation call in the several-apps form: `app` chooses the app; sent as
 * nothing (`null`) or blank text, it names none.
 */
const answerOperation = async (
  listPath: string,
  operation: string,
  args: Readonly<Record<string, unknown>>
): Promise<StdioToolResult> => {
  const requested = args['app']
  if (requested !== undefined && requested !== null && typeof requested !== 'string')
    return textResult(
      refused('invalid-arguments', 'app is the name or the id of one app, as text.'),
      true
    )
  return answerInChosenApp(listPath, (apps) => chooseApp(apps, requested), operation, args)
}

/** The tools one connection serves: the several-apps form's, or one window's. */
const toolsFor = (
  appId: string | undefined,
  writeEnabled: boolean
): ReturnType<typeof compileAppsFormTools> =>
  appId === undefined
    ? compileAppsFormTools({ writeEnabled })
    : compileWindowFormTools({ writeEnabled })

/** This form's tools by name and by the part after `sovrium_`. */
const appsCandidates = (
  appId: string | undefined,
  writeEnabled: boolean
): ReadonlyArray<ToolCandidate> =>
  toolsFor(appId, writeEnabled).map((tool) => ({
    name: tool.name,
    suffix: tool.name.slice(tool.name.indexOf('_') + 1),
  }))

/** What a call to a tool this form does not serve is answered against. */
const appsUnservedContext = (
  appId: string | undefined,
  writeEnabled: boolean
): UnservedToolContext => {
  const served = appsCandidates(appId, writeEnabled)
  return {
    served,
    withheld: appsCandidates(appId, true).filter(
      (tool) => !served.some((listed) => listed.name === tool.name)
    ),
  }
}

/** Where one connection's calls go: every listed app, or one window's app. */
interface AppsServing {
  readonly listPath: string
  readonly appId: string | undefined
  readonly writeEnabled: boolean
}

/** Answer one call to a tool of this connection. */
const answerCall = async (
  serving: AppsServing,
  name: string,
  args: Readonly<Record<string, unknown>>,
  unserved: UnservedToolContext
): Promise<StdioToolResult> => {
  const { listPath, appId, writeEnabled } = serving
  const operation = writeEnabled ? appsFormOperationNamed(name) : undefined
  if (appId === undefined && name === APPS_TOOL_NAME) return answerApps(listPath, args)
  if (operation === undefined) return unservedToolResult(name, unserved)
  if (appId === undefined) return answerOperation(listPath, operation, args)
  return answerInChosenApp(listPath, (apps) => chooseWindowApp(apps, appId), operation, args)
}

/** The MCP instance of one connection, over the list at `listPath`. */
const buildAppsServer = (serving: AppsServing, version: string): Server => {
  const server = new Server(
    { name: 'sovrium', version },
    { capabilities: { tools: { listChanged: false } } }
  )
  // Fixed for the life of the process: nothing about the apps is in it.
  const tools = toolsFor(serving.appId, serving.writeEnabled)
  const unserved = appsUnservedContext(serving.appId, serving.writeEnabled)
  const queue = new ToolCallQueue()
  server.setRequestHandler('tools/list', async () => ({ tools }) as never)
  server.setRequestHandler('tools/call', async (request) => {
    const { params } = request as {
      readonly params?: { readonly name?: unknown; readonly arguments?: unknown }
    }
    const name = typeof params?.name === 'string' ? params.name : ''
    const args =
      typeof params?.arguments === 'object' &&
      params.arguments !== null &&
      !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {}
    return queue.run(async () => answerCall(serving, name, args, unserved)) as never
  })
  return server
}

/**
 * Handle `sovrium mcp --apps <file>`: serve every listed app over stdin/stdout
 * until the client closes the pipe.
 */
export const handleMcpAppsCommand = async (options: McpAppsCommandOptions): Promise<void> => {
  if (options.listPath === undefined)
    return refuseCommand({
      headline: '`sovrium mcp --app <id>` needs `--apps <file>`, so nothing was served.',
      guidance:
        'Pass `--apps <file> --app <id>` to serve the one listed app with that id, or `--apps <file>` alone to serve every app the list names.',
    })
  if (options.projectDir !== undefined)
    refuseCommand({
      headline: '`sovrium mcp` takes `--apps` or `--project`, not both, so nothing was served.',
      guidance:
        'Pass `--apps <file>` to serve every app the list names, or `--project <dir>` to serve one folder.',
    })
  const listPath = resolve(options.listPath)
  const writeEnabled = parseMcpConfigWrite(process.env)
  const { appId } = options
  printStderr(
    (appId === undefined
      ? `[mcp] Serving the apps listed in ${listPath}`
      : `[mcp] Serving the app ${appId} listed in ${listPath}`) +
      (writeEnabled ? ', with the edit operations (MCP_CONFIG_WRITE=1).' : ', read-only.')
  )
  const version = await getCurrentVersion()
  const transport = new DrainingStdioTransport()
  const handle = serveStdio(() => buildAppsServer({ listPath, appId, writeEnabled }, version), {
    legacy: 'serve',
    transport,
    onerror: (error) => printStderr(`[mcp] ${error.message}`),
  })
  return transport.whenDrained.then(async () => handle.close())
}
