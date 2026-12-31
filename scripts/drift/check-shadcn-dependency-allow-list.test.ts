/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateAllowList,
  runShadcnDependencyAllowList,
} from './check-shadcn-dependency-allow-list'

const dialog = [
  '@radix-ui/react-dialog@1.3.0',
  '',
  { dependencies: { '@radix-ui/primitive': '1.2.0' } },
]
const primitive = ['@radix-ui/primitive@1.2.0', '', {}]
const cmdk = ['cmdk@1.1.1', '', { dependencies: { '@radix-ui/react-dialog': '^1.1.6' } }]

describe('Shadcn Dependency Allow-List (lockfile half of gate 3)', () => {
  test('the real lockfile is green, with or without cmdk', () => {
    expect(runShadcnDependencyAllowList().ok).toBe(true)
  })

  test('no Radix at all passes trivially', () => {
    expect(
      evaluateAllowList({ workspaces: { '': { dependencies: { react: '19' } } }, packages: {} }).ok
    ).toBe(true)
  })

  test('Radix carried by cmdk only passes', () => {
    const outcome = evaluateAllowList({
      workspaces: { '': { dependencies: { cmdk: '1.1.1' } } },
      packages: { cmdk, '@radix-ui/react-dialog': dialog, '@radix-ui/primitive': primitive },
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.radix).toBe(2)
  })

  test('(a) a workspace naming Radix directly fails', () => {
    const outcome = evaluateAllowList({
      workspaces: { '': { dependencies: { '@radix-ui/react-popover': '1' } } },
      packages: {},
    })
    expect(outcome.report).toContain('(a) DIRECT')
  })

  test('(b) a second library carrying Radix fails, nested keys included', () => {
    const outcome = evaluateAllowList({
      workspaces: {},
      packages: {
        vaul: ['vaul@1.1.2', '', { dependencies: { '@radix-ui/react-dialog': '^1' } }],
        'vaul/@radix-ui/react-dialog': dialog,
      },
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(b) TRANSITIVE: vaul')
  })
})
