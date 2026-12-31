/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getCommandHelp } from './command-help'

describe('getCommandHelp', () => {
  test('init help lists the URL and bundle sources with the sub-flags they share', () => {
    const help = getCommandHelp('init') ?? ''
    for (const flag of [
      '--from-url <url>',
      '--from-bundle <source>',
      '--inspect',
      '--expect-sha256 <hex>',
      '--with-demo-data',
      '--git',
    ]) {
      expect(help).toContain(flag)
    }
    expect(help).toContain('sovrium init ./crm --from-url https://')
    expect(help).toContain('sovrium init --from-bundle ')
    expect(help).toContain('--inspect                     With --from-url or --from-bundle')
    expect(help).toContain('--expect-sha256 <hex>         With --from-url or --from-bundle')
  })

  test('admin reset-password answers with its own usage, not admin create', () => {
    const help = getCommandHelp('admin', 'reset-password') ?? ''
    expect(help).toStartWith('Usage: sovrium admin reset-password <email> [config] [options]')
    expect(help).not.toContain('--password <value>')
  })

  test('admin create, and admin with no verb, answer with the create help', () => {
    const create = getCommandHelp('admin', 'create')
    expect(create).toStartWith('Usage: sovrium admin create <email>')
    expect(getCommandHelp('admin')).toBe(create)
    expect(getCommandHelp('admin', 'unknown-verb')).toBe(create)
  })

  test('a command without help of its own answers undefined', () => {
    expect(getCommandHelp('version')).toBeUndefined()
  })
})
