/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CliExit } from '@/cli/runtime/run-command'
import { clashPrefixOf, refuseClashes } from './plan-merge'

const stopOf = (...clash: Parameters<typeof refuseClashes>): CliExit => {
  try {
    refuseClashes(...clash)
  } catch (stop) {
    if (stop instanceof CliExit) return stop
  }
  throw new Error('nothing was refused')
}

describe('refuseClashes', () => {
  test('a table named after its file is freed by renaming the file', () => {
    const stop = stopOf('table', ['contacts'], true)
    expect(stop.stderr).toBe(
      `Error: The config already has a table named "contacts", so the import changed nothing.

  An import never merges into or overwrites an existing table. A table takes the name of its file:
  rename the file and import it again, or import under new names with --prefix <p>,
  e.g. --prefix imported_, or rename the existing table first.`
    )
    expect(stop.refused).toEqual({ reason: 'name-taken', kind: 'table', names: ['contacts'] })
    expect(clashPrefixOf(stop)).toBe('imported_')
  })

  test('a table read from a tool names the prefix only', () => {
    const stop = stopOf('table', ['deals', 'people'])
    expect(stop.stderr).toContain('already has tables named "deals", "people"')
    expect(stop.stderr).not.toContain('rename the file')
    expect(clashPrefixOf(stop)).toBe('imported_')
  })

  test('an automation, a form and a bucket say their kind, a bucket with no prefix', () => {
    expect(clashPrefixOf(stopOf('automation', ['sync']))).toBe('n8n-')
    expect(stopOf('form', ['contact']).refused).toMatchObject({ kind: 'form', names: ['contact'] })
    const bucket = stopOf('bucket', ['avatars'])
    expect(bucket.stderr).toContain('Rename the existing bucket first.')
    expect(clashPrefixOf(bucket)).toBeUndefined()
  })

  test('nothing taken, nothing refused', () => {
    expect(() => refuseClashes('table', [])).not.toThrow()
  })
})
