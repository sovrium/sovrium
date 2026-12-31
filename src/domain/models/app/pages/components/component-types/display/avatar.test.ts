/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AvatarTypeLiteral, avatarFields } from './avatar'

const decode = Schema.decodeUnknownSync(Schema.Struct(avatarFields))

describe('AvatarTypeLiteral', () => {
  test('decodes "avatar"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(AvatarTypeLiteral)('avatar')).toBe('avatar')
  })

  test('refuses a neighbouring name', () => {
    expect(() => Schema.decodeUnknownSync(AvatarTypeLiteral)('avatar-group')).toThrow()
  })
})

describe('avatarFields: the minimum', () => {
  test('every key is optional — a bare avatar draws the empty disc', () => {
    // The last rung of the fallback chain is reachable from a config that
    // declares nothing at all, so the empty struct has to decode. If a key ever
    // becomes required this test is the one that says so.
    expect(() => decode({})).not.toThrow()
  })

  test('needs only a label to be a readable avatar', () => {
    expect(decode({ label: 'Ada Lovelace' }).label).toBe('Ada Lovelace')
  })
})

describe('avatarFields: the fallback chain', () => {
  test('refuses an empty src, initials or label', () => {
    // Each rung exists to be READ. An empty string at any of them is not a
    // shorter rung, it is a rung that draws nothing while claiming to be there.
    expect(() => decode({ src: '' })).toThrow()
    expect(() => decode({ initials: '' })).toThrow()
    expect(() => decode({ label: '' })).toThrow()
  })

  test('accepts an EMPTY alt, which is how a decorative avatar is marked', () => {
    // `alt` carries no length check, unlike its three neighbours: empty alt text
    // is the HTML convention for "this image says nothing a reader needs".
    expect(decode({ src: '/uploads/ada.avif', alt: '' }).alt).toBe('')
  })
})

describe('avatarFields: the closed vocabularies', () => {
  test('decodes the three sizes', () => {
    expect(decode({ size: 'sm' }).size).toBe('sm')
    expect(decode({ size: 'default' }).size).toBe('default')
    expect(decode({ size: 'lg' }).size).toBe('lg')
  })

  test('refuses a size outside the ladder', () => {
    // A free pixel value is refused by design — the status dot, the overlap and
    // the initials type step are all derived from the rung.
    expect(() => decode({ size: 'xl' })).toThrow()
    expect(() => decode({ size: 48 })).toThrow()
  })

  test('decodes the four presence states', () => {
    expect(decode({ status: 'online' }).status).toBe('online')
    expect(decode({ status: 'away' }).status).toBe('away')
    expect(decode({ status: 'busy' }).status).toBe('busy')
    expect(decode({ status: 'offline' }).status).toBe('offline')
  })

  test('refuses a presence state outside the four', () => {
    expect(() => decode({ status: 'idle' })).toThrow()
  })

  test('decodes both shapes and refuses a third', () => {
    expect(decode({ shape: 'circle' }).shape).toBe('circle')
    expect(decode({ shape: 'square' }).shape).toBe('square')
    expect(() => decode({ shape: 'rounded' })).toThrow()
  })
})

describe('avatarFields: the group', () => {
  test('accepts a group of members', () => {
    const decoded = decode({
      items: [{ label: 'Ada Lovelace' }, { label: 'Grace Hopper', status: 'busy' }],
    })
    expect(decoded.items?.length).toBe(2)
    expect(decoded.items?.[1]?.status).toBe('busy')
  })

  test('refuses an empty group', () => {
    // `items` present is what MAKES this a group, so an empty one says "this is
    // a group" and then names nobody — an empty box with no reading. Same
    // minimum, for the same reason, as `description-list.items` and `kbd.keys`
    // next door.
    expect(() => decode({ items: [] })).toThrow()
  })

  test('a member is held to the same emptiness rules as the component', () => {
    expect(() => decode({ items: [{ label: '' }] })).toThrow()
    expect(() => decode({ items: [{ src: '' }] })).toThrow()
    expect(() => decode({ items: [{ status: 'idle' }] })).toThrow()
  })

  test('refuses a non-positive overflow threshold', () => {
    // `max: 0` would collapse every member into the `+N` disc, which is a stack
    // of nothing but its own overflow counter.
    expect(() => decode({ max: 0 })).toThrow()
    expect(() => decode({ max: -1 })).toThrow()
  })

  test('accepts a positive overflow threshold', () => {
    expect(decode({ max: 3 }).max).toBe(3)
  })

  test('the single-avatar keys are INERT under a group, not refused', () => {
    // The module docstring says so explicitly: `src`, `initials`, `alt` and
    // `status` are read per item once `items` is declared, and the top-level
    // ones simply go unread. That is a render-time reading the schema
    // deliberately does not encode — nothing an author wrote is destroyed, so
    // the catalogue's refusal rule does not apply.
    expect(() =>
      decode({
        items: [{ label: 'Ada Lovelace' }],
        src: '/uploads/ada.avif',
        initials: 'AL',
        alt: 'Ada',
        status: 'online',
      })
    ).not.toThrow()
  })
})

describe('avatarFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      src: '$record.photo',
      alt: 'Ada at the 2026 offsite',
      initials: 'AL',
      label: 'Ada Lovelace',
      size: 'lg',
      shape: 'square',
      status: 'away',
      items: [{ label: 'Ada Lovelace', initials: 'AL' }, { label: 'Grace Hopper' }],
      max: 5,
      visibility: { roles: ['admin'] },
    })
    expect(decoded.label).toBe('Ada Lovelace')
    expect(decoded.size).toBe('lg')
    expect(decoded.shape).toBe('square')
    expect(decoded.max).toBe(5)
    expect(decoded.items?.[0]?.initials).toBe('AL')
  })
})

describe('avatarFields: max is a count', () => {
  /**
   * `max` counts members, so a fraction names no group. The neighbouring
   * `textarea.rows` and `textarea.maxLength` refuse one too: the three keys
   * have the same shape.
   */
  test('a fractional member count is refused', () => {
    expect(() => decode({ max: 3 })).not.toThrow()
    expect(() => decode({ max: 2.5 })).toThrow()
    expect(() => decode({ max: 0 })).toThrow()
  })
})

describe('avatarFields: a group read from records', () => {
  test('a join table bound through dataSource names its members by userField', () => {
    const decoded = decode({
      label: 'Attendees',
      dataSource: {
        table: 'attendances',
        filter: [{ field: 'event', operator: 'eq', value: '$record.id' }],
      },
      userField: 'attendee',
      max: 5,
    })
    expect(decoded.dataSource?.table).toBe('attendances')
    expect(decoded.userField).toBe('attendee')
  })

  test('a multi-person field of the bound record is read through users', () => {
    expect(decode({ label: 'Crew', users: '$record.crew', max: 3 }).users).toBe('$record.crew')
  })

  test('an empty person field or people reference is refused', () => {
    expect(() => decode({ userField: '' })).toThrow()
    expect(() => decode({ users: '' })).toThrow()
  })
})
