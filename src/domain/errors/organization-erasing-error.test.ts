/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AccountGoneError } from './account-gone-error'
import { DatabaseError } from './database-error'
import {
  OrganizationErasingError,
  organizationErasingIn,
  writeOwnerGoneIn,
} from './organization-erasing-error'

describe('OrganizationErasingError', () => {
  test('is found wherever a road wrapped it', () => {
    const refused = new OrganizationErasingError()
    expect(organizationErasingIn(refused)).toBe(true)
    expect(
      organizationErasingIn(
        new DatabaseError('Failed to create record', new DatabaseError('Failed to hold', refused))
      )
    ).toBe(true)
  })

  test('is no other failure', () => {
    expect(organizationErasingIn(new DatabaseError('Failed', new AccountGoneError()))).toBe(false)
    expect(organizationErasingIn(undefined)).toBe(false)
  })

  test('says that nothing was saved', () => {
    expect(new OrganizationErasingError().message).toBe(
      'This organisation is being erased. Nothing was saved.'
    )
  })
})

describe('writeOwnerGoneIn', () => {
  test('finds a write whose account or whose organisation is gone, and no other failure', () => {
    expect(writeOwnerGoneIn(new DatabaseError('Failed', new AccountGoneError()))).toBe(true)
    expect(writeOwnerGoneIn(new DatabaseError('Failed', new OrganizationErasingError()))).toBe(true)
    expect(writeOwnerGoneIn(new DatabaseError('Failed'))).toBe(false)
  })
})
