/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { profileOf } from './host-profile'
import { orphanReasonOf, planOf, plannedStates } from './orphans'
import { decodeScenarioFile } from './scenario-schema'

const file = decodeScenarioFile(
  {
    matrix: { viewports: ['desktop'], schemes: ['light'] },
    scenarios: [
      {
        id: 'every-console-route',
        as: 'admin',
        forEach: { consoleRoutes: { include: ['static'] } },
        steps: [{ shot: { state: 'default', mode: 'full' } }],
      },
      {
        id: 'every-component-page',
        as: 'admin',
        forEach: { consoleRoutes: { include: ['components'] } },
        steps: [{ shot: { state: 'default', mode: 'full' } }],
      },
      {
        id: 'seeded-only',
        as: 'admin',
        datasets: ['seeded'],
        steps: [{ goto: { path: '/' } }, { shot: { state: 'a', mode: 'full' } }],
      },
      {
        id: 'viewer-only',
        as: 'viewer',
        requires: { roles: ['viewer'] },
        steps: [{ goto: { path: '/' } }, { shot: { state: 'a', mode: 'full' } }],
      },
      {
        id: 'faults',
        as: 'admin',
        forEach: 'consoleSources',
        faults: ['source-500', 'source-loading'],
        steps: [{ shot: { state: 'fault', mode: 'full' } }],
      },
    ],
  },
  'x.json'
)

const profile = profileOf({
  host: 'inventory',
  kind: 'template',
  dir: 'src/templates/inventory',
  hasSeed: true,
  hasAuth: true,
  seedUsers: [{ email: 'a@x.example', role: 'admin' }],
})
const plan = planOf([{ host: 'inventory', sources: [{ kind: 'console', file }], profile }])
const record = (over: Partial<Parameters<typeof orphanReasonOf>[0]>) => ({
  host: 'inventory',
  scenario: 'every-console-route',
  state: 'default',
  dataset: 'seeded' as const,
  item: 'users',
  ...over,
})

describe('orphanReasonOf', () => {
  test('a planned record has no reason', () => {
    expect(orphanReasonOf(record({}), plan)).toBeUndefined()
    expect(
      orphanReasonOf(record({ scenario: 'faults', state: 'source-500', item: 'home--x' }), plan)
    ).toBeUndefined()
  })

  test('each kind of orphan names its reason', () => {
    expect(orphanReasonOf(record({ scenario: 'gone' }), plan)).toBe('scenario removed')
    expect(orphanReasonOf(record({ state: 'old-state' }), plan)).toBe('state removed')
    expect(
      orphanReasonOf(record({ scenario: 'seeded-only', state: 'a', dataset: 'empty' }), plan)
    ).toBe('dataset removed')
    expect(orphanReasonOf(record({ scenario: 'viewer-only', state: 'a' }), plan)).toBe(
      'host excluded by requires'
    )
    expect(orphanReasonOf(record({ item: 'design-system-components-hero' }), plan)).toBe(
      'item no longer walked'
    )
  })

  test('a record left by a deleted per-type UI-kit page reads as orphaned', () => {
    expect(
      orphanReasonOf(
        record({ scenario: 'every-component-page', item: 'design-system-ui-kit-button' }),
        plan
      )
    ).toBe('item no longer walked')
  })
})

describe('plannedStates', () => {
  test('a fault template photographs one state per preset', () => {
    const faults = file.scenarios.find((s) => s.id === 'faults')
    expect([...(faults === undefined ? [] : plannedStates(faults))]).toEqual([
      'source-500',
      'source-loading',
    ])
  })
})
