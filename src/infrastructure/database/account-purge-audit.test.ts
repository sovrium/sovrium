/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDeferredErasureEntry } from './account-purge-audit'

const LAST_ADMIN = { reason: 'last-admin', message: 'The last admin.' } as const

describe('buildDeferredErasureEntry', () => {
  test('is the sweep’s warning about the account, named by id alone', () => {
    const entry = buildDeferredErasureEntry('elodie', LAST_ADMIN)
    expect(entry).toMatchObject({
      action: 'account.deletion.deferred',
      actor: { id: null, type: 'system', role: 'system' },
      resource: { type: 'user', id: 'elodie' },
      severity: 'warning',
      result: 'failure',
    })
    expect(entry.metadata).toEqual({ reason: 'last-admin' })
    expect(entry.actor.email).toBeUndefined()
    expect(entry.resource.name).toBeUndefined()
  })

  test('lists every open organisation she alone owns, by id alone, in the order given', () => {
    const organizations = [
      { id: 'org-nord', name: 'Atelier Nord' },
      { id: 'org-sud', name: 'Studio Sud' },
    ]
    const entry = buildDeferredErasureEntry('olive', {
      reason: 'last-owner',
      message: 'The last owner.',
      organizations,
    })
    expect(entry.metadata).toEqual({
      reason: 'last-owner',
      organizations: [{ id: 'org-nord' }, { id: 'org-sud' }],
    })
  })
})
