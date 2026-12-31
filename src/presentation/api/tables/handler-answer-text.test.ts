/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { answerTextOf, isLasting, keepAnswerCopy, responseOf } from './handler-answer-text'

describe('the text of a handler answer, kept and shared', () => {
  test('is written once, whoever asks for it, from a copy taken before the body was sent', async () => {
    const response = Response.json({ rows: [1, 2] }, { headers: { 'x-sovrium-db-queries': '2' } })
    keepAnswerCopy(response)
    // The answer's own body is sent to its reader before anyone joined.
    expect(await response.text()).toBe('{"rows":[1,2]}')
    const first = answerTextOf(response)
    expect(answerTextOf(response)).toBe(first)
    const { body, answer } = await first
    expect(body).toBe('{"rows":[1,2]}')
    const stored = JSON.parse(answer) as { status: number; headers: [string, string][] }
    expect(stored.status).toBe(200)
    // A header naming one request is never kept.
    expect(stored.headers.map(([name]) => name)).not.toContain('x-sovrium-db-queries')
  })

  test('an answer made from a kept text is that text: nothing is written again', async () => {
    const app = new Hono()
    const answer = JSON.stringify({
      status: 200,
      headers: [['content-type', 'application/json']],
      body: '{"ok":true}',
    })
    const texts: Promise<{ readonly answer: string }>[] = []
    app.get('/r', (c) => {
      const made = responseOf(c, answer)
      texts.push(answerTextOf(made))
      return made
    })
    const response = await app.request('/r')
    expect(await response.text()).toBe('{"ok":true}')
    // The very text it was made from, not a second writing of it.
    expect((await texts[0])?.answer).toBe(answer)
  })

  test('a server error, a deadline or a refusal for budget says nothing lasting', () => {
    expect([200, 404, 500, 503, 504, 429].map(isLasting)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ])
  })
})
