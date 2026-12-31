/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { exportWithoutWithheld } from './account-export-withheld'
import type { AccountExportResponse } from '@/domain/models/api/auth/account/account'

const talk = (id: string, agentName: string | null, tool?: string) => ({
  id,
  agentName,
  messages: [{ toolCalls: tool === undefined ? null : [{ id: 'call', name: tool }] }],
})
const fact = (id: string, agentName: string) => ({ id, agentName })

const body = {
  aiConversations: [
    talk('lunch', null),
    talk('contract', 'contract-filer'),
    talk('before', 'archivist', 'computer.read'),
    talk('record', 'front-desk', 'record.read'),
  ],
  aiFacts: [
    fact('of-filer', 'contract-filer'),
    fact('of-archivist', 'archivist'),
    fact('of-desk', 'front-desk'),
  ],
} as unknown as AccountExportResponse

describe('exportWithoutWithheld', () => {
  test('leaves out the talks that may quote a file, what their agents remember, and says so', () => {
    const left = exportWithoutWithheld(body, { agents: ['contract-filer'] })
    expect(left.aiConversations.map(({ id }) => id)).toEqual(['lunch', 'record'])
    expect(left.aiFacts.map(({ id }) => id)).toEqual(['of-desk'])
    expect(left.availableWithPasskey).toEqual(['aiConversations', 'aiFacts'])
  })

  test('says so too when there was nothing to leave out', () => {
    const none = { ...body, aiConversations: [], aiFacts: [] }
    expect(exportWithoutWithheld(none, { agents: [] }).availableWithPasskey).toEqual([
      'aiConversations',
      'aiFacts',
    ])
  })

  test('a complete export is answered as it is, without the key', () => {
    expect(exportWithoutWithheld(body, undefined)).toBe(body)
  })
})
