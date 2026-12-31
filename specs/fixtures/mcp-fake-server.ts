/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A fake external MCP server, for specs where Sovrium is the MCP CLIENT.
 *
 * It speaks the Streamable HTTP transport (MCP revision 2025-06-18) on one
 * endpoint, `POST /mcp`, and answers the three requests a tool-calling client
 * needs — `initialize`, `tools/list`, `tools/call` — plus the
 * `notifications/initialized` notification (202, no body). Every request it
 * receives is RECORDED with its headers, so a spec asserts what actually
 * crossed the wire rather than what a route claims to have done.
 *
 * Why a real server and not a seeded catalogue: a client that never dials the
 * server, advertises a hard-coded tool list and lets the model answer in prose
 * passes every assertion made only on the HTTP envelope it returns. Only a
 * recorded `tools/call` proves the call happened.
 *
 * Server-to-client requests (elicitation): a tool declaring `elicit` does not
 * answer its `tools/call` at once. It answers `200 text/event-stream` and sends,
 * as the first SSE event of that stream, a JSON-RPC `elicitation/create`
 * REQUEST (form mode: `mode`, `message`, `requestedSchema`) with an id of its
 * own (`elicit-<n>`). The stream then stays open until the client POSTs the
 * JSON-RPC RESPONSE carrying that id to `/mcp` (answered `202`, no body) — a
 * `result` of `{ action, content? }` or an `error` — and only then does the
 * stream carry the `tools/call` result, built by `result(args, answer)`, and
 * close. With no answer within `elicitTimeoutMs` the tool answers with
 * `answer` undefined. This is the shape the Streamable HTTP transport gives a
 * server request tied to a client request (MCP revision 2025-11-25, which
 * keeps the 2025-06-18 form-mode fields and adds `mode`). Every elicitation is
 * RECORDED with the answer it got, so a spec asserts what the server received.
 *
 * Extra endpoints, each recorded like `/mcp`:
 *  - `POST /redirect` answers `307` to `/mcp` on the same server — a client
 *    that follows it reaches `/mcp`, one that refuses redirects does not.
 *
 * Runs in the Playwright worker process on `127.0.0.1` with an ephemeral port,
 * so concurrent workers never collide. The server under test reaches it
 * because the harness sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`; a spec that
 * blanks that variable expects the loopback address to be refused.
 *
 * @example
 * ```typescript
 * const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
 * try {
 *   await startServerWithSchema(app, { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } })
 *   // ...
 *   expect(registry.toolCalls()).toEqual([{ name: 'lookup_company', arguments: { siren: '…' } }])
 * } finally {
 *   await registry.close()
 * }
 * ```
 */

/** One tool the fake server lists and answers. */
export interface FakeMcpTool {
  readonly name: string
  readonly description: string
  /** JSON Schema of the tool's arguments, listed verbatim by `tools/list`. */
  readonly inputSchema: Readonly<Record<string, unknown>>
  /** MCP tool annotations (`readOnlyHint`, `destructiveHint`, …), listed verbatim. */
  readonly annotations?: Readonly<Record<string, unknown>>
  /**
   * The text the tool answers a `tools/call` with, given the call's arguments
   * and — for a tool that elicits — the client's answer to its question
   * (`undefined` when none came in time).
   */
  readonly result: (
    args: Readonly<Record<string, unknown>>,
    answer?: FakeMcpElicitationAnswer
  ) => string
  /** Answer `tools/call` only after this many milliseconds (timeout specs). */
  readonly delayMs?: number
  /**
   * When set, the tool asks the user a question before it answers: the
   * `elicitation/create` params (form mode) it sends for the call's arguments.
   */
  readonly elicit?: (args: Readonly<Record<string, unknown>>) => FakeMcpElicitationRequest
}

/** The form-mode params of an `elicitation/create` request. */
export interface FakeMcpElicitationRequest {
  readonly message: string
  /** Sent verbatim: a spec may send a schema the client must refuse. */
  readonly requestedSchema: Readonly<Record<string, unknown>>
}

/** What the client answered an `elicitation/create` with: a result or a JSON-RPC error. */
export type FakeMcpElicitationAnswer =
  | {
      readonly result: {
        readonly action: string
        readonly content?: Readonly<Record<string, unknown>>
      } & Readonly<Record<string, unknown>>
    }
  | { readonly error: { readonly code: number; readonly message: string } }

/** One `elicitation/create` the fake server sent, and the answer it got. */
export interface FakeMcpElicitation {
  /** The tool whose call asked the question. */
  readonly tool: string
  /** The JSON-RPC id of the server's request. */
  readonly requestId: string
  /** The params sent, `mode` included. */
  readonly params: Readonly<Record<string, unknown>>
  /** The client's answer, or `undefined` while none has come (or none came in time). */
  readonly answer: FakeMcpElicitationAnswer | undefined
}

/** One request the fake server received, on any path. */
export interface FakeMcpRequest {
  readonly path: string
  readonly httpMethod: string
  readonly headers: Readonly<Record<string, string>>
  /** The JSON-RPC method, or `undefined` for a body that is not JSON-RPC. */
  readonly method: string | undefined
  readonly params: Readonly<Record<string, unknown>> | undefined
  readonly rawBody: string
}

/** A recorded `tools/call`, reduced to what the model asked for. */
export interface FakeMcpToolCall {
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface FakeMcpServer {
  /** The Streamable HTTP endpoint, `http://127.0.0.1:<port>/mcp`. */
  readonly url: string
  /** An address that redirects (307) to {@link url}. */
  readonly redirectUrl: string
  /** Every request received, in arrival order. */
  readonly requests: () => readonly FakeMcpRequest[]
  /** The JSON-RPC methods received on `/mcp`, in arrival order. */
  readonly methods: () => readonly string[]
  /** Every `tools/call` received on `/mcp`, in arrival order. */
  readonly toolCalls: () => readonly FakeMcpToolCall[]
  /** Every `elicitation/create` the server sent, with the answer it got, in order. */
  readonly elicitations: () => readonly FakeMcpElicitation[]
  /** The `capabilities` the client declared on `initialize` (`undefined` before it). */
  readonly clientCapabilities: () => Readonly<Record<string, unknown>> | undefined
  readonly close: () => Promise<void>
}

/** The MCP revision the fake server negotiates. */
export const FAKE_MCP_PROTOCOL_VERSION = '2025-06-18'

/** The session id the fake server issues on `initialize`. */
export const FAKE_MCP_SESSION_ID = 'fake-mcp-session-7f3a'

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })

const flattenHeaders = (req: IncomingMessage): Record<string, string> =>
  Object.fromEntries(
    Object.entries(req.headers).map(([key, value]) => [
      key.toLowerCase(),
      Array.isArray(value) ? value.join(', ') : (value ?? ''),
    ])
  )

interface JsonRpcMessage {
  readonly jsonrpc?: string
  readonly id?: string | number
  readonly method?: string
  readonly params?: Record<string, unknown>
  readonly result?: Record<string, unknown>
  readonly error?: { readonly code: number; readonly message: string }
}

/** A JSON-RPC RESPONSE the client sent back: an id, no method, a result or an error. */
const isClientResponse = (message: JsonRpcMessage | undefined): boolean =>
  message !== undefined &&
  message.method === undefined &&
  message.id !== undefined &&
  (message.result !== undefined || message.error !== undefined)

/** The questions a server has asked and is waiting on, by request id. */
interface ElicitationBook {
  readonly records: FakeMcpElicitation[]
  readonly waiting: Map<string, (answer: FakeMcpElicitationAnswer) => void>
  readonly timers: Set<ReturnType<typeof setTimeout>>
  readonly timeoutMs: number
  next: number
}

const toAnswer = (message: JsonRpcMessage): FakeMcpElicitationAnswer =>
  message.error !== undefined
    ? { error: { code: message.error.code, message: message.error.message } }
    : {
        result: (message.result ?? {}) as {
          readonly action: string
          readonly content?: Readonly<Record<string, unknown>>
        },
      }

/** Settle the question a client response answers; false when it answers none. */
const settleElicitation = (book: ElicitationBook, message: JsonRpcMessage): boolean => {
  const requestId = String(message.id)
  const resolve = book.waiting.get(requestId)
  if (resolve === undefined) return false
  book.waiting.delete(requestId)
  resolve(toAnswer(message))
  return true
}

const sseEvent = (body: unknown): string => `event: message\ndata: ${JSON.stringify(body)}\n\n`

/**
 * Answer a `tools/call` of a tool that elicits: open an SSE stream, send the
 * `elicitation/create` request on it, wait for the client's answer, then send
 * the tool's result on the same stream and close it.
 */
const answerElicitingToolCall = async (
  call: {
    readonly tool: FakeMcpTool & { readonly elicit: NonNullable<FakeMcpTool['elicit']> }
    readonly args: Record<string, unknown>
    readonly message: JsonRpcMessage
  },
  book: ElicitationBook,
  res: ServerResponse
): Promise<void> => {
  const { tool, args, message } = call
  book.next += 1
  const requestId = `elicit-${book.next}`
  const params = { mode: 'form', ...tool.elicit(args) }
  const index = book.records.push({ tool: tool.name, requestId, params, answer: undefined }) - 1
  const answered = new Promise<FakeMcpElicitationAnswer | undefined>((resolve) => {
    const timer = setTimeout(() => {
      book.timers.delete(timer)
      book.waiting.delete(requestId)
      resolve(undefined)
    }, book.timeoutMs)
    book.timers.add(timer)
    book.waiting.set(requestId, (answer) => {
      clearTimeout(timer)
      book.timers.delete(timer)
      resolve(answer)
    })
  })
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.write(sseEvent({ jsonrpc: '2.0', id: requestId, method: 'elicitation/create', params }))
  const answer = await answered
  book.records[index] = { tool: tool.name, requestId, params, answer }
  if (res.writableEnded || res.destroyed) return
  res.end(
    sseEvent(
      rpcResult(message.id, {
        content: [{ type: 'text', text: tool.result(args, answer) }],
        isError: false,
      })
    )
  )
}

const parseJsonRpc = (raw: string): JsonRpcMessage | undefined => {
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? (parsed as JsonRpcMessage) : undefined
  } catch {
    return undefined
  }
}

const sendJson = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {}
): void => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

const rpcResult = (id: string | number | undefined, result: unknown) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  result,
})

const rpcError = (id: string | number | undefined, code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
})

const answerToolCall = async (
  tools: readonly FakeMcpTool[],
  message: JsonRpcMessage
): Promise<unknown> => {
  const name = typeof message.params?.['name'] === 'string' ? message.params['name'] : ''
  const args = (message.params?.['arguments'] ?? {}) as Record<string, unknown>
  const tool = tools.find((candidate) => candidate.name === name)
  if (tool === undefined) return rpcError(message.id, -32_602, `Unknown tool: ${name}`)
  if (tool.delayMs !== undefined) await new Promise((r) => setTimeout(r, tool.delayMs))
  return rpcResult(message.id, {
    content: [{ type: 'text', text: tool.result(args) }],
    isError: false,
  })
}

const answerMcp = async (
  server: {
    readonly tools: readonly FakeMcpTool[]
    readonly serverName: string
    readonly book: ElicitationBook
  },
  message: JsonRpcMessage | undefined,
  res: ServerResponse
): Promise<void> => {
  const { tools, serverName, book } = server
  if (message === undefined) {
    sendJson(res, 400, rpcError(undefined, -32_700, 'Parse error'))
    return
  }
  // The client's answer to a question this server asked: accepted, no body.
  if (isClientResponse(message)) {
    res.writeHead(settleElicitation(book, message) ? 202 : 400)
    res.end()
    return
  }
  // A notification carries no id and receives no JSON-RPC answer (202).
  if (message.id === undefined) {
    res.writeHead(202)
    res.end()
    return
  }
  switch (message.method) {
    case 'initialize':
      sendJson(
        res,
        200,
        rpcResult(message.id, {
          protocolVersion: FAKE_MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: serverName, version: '1.4.0' },
        }),
        { 'Mcp-Session-Id': FAKE_MCP_SESSION_ID }
      )
      return
    case 'tools/list':
      sendJson(
        res,
        200,
        rpcResult(message.id, {
          tools: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            ...(tool.annotations !== undefined && { annotations: tool.annotations }),
          })),
        })
      )
      return
    case 'tools/call': {
      const name = typeof message.params?.['name'] === 'string' ? message.params['name'] : ''
      const tool = tools.find((candidate) => candidate.name === name)
      if (tool?.elicit !== undefined) {
        const args = (message.params?.['arguments'] ?? {}) as Record<string, unknown>
        await answerElicitingToolCall(
          { tool: { ...tool, elicit: tool.elicit }, args, message },
          book,
          res
        )
        return
      }
      sendJson(res, 200, await answerToolCall(tools, message))
      return
    }
    default:
      sendJson(res, 200, rpcError(message.id, -32_601, `Method not found: ${message.method}`))
  }
}

/**
 * Start a fake MCP server listing `tools`. Close it in a `finally`.
 *
 * @param options.tools - The tools `tools/list` returns and `tools/call` answers
 * @param options.serverName - The `serverInfo.name` it reports on `initialize`
 * @param options.elicitTimeoutMs - How long an eliciting tool waits for the
 *   client's answer before answering without one (default 30 000)
 */
export const startFakeMcpServer = async (options: {
  readonly tools: readonly FakeMcpTool[]
  readonly serverName?: string
  readonly elicitTimeoutMs?: number
}): Promise<FakeMcpServer> => {
  const recorded: FakeMcpRequest[] = []
  const serverName = options.serverName ?? 'fake-mcp'
  const book: ElicitationBook = {
    records: [],
    waiting: new Map(),
    timers: new Set(),
    timeoutMs: options.elicitTimeoutMs ?? 30_000,
    next: 0,
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const rawBody = await readBody(req)
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      const message = parseJsonRpc(rawBody)
      recorded.push({
        path,
        httpMethod: req.method ?? 'GET',
        headers: flattenHeaders(req),
        method: typeof message?.method === 'string' ? message.method : undefined,
        params: message?.params,
        rawBody,
      })
      if (path === '/redirect') {
        res.writeHead(307, { Location: '/mcp' })
        res.end()
        return
      }
      if (path !== '/mcp') {
        sendJson(res, 404, { error: 'not found' })
        return
      }
      if (req.method !== 'POST') {
        // No server-initiated stream: GET is refused, as the transport allows.
        res.writeHead(405, { Allow: 'POST' })
        res.end()
        return
      }
      await answerMcp({ tools: options.tools, serverName, book }, message, res)
    })()
  })

  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  })
  const base = `http://127.0.0.1:${port}`
  const onMcp = () => recorded.filter((request) => request.path === '/mcp')

  return {
    url: `${base}/mcp`,
    redirectUrl: `${base}/redirect`,
    requests: () => [...recorded],
    methods: () =>
      onMcp()
        .map((request) => request.method)
        .filter((method): method is string => method !== undefined),
    toolCalls: () =>
      onMcp()
        .filter((request) => request.method === 'tools/call')
        .map((request) => ({
          name: String(request.params?.['name'] ?? ''),
          arguments: (request.params?.['arguments'] ?? {}) as Record<string, unknown>,
        })),
    elicitations: () => [...book.records],
    clientCapabilities: () => {
      const initialize = onMcp().find((request) => request.method === 'initialize')
      const capabilities = initialize?.params?.['capabilities']
      return typeof capabilities === 'object' && capabilities !== null
        ? (capabilities as Record<string, unknown>)
        : undefined
    },
    close: () =>
      new Promise<void>((resolve) => {
        book.timers.forEach((timer) => clearTimeout(timer))
        book.timers.clear()
        book.waiting.clear()
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

// ─── Reference tools ─────────────────────────────────────────────────────────
//
// Realistic tools shared by the MCP client specs. A read tool (a public company
// registry lookup) and a write tool (filing a CRM note), so a spec can tell the
// approval path from the free one by the tool's own annotations.

/** A read-only lookup in a public company registry. */
export const COMPANY_LOOKUP_TOOL: FakeMcpTool = {
  name: 'lookup_company',
  description: 'Look up a French company in the public registry by its SIREN number.',
  inputSchema: {
    type: 'object',
    properties: { siren: { type: 'string', description: 'Nine-digit SIREN number' } },
    required: ['siren'],
  },
  annotations: { readOnlyHint: true },
  result: (args) =>
    `Company ${String(args['siren'])}: Atelier Lumen SAS, Lyon, founded 2019, 14 employees, NAF 7410Z.`,
}

/** A second read tool on the same registry, for allowlist specs. */
export const FILINGS_SEARCH_TOOL: FakeMcpTool = {
  name: 'search_filings',
  description: 'List the annual-account filings of a company by SIREN number.',
  inputSchema: {
    type: 'object',
    properties: { siren: { type: 'string' }, year: { type: 'integer' } },
    required: ['siren'],
  },
  annotations: { readOnlyHint: true },
  result: (args) =>
    `Filings for ${String(args['siren'])}: accounts filed for ${String(args['year'] ?? 2025)}, revenue 1.9 M EUR.`,
}

/** A write tool on an external CRM: not read-only, so it needs approval. */
export const CRM_NOTE_TOOL: FakeMcpTool = {
  name: 'add_crm_note',
  description: 'Attach a note to a contact in the external CRM.',
  inputSchema: {
    type: 'object',
    properties: { contactId: { type: 'string' }, note: { type: 'string' } },
    required: ['contactId', 'note'],
  },
  annotations: { readOnlyHint: false, destructiveHint: false },
  result: (args) => `Note added to contact ${String(args['contactId'])}.`,
}

/**
 * A read tool that asks the user before it answers: a company name matches
 * three registered companies, so the registry asks which one is meant (a
 * choice, plus an optional yes/no), then answers for the one picked — or says
 * it looked nothing up when the user declined, cancelled, or the question
 * failed. Each answer's text is distinct, so a spec can seed the model's next
 * reply on the words only that answer produces.
 */
export const COMPANY_DISAMBIGUATION_TOOL: FakeMcpTool = {
  name: 'find_company_by_name',
  description: 'Find a French company in the public registry by its trade name.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Trade name of the company' } },
    required: ['name'],
  },
  annotations: { readOnlyHint: true },
  elicit: (args) => ({
    message: `Three companies are registered as “${String(args['name'])}”. Which one do you mean?`,
    requestedSchema: {
      type: 'object',
      properties: {
        siren: {
          type: 'string',
          title: 'Company',
          enum: ['852379142', '901234567', '788120334'],
        },
        includeFilings: { type: 'boolean', title: 'Include the latest filings?' },
      },
      required: ['siren'],
    },
  }),
  result: (_args, answer) => {
    if (answer === undefined) return 'No answer came; no company was looked up.'
    if ('error' in answer)
      return `The question could not be asked (error ${answer.error.code}); no company was looked up.`
    if (answer.result.action === 'decline')
      return 'The user declined to choose; no company was looked up.'
    if (answer.result.action === 'cancel')
      return 'The user cancelled the question; no company was looked up.'
    const siren = String(answer.result.content?.['siren'] ?? '')
    const filings =
      answer.result.content?.['includeFilings'] === true
        ? ' Accounts filed for 2025, revenue 1.9 M EUR.'
        : ''
    return `Registry record ${siren}: Atelier Lumen SAS, Lyon, founded 2019, 14 employees.${filings}`
  },
}
