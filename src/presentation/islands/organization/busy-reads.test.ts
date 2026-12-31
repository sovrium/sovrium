/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { askOwnOrganizations } from '../navigation/use-own-organizations'
import { createIslandQueryClient, retryBusyOnce } from '../runtime/query-client'
import { askOrganizations } from './organization-block'
import { askKeys } from './use-api-keys'
import type { OrganizationApiKeys } from '@/domain/models/app/auth/organization-api-keys-service'

/** The keys the page was drawn with. */
const DRAWN = { organization: { id: 'org-a', name: 'Atelier' } } as OrganizationApiKeys

const signal = new AbortController().signal

/** Every read a block of an organisation makes again after the page was drawn, but the people's. */
const READS: Readonly<Record<string, () => Promise<unknown>>> = {
  "the keys, as an owner's": () => askKeys(DRAWN, true, signal),
  "the keys, as a member's": () => askKeys(DRAWN, false, signal),
  'the names, asked by a block': () => askOrganizations(signal),
  'the names, asked by the menu': () => askOwnOrganizations(signal),
}

const answers = () => spyOn(globalThis, 'fetch')

afterEach(() => {
  answers().mockRestore()
})

/** What `read` fails with, the server answering it `status` with `headers`. */
const failureOf = async (
  read: () => Promise<unknown>,
  status: number,
  headers: Readonly<Record<string, string>> = {}
): Promise<unknown> => {
  answers().mockImplementation((async () => new Response('{}', { status, headers })) as never)
  return read().then(
    () => undefined,
    (error: unknown) => error
  )
}

/** How long the page waits before it asks again. */
const waitAfter = (error: unknown): number => {
  const retryDelay = createIslandQueryClient().getDefaultOptions().queries?.retryDelay
  if (typeof retryDelay !== 'function') throw new TypeError('no retry delay')
  return retryDelay(0, error as Error)
}

describe('a re-read of an organisation block', () => {
  for (const [name, read] of Object.entries(READS)) {
    test(`${name}: a busy server is asked again once, after the wait it named`, async () => {
      const error = await failureOf(read, 503, { 'Retry-After': '7' })
      expect(retryBusyOnce(0, error)).toBe(true)
      expect(retryBusyOnce(1, error)).toBe(false)
      expect(waitAfter(error)).toBeGreaterThanOrEqual(7000)
    })

    test(`${name}: a fault that names no wait, and a refusal, are not asked again`, async () => {
      for (const status of [503, 500, 404]) {
        const error = await failureOf(read, status)
        expect(error).toMatchObject({ cause: { status } })
        expect(retryBusyOnce(0, error)).toBe(false)
      }
    })
  }
})
