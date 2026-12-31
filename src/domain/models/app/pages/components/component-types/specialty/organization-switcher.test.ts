/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { coreFields } from '../modules/core'
import { visibilityFields } from '../modules/visibility'
import {
  OrganizationSwitcherTypeLiteral,
  organizationSwitcherFields,
} from './organization-switcher'

const decode = Schema.decodeUnknownSync(Schema.Struct(organizationSwitcherFields))

describe('OrganizationSwitcherTypeLiteral', () => {
  test('decodes its own name and refuses another', () => {
    expect(Schema.decodeSync(OrganizationSwitcherTypeLiteral)('organization-switcher')).toBe(
      'organization-switcher'
    )
    expect(() =>
      Schema.decodeUnknownSync(OrganizationSwitcherTypeLiteral)('organization')
    ).toThrow()
  })
})

describe('organizationSwitcherFields', () => {
  test('needs nothing written, and takes the visibility every component takes', () => {
    expect(decode({})).toEqual({})
    expect(decode({ visibility: { roles: ['organization:owner'] } }).visibility).toEqual({
      roles: ['organization:owner'],
    })
  })

  test('declares no key of its own', () => {
    const shared = Object.keys({ ...coreFields, ...visibilityFields })
    expect(Object.keys(organizationSwitcherFields).toSorted()).toEqual(shared.toSorted())
  })
})
