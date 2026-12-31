/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRunAsConnections } from './connection-run-as-validation'

const personalDrive = { name: 'personal-drive', props: { scope: 'user' } }
const sharedDrive = { name: 'shared-drive', props: { scope: 'app' } }
const clientDrive = {
  name: 'client-drive',
  props: { scope: 'user', grantType: 'clientCredentials' },
}

const upload = (connection: string, runAs?: string) => ({
  name: 'upload-as-bot',
  ...(runAs === undefined ? {} : { runAs }),
  actions: [
    {
      name: 'outer',
      type: 'loop',
      props: { actions: [{ name: 'upload', type: 'http', props: { connection } }] },
    },
  ],
})

describe('validateRunAsConnections', () => {
  test('refuses a runAs automation whose step, at any depth, names a per-user connection', () => {
    const verdict = validateRunAsConnections({
      connections: [personalDrive],
      automations: [upload('personal-drive', 'bot@desk.example')],
    })
    expect(verdict).toContain('runAs')
    expect(verdict).toContain('personal-drive')
    expect(verdict).toContain('upload-as-bot')
  })

  test('accepts the same step without runAs, an app connection, and a client-credentials one', () => {
    expect(
      validateRunAsConnections({
        connections: [personalDrive],
        automations: [upload('personal-drive')],
      })
    ).toBe(true)
    for (const connection of [sharedDrive, clientDrive]) {
      expect(
        validateRunAsConnections({
          connections: [connection],
          automations: [upload(connection.name, 'bot@desk.example')],
        })
      ).toBe(true)
    }
  })
})
