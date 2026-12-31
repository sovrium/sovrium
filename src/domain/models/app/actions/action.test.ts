/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from './action'

const wait = { type: 'delay', operator: 'wait', props: { duration: '30s' } } as const

describe('ActionSchema (the action body of a reusable template)', () => {
  const decode = Schema.decodeUnknownSync(ActionSchema)
  const encode = Schema.encodeSync(ActionSchema)

  test('accepts a nameless action, injecting the placeholder step name', () => {
    // The step name comes from the `$ref` call site, so the template body
    // validates against the automation union with a synthetic one.
    expect(decode(wait)).toEqual({ ...wait, name: 'templateAction' })
  })

  test('keeps a step name the template does declare', () => {
    expect(decode({ ...wait, name: 'coolOff' }).name).toBe('coolOff')
  })

  test('strips the injected placeholder on encode, and only that', () => {
    expect(encode(decode(wait))).toEqual(wait)
    expect(encode(decode({ ...wait, name: 'coolOff' }))).toEqual({ ...wait, name: 'coolOff' })
  })

  test('refuses an action type the automation union does not declare', () => {
    expect(() => decode({ type: 'teleport', operator: 'now', props: {} })).toThrow()
  })
})
