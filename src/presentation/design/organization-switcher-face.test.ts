/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { organizationSwitcherFace } from './organization-switcher-face'

const words = {
  menu: 'Work in',
  open: 'Open an organisation',
  choose: 'Choose where to work',
  gone: '{organization} is closed. You still work in {current}.',
  goneChoose: '{organization} is closed. Choose another one.',
  removed: 'You can no longer work in {organization}. You still work in {current}.',
  removedChoose: 'You can no longer work in {organization}. Choose another one.',
  failed: 'Could not switch to {organization}.',
  owner: 'Owner',
  member: 'Member',
}
const larkfield = { id: 'a', name: 'Larkfield Joinery', role: 'member' } as const
const moorside = { id: 'b', name: 'Moorside Cabinets', role: 'owner' } as const
const faceOf = (own: Parameters<typeof organizationSwitcherFace>[0]) =>
  organizationSwitcherFace(own, words, 'planner')

describe('organizationSwitcherFace', () => {
  test('names the one she works in, her role there, and opens a menu', () => {
    expect(faceOf({ organizations: [larkfield, moorside], active: 'b', canCreate: false })).toEqual(
      { organization: moorside, title: 'Moorside Cabinets', detail: 'Owner', opens: true }
    )
  })

  test('is a name over the app when there is nothing else to choose', () => {
    expect(faceOf({ organizations: [larkfield], active: 'a', canCreate: false })).toEqual({
      organization: larkfield,
      title: 'Larkfield Joinery',
      detail: 'planner',
      opens: false,
    })
  })

  test('opens for a person of one who may open another', () => {
    expect(faceOf({ organizations: [larkfield], active: 'a', canCreate: true })).toMatchObject({
      detail: 'Member',
      opens: true,
    })
  })

  test('asks a person of one who works in none to choose', () => {
    expect(faceOf({ organizations: [larkfield], active: null, canCreate: false })).toEqual({
      organization: undefined,
      title: 'Choose where to work',
      detail: 'planner',
      opens: true,
    })
  })

  test('is nothing for a person of none', () => {
    expect(faceOf({ organizations: [], active: null, canCreate: true })).toBeUndefined()
  })
})
