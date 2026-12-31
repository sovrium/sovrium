/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignMotionSchema } from './motion'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignMotionSchema)(input, { onExcessProperty: 'error' })

describe('DesignMotionSchema', () => {
  test('carries both ladders under one key', () => {
    const motion = {
      durations: { fast: '120ms', base: '180ms', slow: '320ms' },
      easings: { default: 'cubic-bezier(0.2, 0, 0, 1)', enter: 'ease-out' },
    }

    expect(decode(motion)).toEqual(motion)
  })

  test('accepts one member without the others — declaring only durations is a real state', () => {
    expect(decode({ durations: { base: '180ms' } })).toEqual({ durations: { base: '180ms' } })
    expect(decode({ easings: { enter: 'ease-out' } })).toEqual({ easings: { enter: 'ease-out' } })
  })

  test('keyframes and animations are separate members, not reserved names in one record', () => {
    // `fadeIn` does not share a keyspace with `duration`, `easing` and
    // `keyframes`, told apart only by the shape of the value.
    const motion = {
      keyframes: { fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } } },
      animations: { fadeIn: true, modalOpen: { enabled: true, duration: '180ms' } },
    }

    expect(decode(motion)).toEqual(motion)
  })

  test('an animation may be NAMED `duration` — the keyspace is its own', () => {
    // `duration` may name an animation: the duration ladder has a member of its
    // own.
    expect(decode({ animations: { duration: true } })).toEqual({ animations: { duration: true } })
  })

  test('REFUSES an animation NAME as a duration step', () => {
    // `fadeIn: true` is a composed animation, not a rung of a duration ladder,
    // and one record admitting both would have nothing in the value to tell
    // them apart.
    expect(() => decode({ durations: { fadeIn: true } })).toThrow()
  })

  test('names the exact member in the key-shape message', () => {
    // Four members under one key means four different fixes, so the message has
    // to say which one it is about.
    expect(() => decode({ durations: { Fast: '1ms' } })).toThrow(/design\.motion\.durations/)
    expect(() => decode({ easings: { Enter: 'linear' } })).toThrow(/design\.motion\.easings/)
    expect(() => decode({ keyframes: { 'fade-in': {} } })).toThrow(/design\.motion\.keyframes/)
    expect(() => decode({ animations: { 'fade-in': true } })).toThrow(/design\.motion\.animations/)
  })

  test('refuses an unknown member rather than silently dropping it', () => {
    expect(() => decode({ transitions: {} })).toThrow()
  })
})
