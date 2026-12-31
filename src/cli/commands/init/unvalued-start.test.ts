/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { initFlags } from '@/cli/commands/init'
import { parseFlags } from '@/cli/runtime/flag-schema'
import { unvaluedStartOf } from './unvalued-start'

const refusalFor = (...argv: readonly string[]) =>
  unvaluedStartOf(parseFlags(initFlags, ['init', './shop', ...argv]))

describe('unvaluedStartOf', () => {
  test('refuses each flag given no value, in either spelling, before another flag too', () => {
    for (const flag of ['--from', '--from-url', '--from-bundle', '--expect-sha256']) {
      for (const typed of [[flag], [`${flag}=`], [flag, '--git'], [flag, ''], [`${flag}= `]]) {
        expect(refusalFor(...typed)?.headline, typed.join(' ')).toStartWith(`${flag} was given no `)
      }
    }
  })

  test('says what the flag takes, --from naming its sources', () => {
    expect(refusalFor('--from')?.detail).toContain('  airtable:<baseId>')
    expect(refusalFor('--from')?.detail).toContain('  notion:<databaseId>')
    expect(refusalFor('--from-url')?.detail.join(' ')).toContain('https://')
  })

  test('lets through a flag with its value, and a line with none of them', () => {
    expect(refusalFor('--git')).toBeUndefined()
    expect(refusalFor('--from', 'airtable:appX9kQ2vLmN7')).toBeUndefined()
    expect(
      refusalFor('--from-url=https://example.com/app.yaml', '--expect-sha256', '9d95')
    ).toBeUndefined()
  })
})
