/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ImageTypeLiteral, imageFields } from './image'

describe('ImageTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(ImageTypeLiteral)

  test('should accept "image"', () => {
    expect(decode('image')).toBe('image')
  })

  test('should reject other values', () => {
    expect(() => decode('img')).toThrow()
  })
})

describe('imageFields', () => {
  test('decodes variant, props and refuses an invalid variant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(imageFields))
    expect(decode({ variant: 'avatar', props: { src: '/img/me.avif', alt: 'Me' } })).toEqual({
      variant: 'avatar',
      props: { src: '/img/me.avif', alt: 'Me' },
    })
    expect(() => decode({ variant: 'banner' })).toThrow('at ["variant"]')
  })
})

describe('imageFields.inlineSvg', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(imageFields))

  test.each([
    '/plan.svg',
    '/plans/first-floor.svg',
    '/plans/First_Floor.v2.SVG',
    '/apis/plan.svg',
    '/_drawings/plan.svg',
  ])('accepts the literal public path %s', (inlineSvg) => {
    expect(decode({ inlineSvg })).toEqual({ inlineSvg })
  })

  test.each([
    ['a record token', '$record.plan'],
    ['a token inside a path', '/plans/$record.plan.svg'],
    ['a block variable', '$plan'],
    ['a translation key', '$t:plan'],
    ['a template expression', '{{plan}}.svg'],
    ['another origin', 'https://cdn.example.com/plan.svg'],
    ['a protocol-relative origin', '//cdn.example.com/plan.svg'],
    ['a data address', 'data:image/svg+xml,<svg/>'],
    ['a bucket file', '/api/buckets/plans/files/plan.svg'],
    ['a signed bucket address', '/api/buckets/plans/signed.svg'],
    ['the console', '/_admin/plan.svg'],
    ['a relative path', 'plans/plan.svg'],
    ['a parent segment', '/plans/../plan.svg'],
    ['a leading parent segment', '/../plan.svg'],
    ['an encoded parent segment', '/plans/%2e%2e/plan.svg'],
    ['a backslash', '/plans\\..\\plan.svg'],
    ['a hidden directory', '/.git/plan.svg'],
    ['a dependency directory', '/node_modules/pkg/plan.svg'],
    ['a query', '/plan.svg?v=2'],
    ['a fragment', '/plan.svg#top'],
    ['another format', '/plans/plan.png'],
    ['a file with no name', '/.svg'],
    ['nothing', ''],
  ])('refuses %s, naming the source', (_label, inlineSvg) => {
    expect(() => decode({ inlineSvg })).toThrow('is not a literal path')
  })

  test('the refusal quotes the source it refused', () => {
    expect(() => decode({ inlineSvg: '$record.plan' })).toThrow('inlineSvg "$record.plan"')
  })

  test('refuses a value that is not a string', () => {
    expect(() => decode({ inlineSvg: true })).toThrow('at ["inlineSvg"]')
  })

  test('an image with no inlineSvg decodes as before', () => {
    expect(decode({ props: { src: '/img/me.avif' } })).toEqual({ props: { src: '/img/me.avif' } })
  })
})
