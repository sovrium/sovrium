/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The builder channel's schemas against the shared vectors.
 *
 * The desktop's native side reads the same file in its own contract test, so a
 * frame one side accepts and the other refuses fails on one side or the other
 * before the two ship apart.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  BUILDER_CHANNEL_VERSION,
  BUILDER_CONSENT_TTL_MS,
  BUILDER_LINE_LIMIT_BYTES,
  BUILDER_LOGO_MAX_BYTES,
  BUILDER_MALFORMED_RETRY_LIMIT,
  BUILDER_PANEL_COMMANDS,
  BUILDER_PANEL_EVENT,
  BUILDER_QUESTION_MAX_CHOICES,
  BuilderRenameFrameSchema,
  BuilderRenamedOkFrameSchema,
  BuilderRenamedRefusedFrameSchema,
  decodeBuilderInboundFrame,
  decodeBuilderOutboundFrame,
} from './builder-channel'
import vectors from './builder-channel-vectors.json'
import type { BuilderInboundFrame, BuilderOutboundFrame } from './builder-channel'

interface Vector {
  readonly frame: unknown
  readonly kind: string
  readonly why: string
}

/** What a side does with one parsed frame: its type, `foreign`, or `invalid`. */
const classify = (
  decode: typeof decodeBuilderInboundFrame | typeof decodeBuilderOutboundFrame,
  frame: unknown,
  key: string
): string => {
  const decoded = decode(frame)
  if (decoded._tag === 'None') return 'invalid'
  const value: BuilderInboundFrame | BuilderOutboundFrame = decoded.value
  return value.k === key ? value.type : 'foreign'
}

const nonEmpty = (name: string, items: readonly Vector[]): readonly Vector[] => {
  if (items.length === 0) throw new Error(`the vectors' ${name} table is empty`)
  return items
}

describe('builder channel: desktop → builder frames', () => {
  for (const vector of nonEmpty('inbound', vectors.inbound)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeBuilderInboundFrame, vector.frame, vectors.key)).toBe(vector.kind)
    })
  }
})

describe('builder channel: builder → desktop frames', () => {
  for (const vector of nonEmpty('outbound', vectors.outbound)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeBuilderOutboundFrame, vector.frame, vectors.key)).toBe(vector.kind)
    })
  }
})

describe('builder channel: the vectors cover every frame type', () => {
  test('each inbound type has an accepted vector', () => {
    const accepted = new Set(vectors.inbound.map((vector) => vector.kind))
    for (const type of [
      'hello',
      'provider',
      'message',
      'stop',
      'finish',
      'consent',
      'decline',
      'restore',
      'read',
      'check',
      'rename',
    ]) {
      expect(accepted.has(type)).toBe(true)
    }
  })

  test('each outbound type has an accepted vector', () => {
    const accepted = new Set(vectors.outbound.map((vector) => vector.kind))
    for (const type of [
      'ready',
      'plan',
      'content',
      'question',
      'confirm',
      'progress',
      'change',
      'stopped',
      'done',
      'error',
      'history',
      'conversation',
      'context',
      'checked',
      'renamed',
    ]) {
      expect(accepted.has(type)).toBe(true)
    }
  })

  test('both directions carry refused and foreign frames, so a decoder that accepts everything fails', () => {
    for (const table of [vectors.inbound, vectors.outbound]) {
      const kinds = table.map((vector) => vector.kind)
      expect(kinds).toContain('invalid')
      expect(kinds).toContain('foreign')
    }
  })
})

describe('builder channel: the frozen numbers', () => {
  test('version, limits and timings', () => {
    expect(BUILDER_CHANNEL_VERSION).toBe(1)
    expect(BUILDER_LINE_LIMIT_BYTES).toBe(262_144)
    expect(BUILDER_LOGO_MAX_BYTES).toBe(98_304)
    expect(BUILDER_CONSENT_TTL_MS).toBe(300_000)
    expect(BUILDER_MALFORMED_RETRY_LIMIT).toBe(3)
    expect(BUILDER_QUESTION_MAX_CHOICES).toBe(6)
  })

  test('a logo at the limit fits one line with the rest of `ready`', () => {
    const base64Length = Math.ceil(BUILDER_LOGO_MAX_BYTES / 3) * 4
    expect(base64Length + 4096).toBeLessThan(BUILDER_LINE_LIMIT_BYTES)
  })

  test("the panel's event and commands", () => {
    expect(BUILDER_PANEL_EVENT).toBe('builder:event')
    expect([...BUILDER_PANEL_COMMANDS]).toEqual([
      'builder_send',
      'builder_stop',
      'builder_finish',
      'builder_consent',
      'builder_decline',
      'builder_restore',
      'builder_read',
      'builder_rename',
    ])
  })
})

describe('builder channel: the rename frames', () => {
  const key = 'a'.repeat(64)
  const id = '5d6e7f80-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  const isRename = Schema.is(BuilderRenameFrameSchema)

  test('rename carries the name as typed, so a refused name gets an answer', () => {
    expect(isRename({ v: 1, k: key, type: 'rename', id, name: 'Atelier Lune & Fils' })).toBe(true)
    expect(isRename({ v: 1, k: key, type: 'rename', id, name: '   ' })).toBe(true)
    expect(isRename({ v: 1, k: key, type: 'rename', id, name: 'A'.repeat(101) })).toBe(true)
  })

  test('rename refuses an empty name, a name past 1,000 characters and a missing id', () => {
    expect(isRename({ v: 1, k: key, type: 'rename', id, name: '' })).toBe(false)
    expect(isRename({ v: 1, k: key, type: 'rename', id, name: 'A'.repeat(1001) })).toBe(false)
    expect(isRename({ v: 1, k: key, type: 'rename', name: 'Atelier Lune' })).toBe(false)
  })

  test('renamed answers ok, or a refusal with its code and sentence', () => {
    expect(
      Schema.is(BuilderRenamedOkFrameSchema)({ v: 1, k: key, type: 'renamed', id, ok: true })
    ).toBe(true)
    const refused = Schema.is(BuilderRenamedRefusedFrameSchema)
    expect(
      refused({
        v: 1,
        k: key,
        type: 'renamed',
        id,
        ok: false,
        code: 'invalid-name',
        text: 'A name fits on one line.',
      })
    ).toBe(true)
    expect(
      refused({ v: 1, k: key, type: 'renamed', id, ok: false, code: 'busy', text: 'Wait.' })
    ).toBe(false)
  })
})
