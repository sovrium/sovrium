/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { namedCondition, namedRefusal } from './list-records-named'

/** What the two readers of `named` say of one request. */
const readOf = async (query: string) => {
  const app = new Hono().get('/', (c) => {
    const refused = namedRefusal(c)
    return refused ?? c.json({ list: namedCondition(c), whole: namedCondition(c, true) })
  })
  const answer = await app.request(`/?${query}`)
  return { status: answer.status, body: await answer.json() }
}

describe('named: the name a records list is asked about', () => {
  test('narrows the list by the text, colons and all, and leaves the whole list alone', async () => {
    const { status, body } = await readOf(
      new URLSearchParams({ named: 'name: Nordic: Timber ' }).toString()
    )

    expect(status).toBe(200)
    expect(body).toEqual({
      list: { and: [{ field: 'name', operator: 'contains', value: 'Nordic: Timber' }] },
    })
  })

  test('says nothing of a request that does not send it', async () => {
    expect(await readOf('q=nordic')).toEqual({ status: 200, body: {} })
  })

  test('is refused without a field, or without a text', async () => {
    for (const named of ['', 'name', 'name:', 'name:%20', ':nordic']) {
      const { status, body } = await readOf(`named=${named}`)
      expect({ named, status }).toEqual({ named, status: 400 })
      expect(body).toMatchObject({ code: 'VALIDATION_ERROR' })
    }
  })
})
