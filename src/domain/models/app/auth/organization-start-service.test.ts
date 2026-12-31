/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
} from './organization-reach-service'
import { beganByOperator, begunByOperator, hasBrowserSessions } from './organization-start-service'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const inOne = reachOfOrganization(app, { id: 'org-feldspar' })

describe('whether the operator began it', () => {
  test('is so for staff alone until a start says otherwise', () => {
    expect(beganByOperator(reachOfStaff(app))).toBe(true)
    for (const reach of [reachOfNobody(app), reachOfInstanceJob(app), inOne, NEUTRAL_REACH]) {
      expect(beganByOperator(reach)).toBe(false)
    }
  })

  test('is what the start says, both ways, and widens nothing', () => {
    const scheduled = begunByOperator(reachOfNobody(app), true)
    expect(beganByOperator(scheduled)).toBe(true)
    expect(scheduled.kind).toBe('none')
    expect(beganByOperator(begunByOperator(scheduled, false))).toBe(false)
    expect(beganByOperator(begunByOperator(reachOfStaff(app), false))).toBe(false)
  })

  test('is never said inside an organisation, nor in an app declaring none', () => {
    expect(begunByOperator(inOne, true)).toBe(inOne)
    expect(begunByOperator(NEUTRAL_REACH, true)).toBe(NEUTRAL_REACH)
    expect(begunByOperator(NEUTRAL_REACH, false)).toBe(NEUTRAL_REACH)
  })
})

describe('who has a browser session under a name', () => {
  test('an organisation, a job, the own starts of the operator, and an app declaring none', () => {
    for (const reach of [
      inOne,
      reachOfInstanceJob(app),
      reachOfStaff(app),
      begunByOperator(reachOfNobody(app), true),
      NEUTRAL_REACH,
    ]) {
      expect(hasBrowserSessions(reach)).toBe(true)
    }
  })

  test('nobody else working in no organisation', () => {
    expect(hasBrowserSessions(reachOfNobody(app))).toBe(false)
    expect(hasBrowserSessions(begunByOperator(reachOfStaff(app), false))).toBe(false)
  })
})
