/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Option, Schema } from 'effect'
import { renameOrganizationRequestSchema } from '@/domain/models/api/auth/organizations'
import { ORGANIZATION_NAME_MAX, organizationNameRefusal } from './organization-settings-service'

const renames = (name: string): boolean =>
  Option.isSome(Schema.decodeOption(renameOrganizationRequestSchema)({ name }))

describe('organizationNameRefusal', () => {
  test('takes a name, spaces around it left out', () => {
    expect(organizationNameRefusal('Larkfield Joinery')).toBeUndefined()
    expect(organizationNameRefusal(`  ${'a'.repeat(ORGANIZATION_NAME_MAX)} `)).toBeUndefined()
  })

  test('refuses none, spaces alone, and one too long', () => {
    expect(organizationNameRefusal('')).toBe('empty')
    expect(organizationNameRefusal('   ')).toBe('empty')
    expect(organizationNameRefusal('a'.repeat(ORGANIZATION_NAME_MAX + 1))).toBe('tooLong')
  })

  test('its limit is the one of the address that renames it', () => {
    expect(renames('a'.repeat(ORGANIZATION_NAME_MAX))).toBe(true)
    expect(renames('a'.repeat(ORGANIZATION_NAME_MAX + 1))).toBe(false)
  })
})
