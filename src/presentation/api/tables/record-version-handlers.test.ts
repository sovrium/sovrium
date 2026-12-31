/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { notFound, validationError } from '@/presentation/api/runtime/auth-helpers'
import { asMissingRecord } from './record-version-handlers'
import type { Context } from 'hono'

/**
 * The 404 each refusal of a version route may reach the funnel with: a gate's
 * own body, or one naming what was missing. All seven must leave as one body.
 */
const refusals: Readonly<Record<string, (c: Context) => Response>> = {
  'hidden-record': (c) => notFound(c),
  'entry-of-another-record': (c) => notFound(c),
  'unknown-entry': (c) => notFound(c, 'Entry not found'),
  'entry-past-retention': (c) => notFound(c, 'Record not found'),
  'table-without-history': (c) => c.json({ error: 'Not Found' }, 404),
  'record-in-the-trash': (c) => c.json({ success: false, message: 'Record not found' }, 404),
  'reader-without-update': (c) => c.json({ success: false, code: 'NOT_FOUND' }, 404),
}

const funnelled = () => {
  const app = new Hono()
  app.get('/:refusal', (c) => asMissingRecord(c)(refusals[c.req.param('refusal')]!(c)))
  app.get('/control/refused', (c) => asMissingRecord(c)(validationError(c, [], 'refused')))
  return app
}

describe('asMissingRecord', () => {
  test('every refusal of a version route answers one identical 404 body', async () => {
    const app = funnelled()
    const answers = await Promise.all(
      Object.keys(refusals).map(async (refusal) => {
        const response = await app.request(`/${refusal}`)
        return { status: response.status, body: await response.text() }
      })
    )
    const reference = await (await new Hono().get('/', (c) => notFound(c)).request('/')).text()
    expect(answers).toHaveLength(7)
    expect(answers.every((answer) => answer.status === 404)).toBe(true)
    expect(new Set(answers.map((answer) => answer.body))).toEqual(new Set([reference]))
  })

  test('an answer that is no 404 passes unchanged', async () => {
    const response = await funnelled().request('/control/refused')
    expect(response.status).toBe(400)
    expect(((await response.json()) as { message: string }).message).toBe('refused')
  })
})
