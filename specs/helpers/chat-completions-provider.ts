/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A PROVIDER WHOSE REPLIES A SPEC WRITES ITSELF, on the OpenAI
 * chat-completions wire.
 *
 * The shared fakes write one reply shape: a string, or calls holding an id, a
 * name and arguments. The providers answer with more than that, so a helper
 * gives this server the exact message, and the exact deltas of the same
 * message streamed, that a provider documents.
 */

/** One chat request the provider received. */
export interface ReceivedChatRequest {
  readonly model?: string
  readonly stream?: boolean
  readonly temperature?: number
  /** The answer limit, under the name the provider reads. */
  readonly max_tokens?: number
  readonly max_completion_tokens?: number
  readonly response_format?: unknown
  readonly messages: ReadonlyArray<{
    readonly role: string
    readonly content?: unknown
    readonly tool_calls?: ReadonlyArray<unknown>
  }>
}

/** One reply, in the shape of each wire. */
export interface WireReply {
  /** `choices[0].message` of a whole reply. */
  readonly message: Readonly<Record<string, unknown>>
  /** `choices[0].delta` of each event of a streamed reply, in order. */
  readonly deltas: ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly finish: 'stop' | 'tool_calls' | 'length'
  /** What this reply reports, when it is not the provider's usual figure. */
  readonly usage?: WireUsage
}

/** A request the provider refuses: the status and the body it answers with. */
export interface WireRefusal {
  readonly status: number
  readonly body: unknown
}

/** A whole reply made of plain text. */
export const textReply = (text: string): WireReply => {
  const message = { role: 'assistant', content: text }
  return { message, deltas: [message], finish: 'stop' }
}

export interface WireUsage {
  readonly prompt_tokens: number
  readonly completion_tokens: number
  readonly total_tokens: number
}

export interface ChatCompletionsProvider<R extends ReceivedChatRequest> {
  /** The base URL to give as the provider's address, ending in `/v1`. */
  readonly baseUrl: string
  /** Every chat request, in arrival order. */
  readonly requests: () => ReadonlyArray<R>
  readonly close: () => Promise<void>
}

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf-8')
}

const sendJson = (res: ServerResponse, body: unknown, status = 200): void => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** Start the provider; `reply` answers each chat request, streamed when the request asks for it. */
export async function startChatCompletionsProvider<R extends ReceivedChatRequest>(options: {
  readonly model: string
  readonly usage: WireUsage
  readonly reply: (request: R) => WireReply | WireRefusal
}): Promise<ChatCompletionsProvider<R>> {
  const received: R[] = []

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (path.endsWith('/models')) {
      sendJson(res, { object: 'list', data: [{ id: options.model, object: 'model' }] })
      return
    }
    if (!path.endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Not found' } }))
      return
    }
    const request = JSON.parse(await readBody(req)) as R
    received.push(request)
    const reply = options.reply(request)
    if ('status' in reply) {
      sendJson(res, reply.body, reply.status)
      return
    }
    const { message, deltas, finish, usage = options.usage } = reply
    const base = { id: `chat-${String(received.length)}`, created: 0, model: options.model }

    if (request.stream !== true) {
      sendJson(res, {
        ...base,
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: finish }],
        usage,
      })
      return
    }

    const events = [
      ...deltas.map((delta) => ({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })),
      { ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }] },
      { ...base, choices: [], usage },
    ].map((event) => `data: ${JSON.stringify({ object: 'chat.completion.chunk', ...event })}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    res.end(`${events.join('')}data: [DONE]\n\n`)
  }

  const server = createServer((req, res) => {
    answer(req, res).catch((error: unknown) => {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: String(error) } }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    requests: () => received,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
