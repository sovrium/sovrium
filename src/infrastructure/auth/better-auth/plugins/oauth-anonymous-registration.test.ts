/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adapterMarkingAnonymous } from './oauth-anonymous-registration'

interface Call {
  readonly model: string
  readonly data: Readonly<Record<string, unknown>>
}

const recordingAdapter = (calls: Call[]) => ({
  create: async (input: Call) => {
    calls.push(input)
    return input.data
  },
  findOne: async () => ({ id: 'row' }),
  transaction: async (callback: (trx: object) => Promise<unknown>) =>
    callback(recordingAdapter(calls)),
})

describe('adapterMarkingAnonymous', () => {
  test('marks the client row it creates, directly and inside a transaction', async () => {
    const calls: Call[] = []
    const adapter = adapterMarkingAnonymous(recordingAdapter(calls))
    await adapter.create({ model: 'oauthClient', data: { clientId: 'a' } })
    await adapter.transaction(async (trx) =>
      (trx as ReturnType<typeof recordingAdapter>).create({
        model: 'oauthClient',
        data: { clientId: 'b' },
      })
    )
    expect(calls.map((call) => call.data)).toEqual([
      { clientId: 'a', registeredAnonymously: true },
      { clientId: 'b', registeredAnonymously: true },
    ])
  })

  test('leaves every other model and method alone', async () => {
    const calls: Call[] = []
    const adapter = adapterMarkingAnonymous(recordingAdapter(calls))
    await adapter.create({ model: 'oauthClientResource', data: { clientId: 'a' } })
    expect(calls[0]?.data).toEqual({ clientId: 'a' })
    expect(await adapter.findOne()).toEqual({ id: 'row' })
  })

  test('tells its caller once each client row is stored, never for another model', async () => {
    const calls: Call[] = []
    const stored: string[] = []
    const adapter = adapterMarkingAnonymous(recordingAdapter(calls), () => {
      stored.push('client')
    })
    await adapter.create({ model: 'oauthClientResource', data: { clientId: 'a' } })
    expect(stored).toEqual([])
    await adapter.transaction(async (trx) =>
      (trx as ReturnType<typeof recordingAdapter>).create({
        model: 'oauthClient',
        data: { clientId: 'b' },
      })
    )
    expect(stored).toEqual(['client'])
  })

  test('does not tell its caller when the client row fails to store', async () => {
    const stored: string[] = []
    const failing = {
      create: async (input: Call): Promise<Call> => {
        throw new Error(`constraint on ${input.model}`)
      },
    }
    const adapter = adapterMarkingAnonymous(failing, () => {
      stored.push('client')
    })
    await expect(adapter.create({ model: 'oauthClient', data: { clientId: 'a' } })).rejects.toThrow(
      'constraint on oauthClient'
    )
    expect(stored).toEqual([])
  })
})
