/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { profileOf, readHostFacts } from './host-profile'
import { parseHostSeedRow, readHarnessUsers, withHarnessUsers } from './host-seed'

const viewer = { email: 'opsviewer@fernhill.example', name: 'Ops Viewer', role: 'admin-viewer' }

describe('the capture seed', () => {
  test('crm gets a console viewer from the harness table, not from its template', () => {
    expect(readHarnessUsers('crm')).toEqual([viewer])
    const facts = readHostFacts('crm', true)
    // The template is keyed by its slug, its stories by the tool it studies.
    expect(facts.appScenarios).toBe('docs/user-stories/template-apps/crm/behaviour/scenarios.json')
    const profile = profileOf(facts)
    expect(profile.viewerEmail).toBe(viewer.email)
    // Seeded with the role itself: no SQL grant needed.
    expect(profile.viewerNeedsGrant).toBe(false)
  })

  test('the accounts are appended to the copy, an address the template seeds is kept as written', () => {
    const merged = withHarnessUsers(
      {
        users: [
          { email: 'ines@x', name: 'Inès', role: 'admin' },
          { ...viewer, role: 'member' },
        ],
      },
      [viewer]
    )
    expect(merged.users).toEqual([
      { email: 'ines@x', name: 'Inès', role: 'admin' },
      { ...viewer, role: 'member' },
    ])
    expect(withHarnessUsers(undefined, [viewer]).users).toEqual([viewer])
  })

  test('a malformed row fails naming the table', () => {
    expect(() =>
      parseHostSeedRow({ users: [{ email: 'a' }] }, 'host-seed.json → airtable')
    ).toThrow('host-seed.json → airtable')
    expect(() => parseHostSeedRow({ users: [], extra: 1 }, 't')).toThrow()
  })
})
