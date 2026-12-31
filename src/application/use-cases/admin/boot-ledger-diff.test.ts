/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { diffSnapshots, diffSnapshotsWithSecretChanges } from './boot-ledger-diff'

const connection = (clientId: string, clientSecret: string) => ({
  name: 'crm',
  connections: [{ name: 'crm', type: 'oauth2', props: { clientId, clientSecret } }],
})

const masked = (clientId: string, clientSecret: string) => ({
  stored: connection(clientId, clientSecret),
  redacted: connection(clientId, '***'),
})

describe('diffSnapshots', () => {
  test('one hunk per top-level key, the previous side first', () => {
    expect(
      diffSnapshots(
        { name: 'a', pages: [{ title: 'Old' }] },
        { name: 'a', pages: [{ title: 'New' }] }
      )
    ).toEqual(['@@ pages @@', '-pages[0].title: "Old"', '+pages[0].title: "New"'])
  })

  test('no predecessor, no diff', () => {
    expect(diffSnapshots(undefined, { name: 'a' })).toEqual([])
  })
})

describe('diffSnapshotsWithSecretChanges', () => {
  test('a rotated secret is one ~ line and no - or + line', () => {
    const lines = diffSnapshotsWithSecretChanges(masked('id', 'old-1'), masked('id', 'new-2'))
    expect(lines).toEqual([
      '@@ connections @@',
      '~connections[0].props.clientSecret: a secret value changed (not shown)',
    ])
    expect(lines.join('\n')).not.toContain('old-1')
    expect(lines.join('\n')).not.toContain('new-2')
  })

  test('a visible change and a hidden one share their hunk, in path order', () => {
    expect(
      diffSnapshotsWithSecretChanges(masked('$env.A', 'old-1'), masked('$env.B', 'new-2'))
    ).toEqual([
      '@@ connections @@',
      '-connections[0].props.clientId: "$env.A"',
      '+connections[0].props.clientId: "$env.B"',
      '~connections[0].props.clientSecret: a secret value changed (not shown)',
    ])
  })

  test('two equal versions differ in nothing', () => {
    expect(diffSnapshotsWithSecretChanges(masked('id', 's'), masked('id', 's'))).toEqual([])
  })
})
