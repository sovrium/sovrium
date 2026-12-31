/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceApplyActionSchema } from './apply'

const decode = Schema.decodeUnknownSync(InstanceApplyActionSchema)
const signature = { keyId: 'cloud-2026', algorithm: 'ed25519', value: 'c2lnbmF0dXJl' }
const step = (props: Record<string, unknown>) => ({
  name: 'applyRelease',
  type: 'instance',
  operator: 'apply',
  props: {
    slug: 'crm',
    bundle: { objectKey: 'bundles/crm/r42.tar.gz' },
    signature,
    revision: 'r42',
    env: { PORT: '5201', DATABASE_URL: 'postgres://crm@db/crm' },
    ...props,
  },
})

describe('InstanceApplyActionSchema', () => {
  test('accepts a bundle by object key or inline as base64', () => {
    expect(decode(step({})).props.revision).toBe('r42')
    expect(decode(step({ bundle: { base64: 'H4sIAAAA' } })).props.bundle).toEqual({
      base64: 'H4sIAAAA',
    })
  })

  test('accepts env as one whole template resolved at run time', () => {
    expect(decode(step({ env: '{{loop.item.env}}' })).props.env).toBe('{{loop.item.env}}')
  })

  test('refuses a revision that is not a safe directory name', () => {
    for (const revision of ['../r1', '.hidden', 'a/b', '', 'r'.repeat(65)]) {
      expect(() => decode(step({ revision }))).toThrow()
    }
  })

  test('refuses an env name that is not UPPER_SNAKE_CASE, and a value holding a line break', () => {
    expect(() => decode(step({ env: { 'lower-case': 'x' } }))).toThrow()
    expect(() => decode(step({ env: { PORT: '5201\nEXTRA=1' } }))).toThrow()
  })

  test('accepts only the ed25519 algorithm', () => {
    expect(() => decode(step({ signature: { ...signature, algorithm: 'rsa' } }))).toThrow()
  })

  test('takes no engine by default, and an engine named by a release number or a template', () => {
    expect(decode(step({})).props.engine).toBeUndefined()
    expect(decode(step({ engine: { version: '0.36.0' } })).props.engine).toEqual({
      version: '0.36.0',
    })
    expect(
      decode(step({ engine: { version: '{{loop.item.engineVersion}}' } })).props.engine
    ).toEqual({
      version: '{{loop.item.engineVersion}}',
    })
  })

  test('refuses an engine that is not a release number', () => {
    for (const version of ['0.36.0-rc.1', 'latest', 'v0.36.0', '0.36', '../0.36.0']) {
      expect(() => decode(step({ engine: { version } }))).toThrow()
    }
  })
})
