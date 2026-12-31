/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

/**
 * A slow section without a clock, shared by the streaming and regions specs.
 *
 * A section is bound to an automation whose `http` step reads this source, on
 * 127.0.0.1 (the harness allows private outbound hosts). The source answers
 * nothing until the spec releases it, so "while the section's read is still
 * running" lasts exactly as long as the spec looks. A spec checks the read is
 * in flight (`arrivals()` grew) before it asserts anything about the page.
 */

/** What a released source answers: rows, or a dropped connection. */
export type SourceAnswer = { readonly rows: ReadonlyArray<{ readonly label: string }> } | 'drop'

export interface HeldSource {
  /** The address the automation's `http` step reads. */
  readonly url: string
  /** How many reads have reached the source since it started. */
  readonly arrivals: () => number
  /** Close the gate: every later read waits until the next `release`. */
  readonly hold: () => void
  /** Open the gate: every waiting read, and every later one, gets `answer`. */
  readonly release: (answer?: SourceAnswer) => void
  readonly close: () => Promise<void>
}

/** A source on 127.0.0.1 answering `rows`, but only once the spec releases it. */
export async function startHeldSource(
  rows: ReadonlyArray<{ readonly label: string }>
): Promise<HeldSource> {
  let arrived = 0
  let answer: SourceAnswer = { rows }
  let open: (() => void) | undefined
  let gate: Promise<void> = Promise.resolve()
  const respond = (res: ServerResponse): void => {
    if (answer === 'drop') {
      res.socket?.destroy()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    // `total` is the number of rows: what a figure bound to the source shows
    res.end(JSON.stringify({ ...answer, total: answer.rows.length }))
  }
  const server = createServer((_req: IncomingMessage, res: ServerResponse) => {
    arrived += 1
    void gate.then(() => respond(res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${String(port)}/forecast`,
    arrivals: () => arrived,
    hold: () => {
      gate = new Promise<void>((resolve) => {
        open = resolve
      })
    },
    release: (next = { rows }) => {
      answer = next
      open?.()
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/**
 * An automation reading the held source and answering its rows, for a page
 * section bound to it as a system source (`rowsKey: 'rows'`).
 */
export const heldSourceAutomation = (name: string, sourceUrl: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'GET' as const },
  actions: [
    {
      name: 'fetch',
      type: 'http' as const,
      operator: 'get' as const,
      props: { url: sourceUrl },
    },
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status: 200, body: { rows: '{{steps.fetch.body.rows}}' } },
    },
  ],
})

/**
 * An automation reading the held source and answering how many rows it holds,
 * for a figure bound to it as a system source (`valuePath: 'total'`).
 */
export const heldFigureAutomation = (name: string, sourceUrl: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'GET' as const },
  actions: [
    {
      name: 'fetch',
      type: 'http' as const,
      operator: 'get' as const,
      props: { url: sourceUrl },
    },
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status: 200, body: { total: '{{steps.fetch.body.total}}' } },
    },
  ],
})
