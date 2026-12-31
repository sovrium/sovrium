/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A live stdio session with `sovrium mcp --project <dir>`, the surface every
 * outside AI client edits an app through (ADR-036, ADR-092 D2).
 *
 * The harness talks to the REAL verb rather than calling its modules in
 * process, for two reasons: the tool list and descriptions a model reads are
 * exactly what Claude Desktop or a local model's client would read (their
 * bytes are part of the token bill being measured), and the typed operations
 * of ADR-092 D4 appear here as the verb serves them (`eval-tools.ts` chooses
 * which the model is offered).
 *
 * One request at a time, matched by JSON-RPC id. stderr is drained into a
 * bounded tail (an undrained pipe deadlocks the child at 64 KB) and quoted
 * when a request fails.
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import {
  start,
  type CommandService,
  type CommandSpawnError,
} from '../../lib/effect/command-service'
import type * as Scope from 'effect/Scope'

export class McpSessionError extends Data.TaggedError('McpSessionError')<{
  readonly message: string
}> {}

/** One tool as `tools/list` returned it. */
export interface McpTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
}

/** What a `tools/call` returned, flattened to its text. */
export interface McpToolResult {
  readonly text: string
  readonly isError: boolean
}

export interface McpSession {
  readonly listTools: Effect.Effect<ReadonlyArray<McpTool>, McpSessionError>
  /** A prompt's text, or `undefined` when the server does not offer it. */
  readonly getPrompt: (name: string) => Effect.Effect<string | undefined, McpSessionError>
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, unknown>>
  ) => Effect.Effect<McpToolResult, McpSessionError>
  /** Every stdout line that was not JSON: the stdio binding forbids any, so non-empty is a finding. */
  readonly protocolViolations: () => ReadonlyArray<string>
}

export interface McpSessionOptions {
  /** The repository root: the CLI is `bun run src/cli/index.ts` from here. */
  readonly repoRoot: string
  readonly projectDir: string
  /**
   * The list file of the several-apps form: when given, the verb is started as
   * `sovrium mcp --apps <list>` (the forms the desktop app gives a person,
   * `eval-tools.ts`) instead of `--project <projectDir>`.
   */
  readonly appsList?: string
  /** With {@link appsList}: `--app <id>`, the one listed app a window serves. */
  readonly app?: string
  /** Per-request deadline. */
  readonly requestTimeoutMs?: number
  /**
   * The database the app runs on, as `DATABASE_URL`: the one the operations
   * count records in (`countAppRecords`), so their guards read the data probe's
   * seeded rows (`eval-data-probe.ts`). Without it the verb inherits whatever
   * this process has, which is never the probe's.
   */
  readonly databaseUrl?: string
}

const STDERR_TAIL_BYTES = 4096

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** Line-split a byte stream into JSON objects; a non-JSON line is kept as a protocol violation. */
const readLines = async (
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void
): Promise<void> => {
  const decoder = new TextDecoder()
  const reader = stream.getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line.length > 0) onLine(line)
      newline = buffer.indexOf('\n')
    }
  }
}

const drainTail = async (stream: ReadableStream<Uint8Array>, tail: { text: string }) => {
  const decoder = new TextDecoder()
  const reader = stream.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    tail.text = (tail.text + decoder.decode(value, { stream: true })).slice(-STDERR_TAIL_BYTES)
  }
}

/**
 * This process's environment minus every provider key: the verb needs none,
 * and a key that never enters the child cannot leak through it.
 */
export const childEnv = (): Record<string, string> =>
  Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || /_API_KEY$|_TOKEN$/u.test(name) ? [] : [[name, value]]
    )
  )

const textOf = (result: Readonly<Record<string, unknown>>): string => {
  const { content } = result
  return Array.isArray(content)
    ? content
        .map((part: unknown) => asRecord(part))
        .flatMap((part) => (typeof part['text'] === 'string' ? [part['text']] : []))
        .join('\n')
    : JSON.stringify(result)
}

/**
 * The verb's arguments: the one-project form; the several-apps form when a
 * list is given; the window's form when an app of that list is named too.
 */
export const mcpArgv = (options: McpSessionOptions): ReadonlyArray<string> => [
  'bun',
  'run',
  'src/cli/index.ts',
  'mcp',
  ...(options.appsList === undefined
    ? ['--project', options.projectDir]
    : ['--apps', options.appsList, ...(options.app === undefined ? [] : ['--app', options.app])]),
]

/**
 * Start the verb with the config write tools on, handshake, and hand back the
 * session. The child lives as long as the enclosing scope.
 */
export const openMcpSession = (
  options: McpSessionOptions
): Effect.Effect<McpSession, CommandSpawnError | McpSessionError, CommandService | Scope.Scope> =>
  Effect.gen(function* () {
    const child = yield* start(mcpArgv(options), {
      cwd: options.repoRoot,
      env: {
        ...childEnv(),
        MCP_CONFIG_WRITE: '1',
        ...(options.databaseUrl === undefined ? {} : { DATABASE_URL: options.databaseUrl }),
      },
      inherit: false,
      stdinPipe: true,
    })
    const { stdin, stdout, stderr } = child
    if (typeof stdin !== 'object' || typeof stdout !== 'object' || typeof stderr !== 'object') {
      return yield* new McpSessionError({ message: 'the mcp child has no stdio pipes' })
    }
    const timeoutMs = options.requestTimeoutMs ?? 30_000
    const tail = { text: '' }
    const pending = new Map<number, (message: Readonly<Record<string, unknown>>) => void>()
    const violations: string[] = []
    void drainTail(stderr, tail)
    void readLines(stdout, (line) => {
      try {
        const message = asRecord(JSON.parse(line) as unknown)
        const { id } = message
        if (typeof id === 'number') pending.get(id)?.(message)
      } catch {
        violations.push(line)
      }
    })

    let nextId = 0
    const request = (
      method: string,
      params: Readonly<Record<string, unknown>>
    ): Effect.Effect<Readonly<Record<string, unknown>>, McpSessionError> =>
      Effect.tryPromise({
        try: () =>
          new Promise<Readonly<Record<string, unknown>>>((resolve, reject) => {
            nextId += 1
            const id = nextId
            const timer = setTimeout(() => {
              pending.delete(id)
              reject(new Error(`${method} got no answer in ${String(timeoutMs)} ms`))
            }, timeoutMs)
            pending.set(id, (message) => {
              clearTimeout(timer)
              pending.delete(id)
              resolve(message)
            })
            stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
            stdin.flush()
          }),
        catch: (error) =>
          new McpSessionError({
            message: `${error instanceof Error ? error.message : String(error)}; mcp stderr tail: ${tail.text}`,
          }),
      })

    const resultOf = (method: string, params: Readonly<Record<string, unknown>> = {}) =>
      Effect.flatMap(request(method, params), (message) =>
        message['error'] === undefined
          ? Effect.succeed(asRecord(message['result']))
          : Effect.fail(
              new McpSessionError({
                message: `${method}: ${JSON.stringify(message['error'])}`,
              })
            )
      )

    yield* resultOf('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'sovrium-model-evals', version: '1' },
    })
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)

    return {
      listTools: Effect.map(resultOf('tools/list'), (result) =>
        (Array.isArray(result['tools']) ? result['tools'] : []).map((tool: unknown) => {
          const record = asRecord(tool)
          return {
            name: String(record['name']),
            description: typeof record['description'] === 'string' ? record['description'] : '',
            inputSchema: asRecord(record['inputSchema']),
          }
        })
      ),
      getPrompt: (name) =>
        request('prompts/get', { name }).pipe(
          Effect.map((message) => {
            if (message['error'] !== undefined) return undefined
            const { messages } = asRecord(message['result'])
            return Array.isArray(messages)
              ? messages
                  .map((entry: unknown) => asRecord(asRecord(entry)['content'])['text'])
                  .filter((text): text is string => typeof text === 'string')
                  .join('\n\n')
              : undefined
          })
        ),
      callTool: (name, args) =>
        Effect.map(request('tools/call', { name, arguments: args }), (message) => {
          if (message['error'] !== undefined) {
            return { text: JSON.stringify(message['error']), isError: true }
          }
          const result = asRecord(message['result'])
          return { text: textOf(result), isError: result['isError'] === true }
        }),
      protocolViolations: () => [...violations],
    } satisfies McpSession
  })
