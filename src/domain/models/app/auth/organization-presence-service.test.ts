/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hearsPresenceOf, presenceOrganizationOf } from './organization-presence-service'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
} from './organization-reach-service'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const first = reachOfOrganization(app, { id: 'first' })
const second = reachOfOrganization(app, { id: 'second' })

describe('hearsPresenceOf', () => {
  test('tells a person of her own organisation only', () => {
    expect(hearsPresenceOf(first, presenceOrganizationOf(first))).toBe(true)
    expect(hearsPresenceOf(first, presenceOrganizationOf(second))).toBe(false)
  })

  test('tells staff of everybody, and nobody else of staff', () => {
    const staff = reachOfStaff(app)
    for (const reach of [first, second, staff, reachOfNobody(app)]) {
      expect(hearsPresenceOf(staff, presenceOrganizationOf(reach))).toBe(true)
    }
    expect(hearsPresenceOf(first, presenceOrganizationOf(staff))).toBe(false)
  })

  test('tells somebody working in no organisation of nobody', () => {
    const nobody = reachOfNobody(app)
    expect(hearsPresenceOf(nobody, presenceOrganizationOf(first))).toBe(false)
    expect(hearsPresenceOf(nobody, presenceOrganizationOf(nobody))).toBe(false)
  })

  test('tells everybody of everybody where the app serves no organisations', () => {
    expect(presenceOrganizationOf(NEUTRAL_REACH)).toEqual({})
    expect(hearsPresenceOf(NEUTRAL_REACH, {})).toBe(true)
    expect(hearsPresenceOf(undefined, {})).toBe(true)
  })

  test('says nothing of the organisation once serialised', () => {
    const said = { type: 'join', ...presenceOrganizationOf(first) }
    expect(JSON.stringify(said)).toBe('{"type":"join"}')
  })
})
