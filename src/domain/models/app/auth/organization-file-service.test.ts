/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answersFileOf, changesFileOf, readsFilesOfNobody } from './organization-file-service'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
} from './organization-reach-service'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }

describe('readsFilesOfNobody', () => {
  test('staff, a job serving every organisation and the engine inside one read them', () => {
    expect(readsFilesOfNobody(reachOfStaff(app))).toBe(true)
    expect(readsFilesOfNobody(reachOfInstanceJob(app))).toBe(true)
    expect(readsFilesOfNobody(reachOfOrganization(app, { id: 'org-a' }))).toBe(true)
  })

  test('a person of an organisation, and a caller of none, do not', () => {
    const holder = { userId: 'anna', role: 'member' as const }
    expect(readsFilesOfNobody(reachOfOrganization(app, { id: 'org-a', holder }))).toBe(false)
    expect(readsFilesOfNobody(reachOfNobody(app))).toBe(false)
  })

  test('an app declaring no organisation holds nobody back', () => {
    expect(readsFilesOfNobody(NEUTRAL_REACH)).toBe(true)
  })
})

describe('whose files a caller is answered for, and changes', () => {
  const hers = reachOfOrganization(app, { id: 'org-a' })

  test('inside an organisation: its own files and those of nobody, never another one', () => {
    expect([answersFileOf(hers, 'org-a'), changesFileOf(hers, 'org-a')]).toEqual([true, true])
    expect([answersFileOf(hers, null), changesFileOf(hers, null)]).toEqual([true, true])
    expect([answersFileOf(hers, 'org-b'), changesFileOf(hers, 'org-b')]).toEqual([false, false])
  })

  test('a caller of no organisation: the files of nobody alone', () => {
    const nobody = reachOfNobody(app)
    expect([answersFileOf(nobody, null), changesFileOf(nobody, null)]).toEqual([true, true])
    expect([answersFileOf(nobody, 'org-a'), changesFileOf(nobody, 'org-a')]).toEqual([false, false])
  })

  test('staff read every organisation and change none; a job serving them all changes each', () => {
    const staff = reachOfStaff(app)
    expect([answersFileOf(staff, 'org-a'), changesFileOf(staff, 'org-a')]).toEqual([true, false])
    expect(changesFileOf(staff, null)).toBe(true)
    expect(changesFileOf(reachOfInstanceJob(app), 'org-a')).toBe(true)
  })

  test('an app declaring no organisation holds nobody back', () => {
    expect(answersFileOf(NEUTRAL_REACH, 'org-a')).toBe(true)
    expect(changesFileOf(NEUTRAL_REACH, 'org-a')).toBe(true)
  })
})
