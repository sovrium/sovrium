/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  INSTANCE_ENGINE_VERSION_PATTERN,
  InstanceEngineInstallActionSchema,
} from './engine-install'

const decode = Schema.decodeUnknownSync(InstanceEngineInstallActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'installEngine',
  type: 'instance',
  operator: 'engineInstall',
  props,
})

describe('InstanceEngineInstallActionSchema', () => {
  test('accepts a release number written literally', () => {
    expect(decode(step({ version: '0.36.0' })).props.version).toBe('0.36.0')
    expect(decode(step({ version: '1.12.104' })).props.version).toBe('1.12.104')
  })

  test('accepts one whole template, as a reconcile loop passes the deployment engine', () => {
    expect(decode(step({ version: '{{loop.item.engineVersion}}' })).props.version).toBe(
      '{{loop.item.engineVersion}}'
    )
  })

  test('refuses a pre-release, a moving name, a tag and anything that could name another path', () => {
    for (const version of [
      '0.36.0-rc.1',
      'latest',
      'v0.36.0',
      '0.36',
      '0.36.0.1',
      '../0.36.0',
      '0.36.{{x}}',
      '',
    ]) {
      expect(() => decode(step({ version }))).toThrow()
    }
  })

  test('requires a version', () => {
    expect(() => decode(step({}))).toThrow()
  })

  test('the version rule is anchored at both ends', () => {
    expect(INSTANCE_ENGINE_VERSION_PATTERN.test('0.36.0\n')).toBe(false)
    expect(INSTANCE_ENGINE_VERSION_PATTERN.test(' 0.36.0')).toBe(false)
  })
})
