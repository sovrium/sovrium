/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { markedAfterHeaders } from '@/infrastructure/egress/egress-failure'
import { discardBody } from '@/infrastructure/egress/follow-redirects'

/**
 * Read at most `maxBytes` of a body, then cancel the stream.
 *
 * The read is bounded by `timeoutMs` as a whole: a peer that sends its headers
 * and then stops talking is abandoned rather than waited on. A failure here is
 * marked as raised after the headers (`markedAfterHeaders`): the request was
 * sent.
 */
export const readCapped = async (
  response: Response,
  maxBytes: number,
  timeoutMs: number
): Promise<{ readonly body: Uint8Array; readonly truncated: boolean }> => {
  if (response.body === null) return { body: new Uint8Array(0), truncated: false }
  if (maxBytes <= 0) {
    await discardBody(response)
    return { body: new Uint8Array(0), truncated: false }
  }
  const reader = response.body.getReader()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    // Cancelling settles the pending read; the flag turns it into a rejection below.
    void reader.cancel().catch(() => undefined)
  }, timeoutMs)
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total <= maxBytes) {
      const { done, value } = await reader.read()
      if (timedOut) throw new DOMException('The response body timed out', 'TimeoutError')
      if (done) return { body: concat(chunks, total, total), truncated: false }
      // eslint-disable-next-line no-restricted-syntax -- a sender chooses how many pieces a body comes in: copying the list for each would cost their square
      chunks.push(value)
      total += value.byteLength
    }
    await reader.cancel().catch(() => undefined)
    return { body: concat(chunks, total, maxBytes), truncated: true }
  } catch (error) {
    // The status line came first: whatever failed here, the request was sent.
    throw markedAfterHeaders(error)
  } finally {
    clearTimeout(timer)
  }
}

const concat = (chunks: readonly Uint8Array[], total: number, keep: number): Uint8Array => {
  const out = new Uint8Array(total)
  chunks.reduce((offset, chunk) => {
    out.set(chunk, offset)
    return offset + chunk.byteLength
  }, 0)
  return keep < total ? out.slice(0, keep) : out
}
