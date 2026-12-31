/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { APP_SEED_DESTRUCTIVE_MODES, APP_SEED_MODES, AppSeedActionSchema } from './seed'

const decode = Schema.decodeUnknownSync(AppSeedActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'reset',
  type: 'app',
  operator: 'seed',
  props,
})

describe('AppSeedActionSchema', () => {
  test('accepts the nightly reset a demo template declares: one step, mode reset', () => {
    const props = decode(step({ mode: 'reset' })).props
    expect(props.mode).toBe('reset')
    expect(props.tables).toBeUndefined()
    expect(props.dryRun).toBeUndefined()
  })

  test('accepts each of the four modes', () => {
    for (const mode of APP_SEED_MODES) {
      expect(decode(step({ mode })).props.mode).toBe(mode)
    }
  })

  test('accepts every option written literally', () => {
    const props = decode(
      step({
        mode: 'replace',
        tables: ['companies', 'Open Deals'],
        today: '2026-10-23',
        dryRun: true,
      })
    ).props
    expect(props.tables).toEqual(['companies', 'Open Deals'])
    expect(props.today).toBe('2026-10-23')
    expect(props.dryRun).toBe(true)
  })

  test('accepts today and dryRun as one whole template', () => {
    const props = decode(
      step({ mode: 'upsert', today: '{{trigger.data.today}}', dryRun: '{{trigger.data.preview}}' })
    ).props
    expect(props.today).toBe('{{trigger.data.today}}')
    expect(props.dryRun).toBe('{{trigger.data.preview}}')
  })

  test('requires a mode: a step that could delete data says so', () => {
    expect(() => decode(step({}))).toThrow()
  })

  test('refuses a mode written as a template: the gate reads it at boot', () => {
    for (const mode of ['{{trigger.data.mode}}', 'truncate', 'RESET']) {
      expect(() => decode(step({ mode }))).toThrow()
    }
  })

  test('refuses tables with reset, which covers every table', () => {
    expect(() => decode(step({ mode: 'reset', tables: ['companies'] }))).toThrow(/every table/)
    expect(decode(step({ mode: 'replace', tables: ['companies'] })).props.tables).toEqual([
      'companies',
    ])
  })

  test('refuses an empty table list, a table name that could name a path, and a malformed day', () => {
    expect(() => decode(step({ mode: 'upsert', tables: [] }))).toThrow()
    expect(() => decode(step({ mode: 'upsert', tables: ['../users'] }))).toThrow()
    expect(() => decode(step({ mode: 'upsert', today: '23/10/2026' }))).toThrow()
  })

  test('replace and reset are the destructive modes', () => {
    expect([...APP_SEED_DESTRUCTIVE_MODES].toSorted()).toEqual(['replace', 'reset'])
  })
})
