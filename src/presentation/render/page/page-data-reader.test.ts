/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { overlaidReader, pageDataReaderFor } from './page-data-reader'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const deals = {
  id: 1,
  name: 'deals',
  fields: [],
  comments: {},
  rowLevelPermissions: { read: { when: 'true' } },
  permissions: { read: 'authenticated', comment: ['editor'], readComments: ['editor'] },
}
const app = { name: 'desk', auth: {}, tables: [deals] } as unknown as App
const summary = { count: 2, lastRepliers: ['Camille'], lastAt: '2026-11-18T10:00:00Z' }

/** The instance's database: one summary per record, and Inès assigned `editor`. */
const db = {
  readCommentSummaries: async (_table: unknown, ids: readonly string[]) =>
    new Map(ids.map((id) => [id, summary] as const)),
  fetchUserAccessRoles: async (userId: string) => (userId === 'u-ines' ? ['editor'] : []),
} as unknown as DataSourceDb

const member = (userId: string) => ({ userId, role: 'member' }) as SessionInfo

/** What a page drawn for `session` through the shared reader is given for record 1. */
const drawnSummary = async (session: SessionInfo | undefined): Promise<unknown> =>
  (
    await pageDataReaderFor(db, app, overlaidReader(db, session)).readCommentSummaries!(deals, [
      '1',
    ])
  ).get('1')

describe('pageDataReaderFor: the reader every page road renders with, the not-found page included', () => {
  test('a reader the comment readers leave out is given no reply summary', async () => {
    expect(await drawnSummary(member('u-hugo'))).toBeUndefined()
    expect(await drawnSummary(undefined)).toBeUndefined()
  })

  test('a reader assigned the role the comment readers name is given it, and may write', async () => {
    expect(await drawnSummary(member('u-ines'))).toEqual({
      ...summary,
      appName: 'Desk',
      canComment: true,
    })
  })
})
