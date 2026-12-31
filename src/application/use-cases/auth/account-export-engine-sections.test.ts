/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { accountExportEngineSectionFields } from '@/domain/models/api/auth/account/export'
import { shapeEngineSections } from './account-export-engine-sections'
import type { AccountEngineRows } from '@/application/ports/repositories/auth/account-engine-rows'
import type { App } from '@/domain/models/app'

const at = (iso: string) => new Date(iso)

const tables = [
  {
    id: 1,
    name: 'clients',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'filed_by', type: 'created-by' },
      { id: 3, name: 'filed_at', type: 'created-at' },
    ],
  },
] as unknown as App['tables']

const rows: AccountEngineRows = {
  membership: { role: 'member', joinedAt: at('2026-11-02T09:00:00.000Z') },
  groups: [{ name: 'facilitation', joinedAt: at('2026-11-03T09:00:00.000Z') }],
  invitations: [
    {
      sent: true,
      email: 'noah@workshop.example',
      role: 'member',
      status: 'pending',
      sentAt: at('2026-11-05T09:00:00.000Z'),
      expiresAt: at('2026-11-12T09:00:00.000Z'),
    },
    {
      sent: false,
      email: 'mia@workshop.example',
      role: 'member',
      status: 'accepted',
      sentAt: at('2026-11-01T09:00:00.000Z'),
      expiresAt: null,
    },
  ],
  oauthClients: [
    {
      name: 'Reporting',
      redirectUris: '["https://reports.example/callback"]',
      registeredAt: at('2026-11-04T09:00:00.000Z'),
    },
  ],
  activity: [
    {
      action: 'update',
      tableName: 'clients',
      recordId: '1',
      changedFields: ['name'],
      at: at('2026-11-06T09:00:00.000Z'),
    },
    {
      action: 'create',
      tableName: 'clients',
      recordId: '1',
      changedFields: [],
      at: at('2026-11-05T09:00:00.000Z'),
    },
    {
      action: 'delete',
      tableName: 'clients',
      recordId: '2',
      changedFields: [],
      at: at('2026-11-07T09:00:00.000Z'),
    },
  ],
  commentReads: [{ tableId: '1', recordId: '1', readAt: at('2026-11-06T10:00:00.000Z') }],
  files: [
    {
      bucket: 'documents',
      name: 'brief.pdf',
      type: 'application/pdf',
      size: 2048,
      uploadedAt: at('2026-11-06T11:00:00.000Z'),
    },
  ],
  comments: [
    {
      tableId: '1',
      recordId: '1',
      text: 'Prefers calls after ten',
      writtenAt: at('2026-11-06T12:00:00.000Z'),
      updatedAt: at('2026-11-06T12:00:00.000Z'),
      attachments: [
        { name: 'shop-front.jpg', type: 'image/jpeg', size: 812 },
        { name: 'lease.pdf', type: 'application/pdf', size: 20_480 },
      ],
    },
    {
      tableId: 'gone',
      recordId: '4',
      text: 'Edited',
      writtenAt: at('2026-11-06T12:00:00.000Z'),
      updatedAt: at('2026-11-06T13:00:00.000Z'),
      attachments: [],
    },
  ],
  grants: [
    {
      table: 'clients',
      recordIds: ['1', '3'],
      role: 'editor',
      grantedAt: at('2026-11-08T09:00:00.000Z'),
    },
  ],
}

describe('shapeEngineSections', () => {
  const shaped = shapeEngineSections(rows, tables)

  test('decodes against the export contract', () => {
    const contract = Schema.Struct(accountExportEngineSectionFields)
    expect(Schema.decodeSync(contract)(shaped)).toEqual(shaped)
  })

  test('states her organisation role and her groups by name', () => {
    expect(shaped.organisation).toEqual({ role: 'member', joinedAt: '2026-11-02T09:00:00.000Z' })
    expect(shaped.groups).toEqual([{ name: 'facilitation', joinedAt: '2026-11-03T09:00:00.000Z' }])
    expect(shapeEngineSections({ ...rows, membership: undefined }, tables).organisation).toBeNull()
  })

  test('an invitation she sent names the address she invited; one to her names nobody', () => {
    expect(shaped.invitations).toEqual([
      {
        direction: 'sent',
        email: 'noah@workshop.example',
        role: 'member',
        status: 'pending',
        sentAt: '2026-11-05T09:00:00.000Z',
        expiresAt: '2026-11-12T09:00:00.000Z',
      },
      {
        direction: 'received',
        role: 'member',
        status: 'accepted',
        sentAt: '2026-11-01T09:00:00.000Z',
        expiresAt: null,
      },
    ])
  })

  test('a client lists its redirect addresses, however they are stored', () => {
    expect(shaped.oauthClients[0]?.redirectUris).toEqual(['https://reports.example/callback'])
    const listed = shapeEngineSections(
      { ...rows, oauthClients: [{ ...rows.oauthClients[0]!, redirectUris: ['a', 'b'] }] },
      tables
    )
    expect(listed.oauthClients[0]?.redirectUris).toEqual(['a', 'b'])
  })

  test('a change lists field names: an update its own, a creation the fields a person writes', () => {
    expect(shaped.activity.map((change) => change.fields)).toEqual([['name'], ['name'], []])
    expect(JSON.stringify(shaped.activity)).not.toContain('filed_by')
  })

  test('comments and read state name the table, read from its id', () => {
    expect(shaped.commentReadState[0]?.table).toBe('clients')
    expect(shaped.comments.map((comment) => [comment.table, comment.editedAt])).toEqual([
      ['clients', null],
      ['gone', '2026-11-06T13:00:00.000Z'],
    ])
  })

  test('a comment lists its files in the order attached, and an empty list when it has none', () => {
    expect(shaped.comments.map((comment) => comment.attachments)).toEqual([
      [
        { name: 'shop-front.jpg', type: 'image/jpeg', size: 812 },
        { name: 'lease.pdf', type: 'application/pdf', size: 20_480 },
      ],
      [],
    ])
  })

  test('a grant lists each record it opens, and never who made it', () => {
    expect(shaped.grants).toEqual([
      { table: 'clients', recordId: '1', role: 'editor', grantedAt: '2026-11-08T09:00:00.000Z' },
      { table: 'clients', recordId: '3', role: 'editor', grantedAt: '2026-11-08T09:00:00.000Z' },
    ])
  })

  test('a file is described, never its bytes', () => {
    expect(shaped.files).toEqual([
      {
        bucket: 'documents',
        name: 'brief.pdf',
        type: 'application/pdf',
        size: 2048,
        uploadedAt: '2026-11-06T11:00:00.000Z',
      },
    ])
  })
})
