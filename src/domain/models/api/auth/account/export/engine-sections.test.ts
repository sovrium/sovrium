/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  accountExportActivitySchema,
  accountExportCommentSchema,
  accountExportGrantSchema,
  accountExportInvitationSchema,
  accountExportOAuthClientSchema,
} from './engine-sections'

describe('accountExportInvitationSchema', () => {
  const received = {
    direction: 'received' as const,
    role: 'member',
    status: 'accepted',
    sentAt: '2026-11-01T09:00:00.000Z',
    expiresAt: null,
  }

  test('an invitation addressed to her carries no address and no inviter', () => {
    const decoded = Schema.decodeUnknownSync(accountExportInvitationSchema)({
      ...received,
      email: 'mia@workshop.example',
      inviterId: 'ines',
    })
    expect(decoded).toEqual(received)
  })

  test('an invitation she sent names the address she invited', () => {
    const sent = { ...received, direction: 'sent' as const, email: 'noah@workshop.example' }
    expect(Schema.decodeSync(accountExportInvitationSchema)(sent)).toEqual(sent)
  })
})

describe('the other engine sections', () => {
  test('a change carries field names and never a value', () => {
    const change = {
      action: 'update',
      table: 'clients',
      recordId: '1',
      fields: ['name'],
      at: '2026-11-06T09:00:00.000Z',
    }
    const decoded = Schema.decodeUnknownSync(accountExportActivitySchema)({
      ...change,
      changes: { after: { name: 'Boulangerie Ravel' } },
    })
    expect(decoded).toEqual(change)
  })

  test('a grant and a client carry no grantor and no secret', () => {
    const grant = {
      table: 'clients',
      recordId: '1',
      role: 'editor',
      grantedAt: '2026-11-08T09:00:00.000Z',
    }
    expect(
      Schema.decodeUnknownSync(accountExportGrantSchema)({ ...grant, createdBy: 'ines' })
    ).toEqual(grant)
    const client = { name: 'Reporting', redirectUris: [], registeredAt: '2026-11-04T09:00:00.000Z' }
    expect(
      Schema.decodeUnknownSync(accountExportOAuthClientSchema)({ ...client, clientSecret: 's' })
    ).toEqual(client)
  })
})

describe('accountExportCommentSchema', () => {
  const comment = {
    table: 'clients',
    recordId: '1',
    text: 'Photo of the new shop front',
    writtenAt: '2026-11-28T09:00:00.000Z',
    editedAt: null,
  }

  test('a comment names its files by name, type and size, in the order attached', () => {
    const withFiles = {
      ...comment,
      attachments: [
        { name: 'shop-front.jpg', type: 'image/jpeg', size: 812 },
        { name: 'lease.pdf', type: 'application/pdf', size: 20_480 },
      ],
    }
    expect(Schema.decodeSync(accountExportCommentSchema)(withFiles)).toEqual(withFiles)
  })

  test('a file entry carries no address and no storage key', () => {
    const decoded = Schema.decodeUnknownSync(accountExportCommentSchema)({
      ...comment,
      attachments: [
        {
          name: 'shop-front.jpg',
          type: 'image/jpeg',
          size: 812,
          url: '/api/tables/clients/records/1/comments/c1/attachments/a1',
          storageKey: 'record-comments/a1/shop-front.jpg',
        },
      ],
    })
    expect(decoded.attachments).toEqual([{ name: 'shop-front.jpg', type: 'image/jpeg', size: 812 }])
  })

  test('a file without its size is refused', () => {
    expect(() =>
      Schema.decodeUnknownSync(accountExportCommentSchema)({
        ...comment,
        attachments: [{ name: 'shop-front.jpg', type: 'image/jpeg' }],
      })
    ).toThrow()
  })
})
