/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { findingsBlock, findingsCell, servesOrganisationPage } from './attention-findings'
import type { App } from '@/domain/models/app'

const counts = (critical: number, warning: number, notice: number) => ({
  findingsCount: critical + warning + notice,
  findingsBySeverity: { critical, warning, notice },
})

/** Cast because each fixture carries only the keys the capability check reads. */
const app = (partial: Record<string, unknown>): App => ({ name: 'probe', ...partial }) as App

const AUTH = { strategies: [{ type: 'emailAndPassword' }] }
const TABLES = [{ id: 1, name: 'contacts', fields: [{ id: 1, name: 'name', type: 'text' }] }]

describe('findingsCell', () => {
  test('names the severities present, gravest first, with their plurals', () => {
    expect(findingsCell(counts(1, 2, 0))).toEqual({ count: 3, detail: '1 critical · 2 warnings' })
    expect(findingsCell(counts(2, 1, 3))).toEqual({
      count: 6,
      detail: '2 critical · 1 warning · 3 notices',
    })
    expect(findingsCell(counts(0, 0, 1))).toEqual({ count: 1, detail: '1 notice' })
  })

  test('a zero count renders the empty detail — the pairing contract holds by construction', () => {
    expect(findingsCell(counts(0, 0, 0))).toEqual({ count: 0, detail: '' })
  })

  test('carries counts only, never a finding subject', () => {
    expect(findingsCell(counts(1, 0, 0)).detail).toMatch(/^\d+ critical$/)
  })
})

describe('servesOrganisationPage', () => {
  test('holds when the app declares auth and stores data', () => {
    expect(servesOrganisationPage(app({ auth: AUTH, tables: TABLES }))).toBe(true)
  })

  test('does not hold without auth, or without anything that stores data', () => {
    expect(servesOrganisationPage(app({ tables: TABLES }))).toBe(false)
    expect(servesOrganisationPage(app({ auth: AUTH }))).toBe(false)
    expect(servesOrganisationPage(app({}))).toBe(false)
  })
})

describe('the findings for a key naming one organisation', () => {
  test('are named as not read, with nothing read, where the graph exists', async () => {
    // No service of the graph is provided: a read would fail the program.
    const cellFor = (shown: App, reach: ReturnType<typeof reachOfNobody>) =>
      Effect.runPromise(
        findingsBlock(shown, 'en').pipe(withinReach(reach)) as unknown as Effect.Effect<unknown>
      )
    const served = app({ auth: { ...AUTH, organizations: {} }, tables: TABLES })
    const notRead = { value: { count: 0, detail: '' }, source: 'organisation findings' }
    expect(await cellFor(served, reachOfOrganization(served, { id: 'org-a' }))).toEqual(notRead)
    expect(await cellFor(served, reachOfNobody(served))).toEqual(notRead)
  })
})
