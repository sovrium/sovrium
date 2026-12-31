/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SCIM_ERROR_SCHEMA,
  SCIM_PATCH_OP_SCHEMA,
  SCIM_USER_SCHEMA,
  scimErrorResponseSchema,
  scimPatchRequestSchema,
  scimUserRequestSchema,
  scimUserResponseSchema,
} from './scim'

describe('scimUserRequestSchema', () => {
  test('accepts the body Okta sends on create', () => {
    const body = {
      schemas: [SCIM_USER_SCHEMA],
      userName: 'ines.moreau@acme.example',
      name: { givenName: 'Ines', familyName: 'Moreau' },
      emails: [{ value: 'ines.moreau@acme.example', primary: true, type: 'work' }],
      active: true,
      externalId: '00u1a2b3c4',
    }
    expect(Schema.decodeSync(scimUserRequestSchema)(body).userName).toBe('ines.moreau@acme.example')
  })

  test('refuses an empty userName', () => {
    expect(() =>
      Schema.decodeSync(scimUserRequestSchema)({ schemas: [SCIM_USER_SCHEMA], userName: '' })
    ).toThrow()
  })
})

describe('scimUserResponseSchema', () => {
  test('accepts a full resource', () => {
    const resource = {
      schemas: [SCIM_USER_SCHEMA],
      id: 'u_1',
      userName: 'ines.moreau@acme.example',
      emails: [{ value: 'ines.moreau@acme.example', primary: true }],
      active: false,
      groups: [{ value: 'g_1', display: 'finance' }],
      meta: {
        resourceType: 'User',
        created: '2026-10-06T09:00:00.000Z',
        lastModified: '2026-10-06T09:05:00.000Z',
        location: 'https://app.acme.test/api/scim/v2/Users/u_1',
      },
    }
    expect(Schema.decodeUnknownSync(scimUserResponseSchema)(resource).active).toBe(false)
  })
})

describe('scimPatchRequestSchema', () => {
  test('accepts the capitalised op Entra ID sends', () => {
    const body = {
      schemas: [SCIM_PATCH_OP_SCHEMA],
      Operations: [{ op: 'Replace', path: 'active', value: false }],
    }
    expect(Schema.decodeSync(scimPatchRequestSchema)(body).Operations).toHaveLength(1)
  })
})

describe('scimErrorResponseSchema', () => {
  test('accepts a uniqueness error', () => {
    const body = { schemas: [SCIM_ERROR_SCHEMA], status: '409', scimType: 'uniqueness' }
    expect(Schema.decodeSync(scimErrorResponseSchema)(body).status).toBe('409')
  })
})
