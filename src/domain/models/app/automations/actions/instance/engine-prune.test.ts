/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceEnginePruneActionSchema } from './engine-prune'

const decode = Schema.decodeUnknownSync(InstanceEnginePruneActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'pruneEngines',
  type: 'instance',
  operator: 'enginePrune',
  props,
})

describe('InstanceEnginePruneActionSchema', () => {
  test('accepts an empty keep list: only what a release links survives', () => {
    expect(decode(step({ keep: [] })).props.keep).toEqual([])
  })

  test('accepts release numbers to keep, or one whole template', () => {
    expect(decode(step({ keep: ['0.35.0', '0.36.0'] })).props.keep).toEqual(['0.35.0', '0.36.0'])
    expect(decode(step({ keep: '{{steps.newest.output}}' })).props.keep).toBe(
      '{{steps.newest.output}}'
    )
  })

  test('refuses a keep entry that is not a release number', () => {
    for (const version of ['latest', '0.36.0-rc.1', '../0.35.0']) {
      expect(() => decode(step({ keep: [version] }))).toThrow()
    }
  })

  test('requires keep, so removing every unlinked version is never an accident of omission', () => {
    expect(() => decode(step({}))).toThrow()
  })
})
