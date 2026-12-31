/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { unknownNameIn } from '@/domain/kernel/config-parsing/unknown-name'
import {
  createLinkRequestSchema,
  linkMutationConflictSchema,
  updateLinkRequestSchema,
} from './mutations'

describe('createLinkRequestSchema', () => {
  describe('Valid requests', () => {
    test('should accept the minimum a link needs to resolve', () => {
      // GIVEN: a slug and a destination — everything else has a sensible absence
      const parsed = decodeOrThrow(createLinkRequestSchema)({
        slug: 'spring-promo',
        destination: 'https://example.com/pricing',
      })
      expect(parsed.slug).toBe('spring-promo')
    })

    test('should accept the full form an operator can fill in', () => {
      const parsed = decodeOrThrow(createLinkRequestSchema)({
        slug: 'q3-launch',
        destination: 'https://example.com/launch',
        title: 'Q3 launch',
        tags: ['q3-launch'],
        notes: 'Retire after Q4.',
        validUntil: '2026-09-30T23:59:59.000Z',
        maxClicks: 5000,
        utmSource: 'linkedin',
      })
      expect(parsed.maxClicks).toBe(5000)
      expect(parsed.utmSource).toBe('linkedin')
    })
  })

  describe('Invalid requests', () => {
    test('should reject a malformed slug at the API boundary', () => {
      // GIVEN: this is untrusted input on the other side of the layer line from
      // the config schema. The two must agree, and the E2E specs assert they do —
      // but each has to validate on its own.
      expect(() =>
        decodeOrThrow(createLinkRequestSchema)({
          slug: 'Spring.Promo',
          destination: 'https://x.example',
        })
      ).toThrow()
    })

    test('should reject a request with no destination', () => {
      expect(() => decodeOrThrow(createLinkRequestSchema)({ slug: 'a' })).toThrow()
    })

    test('should reject an empty destination', () => {
      expect(() => decodeOrThrow(createLinkRequestSchema)({ slug: 'a', destination: '' })).toThrow()
    })

    test('should reject a non-positive click cap', () => {
      expect(() =>
        decodeOrThrow(createLinkRequestSchema)({ slug: 'a', destination: '/x', maxClicks: 0 })
      ).toThrow()
    })

    test('should reject more than twenty tags', () => {
      const tags = Array.from({ length: 21 }, (_, i) => `t-${String(i)}`)
      expect(() =>
        decodeOrThrow(createLinkRequestSchema)({ slug: 'a', destination: '/x', tags })
      ).toThrow()
    })
  })
})

describe('createLinkRequestSchema — destination vs targets', () => {
  test('should accept a multi-target link, so a console-minted link can be an A/B test', () => {
    // GIVEN: the read contracts expose `targets` and the resolver rotates
    // between them. Without this on the WRITE side an operator could SEE a split
    // but never create one — making variant analytics unreachable for exactly
    // the links they would run an experiment on.
    const parsed = decodeOrThrow(createLinkRequestSchema)({
      slug: 'experiment',
      targets: [{ to: 'https://example.com/a', weight: 3 }, { to: 'https://example.com/b' }],
    })
    expect(parsed.targets).toHaveLength(2)
  })

  test('should reject declaring both destination and targets', () => {
    // GIVEN: `destination` is shorthand for a one-element list, so both together
    // leave no answer to which wins — the same rule the config schema enforces
    expect(() =>
      decodeOrThrow(createLinkRequestSchema)({
        slug: 'a',
        destination: 'https://example.com/a',
        targets: [{ to: 'https://example.com/b' }],
      })
    ).toThrow()
  })

  test('should reject declaring neither', () => {
    expect(() =>
      decodeOrThrow(createLinkRequestSchema)({ slug: 'a', title: 'Untargeted' })
    ).toThrow()
  })

  test('should reject an empty target list', () => {
    expect(() => decodeOrThrow(createLinkRequestSchema)({ slug: 'a', targets: [] })).toThrow()
  })

  test('should reject a zero weight, which would silently leave the rotation', () => {
    expect(() =>
      decodeOrThrow(createLinkRequestSchema)({
        slug: 'a',
        targets: [{ to: 'https://example.com/a', weight: 0 }],
      })
    ).toThrow()
  })
})

describe('updateLinkRequestSchema', () => {
  test('should accept an empty patch as a no-op rather than rejecting it', () => {
    // GIVEN: a form that submits every field it knows about will send an empty
    // object when nothing changed. Rejecting that would turn a harmless
    // double-submit into an error the operator has to interpret.
    expect(decodeOrThrow(updateLinkRequestSchema)({})).toEqual({})
  })

  test('takes the slug a link is sent back with, and holds it to nothing', () => {
    // GIVEN: click events are keyed on the slug, and every share of the old
    // address is already in the world, so a link keeps its slug: the route
    // reads it off the address and never off the body.
    const parsed = decodeOrThrow(updateLinkRequestSchema)({ slug: 'minted', destination: '/x' })
    expect(parsed.destination).toBe('/x')
  })

  test('should refuse a name neither mutation takes, a target’s included', () => {
    const minted = unknownNameIn(createLinkRequestSchema)
    expect(minted({ slug: 'a', destination: '/x', expiresAt: 'soon' })?.path).toBe('expiresAt')
    expect(minted({ slug: 'a', targets: [{ to: '/x', wieght: 2 }] })?.path).toBe(
      'targets[0].wieght'
    )
    expect(unknownNameIn(updateLinkRequestSchema)({ disabled: true })?.path).toBe('disabled')
  })

  test('should distinguish clearing a field from leaving it alone', () => {
    // GIVEN: the distinction that makes PATCH usable. Absent means "leave as is";
    // null means "clear". Collapsing them would make it impossible to remove an
    // expiry once set — precisely the edit made when a campaign is extended.
    const cleared = decodeOrThrow(updateLinkRequestSchema)({ validUntil: null })
    expect(cleared).toHaveProperty('validUntil')
    expect(cleared.validUntil).toBeNull()

    const untouched = decodeOrThrow(updateLinkRequestSchema)({ destination: '/x' })
    expect(untouched).not.toHaveProperty('validUntil')
  })

  test('should accept a lifecycle extension — the common operator edit', () => {
    const parsed = decodeOrThrow(updateLinkRequestSchema)({
      validUntil: '2027-01-01T00:00:00.000Z',
    })
    expect(parsed.validUntil).toBe('2027-01-01T00:00:00.000Z')
  })
})

describe('linkMutationConflictSchema', () => {
  test('should carry a stable code so the console need not parse prose', () => {
    // GIVEN: the two refusals call for different operator actions — "edit the
    // file" versus "pick another name" — and a UI that told them apart by
    // string-matching a message would break on the first copy edit
    const parsed = decodeOrThrow(linkMutationConflictSchema)({
      success: false,
      code: 'LINK_IS_CONFIG_DECLARED',
      message:
        "slug 'promo' is declared in app.links[] and cannot be overridden from the dashboard",
    })
    expect(parsed.code).toBe('LINK_IS_CONFIG_DECLARED')
  })

  test.each(['LINK_IS_CONFIG_DECLARED', 'LINK_SLUG_TAKEN', 'LINK_RESERVED_SLUG'])(
    'should accept the refusal code %p',
    (code) => {
      expect(
        decodeOrThrow(linkMutationConflictSchema)({ success: false, code, message: 'refused' }).code
      ).toBe(code)
    }
  )

  test('should carry the field a taken slug is about, with its message', () => {
    // GIVEN: a form that minted the slug needs to draw the refusal under the
    // Slug control, not in a toast covering it
    const parsed = decodeOrThrow(linkMutationConflictSchema)({
      success: false,
      code: 'LINK_SLUG_TAKEN',
      message: "Link 'webinar' already exists.",
      errors: [{ field: 'slug', message: 'This slug is already taken. Choose another one.' }],
    })
    expect(parsed.errors).toEqual([
      { field: 'slug', message: 'This slug is already taken. Choose another one.' },
    ])
  })

  test('should decode a conflict that names no field', () => {
    // GIVEN: a config-declared link is refused as a whole, about no one field
    const parsed = decodeOrThrow(linkMutationConflictSchema)({
      success: false,
      code: 'LINK_IS_CONFIG_DECLARED',
      message: 'refused',
    })
    expect(parsed.errors).toBeUndefined()
  })

  test('should reject a field entry with no message', () => {
    expect(() =>
      decodeOrThrow(linkMutationConflictSchema)({
        success: false,
        code: 'LINK_SLUG_TAKEN',
        message: 'x',
        errors: [{ field: 'slug' }],
      })
    ).toThrow()
  })

  test('should reject a success-shaped conflict', () => {
    // GIVEN: `success` is pinned to false. A conflict body that could claim
    // success would let a client treat a refusal as a write.
    expect(() =>
      decodeOrThrow(linkMutationConflictSchema)({
        success: true,
        code: 'LINK_SLUG_TAKEN',
        message: 'x',
      })
    ).toThrow()
  })
})
