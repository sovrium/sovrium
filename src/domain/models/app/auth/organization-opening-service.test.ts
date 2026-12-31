/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasRoomForOneMore,
  openingBound,
  openingStanding,
  organizationCreationMode,
  type OrganizationOpener,
} from './organization-opening-service'

const person = (facts: Partial<OrganizationOpener> = {}): OrganizationOpener => ({
  staff: false,
  verified: true,
  belongsTo: 0,
  ...facts,
})

describe('organizationCreationMode', () => {
  test('is staff unless the app says otherwise', () => {
    expect(organizationCreationMode({ auth: { organizations: {} } })).toBe('staff')
    expect(organizationCreationMode({ auth: { organizations: { creation: 'members' } } })).toBe(
      'members'
    )
  })
})

describe('openingStanding', () => {
  test('staff opens one in every mode, however many she belongs to', () => {
    for (const mode of ['staff', 'sign-up', 'members'] as const) {
      expect(openingStanding(mode, person({ staff: true, belongsTo: 4 }), undefined)).toBe(
        'allowed'
      )
    }
  })

  test('left to staff, nobody else does', () => {
    expect(openingStanding('staff', person(), undefined)).toBe('refused')
  })

  test('at sign-up, a verified person of none opens her first and no further one', () => {
    expect(openingStanding('sign-up', person(), undefined)).toBe('allowed')
    expect(openingStanding('sign-up', person({ verified: false }), undefined)).toBe('refused')
    expect(openingStanding('sign-up', person({ belongsTo: 1 }), undefined)).toBe('refused')
  })

  test('opened by members, a person opens as many as the operator allows', () => {
    expect(openingStanding('members', person({ belongsTo: 7 }), undefined)).toBe('allowed')
    expect(openingStanding('members', person({ belongsTo: 1 }), 2)).toBe('allowed')
    expect(openingStanding('members', person({ belongsTo: 2 }), 2)).toBe('at-limit')
  })

  test('the number holds for staff too, and says nothing to who may not open one', () => {
    expect(openingStanding('staff', person({ staff: true, belongsTo: 2 }), 2)).toBe('at-limit')
    expect(openingStanding('staff', person({ belongsTo: 2 }), 2)).toBe('refused')
  })
})

describe('hasRoomForOneMore', () => {
  test('without a limit there is always room', () => {
    expect(hasRoomForOneMore(500, undefined)).toBe(true)
    expect(hasRoomForOneMore(1, 1)).toBe(false)
  })
})

describe('openingBound', () => {
  test('a person opening at sign-up keeps to one, whatever the operator allows', () => {
    expect(openingBound('sign-up', false, undefined)).toEqual({ limit: 1, past: 'refused' })
    expect(openingBound('sign-up', false, 5)).toEqual({ limit: 1, past: 'refused' })
  })

  test('everybody else keeps to the operator’s number, and to nothing without one', () => {
    expect(openingBound('sign-up', true, 5)).toEqual({ limit: 5, past: 'at-limit' })
    expect(openingBound('members', false, 2)).toEqual({ limit: 2, past: 'at-limit' })
    expect(openingBound('members', false, undefined)).toBeUndefined()
    expect(openingBound('staff', true, undefined)).toBeUndefined()
  })
})
