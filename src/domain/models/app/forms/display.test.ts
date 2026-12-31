/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormDesignSchema, FormDisplaySchema } from './display'

describe('FormDisplaySchema', () => {
  test('accepts empty display options', () => {
    const result = Schema.decodeSync(FormDisplaySchema)({})
    expect(result.submitLabel).toBeUndefined()
  })

  test('accepts submitLabel', () => {
    const result = Schema.decodeSync(FormDisplaySchema)({
      submitLabel: 'Send Message',
    })
    expect(result.submitLabel).toBe('Send Message')
  })

  test('accepts theme overrides', () => {
    const result = Schema.decodeSync(FormDisplaySchema)({
      theme: { primaryColor: '#0066cc', borderRadius: '8px' },
    })
    expect(result.theme?.primaryColor).toBe('#0066cc')
  })

  test('accepts pendingLabel beside submitLabel, literal or $t: key', () => {
    const literal = Schema.decodeSync(FormDisplaySchema)({
      submitLabel: 'Join the waitlist',
      pendingLabel: 'Joining…',
    })
    expect(literal.pendingLabel).toBe('Joining…')
    const keyed = Schema.decodeSync(FormDisplaySchema)({ pendingLabel: '$t:waitlist.joining' })
    expect(keyed.pendingLabel).toBe('$t:waitlist.joining')
  })

  test('refuses a pendingLabel that is not text', () => {
    expect(() => Schema.decodeUnknownSync(FormDisplaySchema)({ pendingLabel: 3 })).toThrow()
  })

  test('accepts a cover image, a logo and a favicon on this site or over https', () => {
    const result = Schema.decodeSync(FormDisplaySchema)({
      coverImage: { src: '/brand/spring-fair.avif', alt: 'Volunteers at the spring fair' },
      logo: { src: 'https://cdn.example.org/food-bank/logo.svg', alt: '$t:brand.logoAlt' },
      favicon: '/brand/food-bank.png',
    })
    expect(result.coverImage?.src).toBe('/brand/spring-fair.avif')
    expect(result.logo?.alt).toBe('$t:brand.logoAlt')
    expect(result.favicon).toBe('/brand/food-bank.png')
  })

  test('accepts an empty alt, marking a decorative cover', () => {
    expect(
      Schema.decodeSync(FormDisplaySchema)({ coverImage: { src: '/brand/wave.svg', alt: '' } })
        .coverImage?.alt
    ).toBe('')
  })

  test.each([
    'javascript:alert(document.cookie)',
    'data:image/png;base64,iVBORw0KGgo=',
    '//images.example.org/cover.png',
    'http://images.example.org/cover.png',
    'brand/cover.png',
    '/brand/cover image.png',
  ])('refuses a cover image read from %s, naming it', (src) => {
    expect(() =>
      Schema.decodeSync(FormDisplaySchema)({ coverImage: { src, alt: 'Cover' } })
    ).toThrow(src)
  })

  test('refuses a logo with no alt text', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormDisplaySchema)({ logo: { src: '/brand/logo.svg' } })
    ).toThrow()
  })

  test('refuses a favicon in a format a browser tab does not draw', () => {
    expect(() => Schema.decodeSync(FormDisplaySchema)({ favicon: '/brand/food-bank.jpg' })).toThrow(
      '/brand/food-bank.jpg'
    )
  })

  test('accepts a shuffle of the questions, fields kept in place and shuffled options', () => {
    const result = Schema.decodeSync(FormDisplaySchema)({
      shuffle: { questions: true, keepInPlace: ['full_name', 'consent'], options: ['topics'] },
    })
    expect(result.shuffle?.questions).toBe(true)
    expect(result.shuffle?.keepInPlace).toEqual(['full_name', 'consent'])
    expect(result.shuffle?.options).toEqual(['topics'])
  })

  test('refuses a shuffle switch that is not a boolean', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormDisplaySchema)({ shuffle: { questions: 'yes' } })
    ).toThrow()
  })

  test('decodes a welcome screen, every key optional', () => {
    expect(Schema.decodeSync(FormDisplaySchema)({ welcome: {} }).welcome).toEqual({})
    expect(
      Schema.decodeSync(FormDisplaySchema)({
        welcome: {
          title: 'Taste the new menu',
          description: 'Two minutes. [How we use your answers](/privacy)',
          startLabel: '$t:tasting.start',
        },
      }).welcome?.startLabel
    ).toBe('$t:tasting.start')
  })

  test('refuses a welcome start label that is not text', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormDisplaySchema)({ welcome: { startLabel: 3 } })
    ).toThrow()
  })
})

describe('FormDisplaySchema progress, time to complete and question numbers', () => {
  const decode = Schema.decodeUnknownSync(FormDisplaySchema)

  test('accepts a percent progress with a bar, a duration in minutes and question numbers', () => {
    const display = decode({
      progress: { format: 'percent', bar: true },
      timeToComplete: '6m',
      questionNumbers: true,
    })
    expect(display.progress).toEqual({ format: 'percent', bar: true })
    expect(display.timeToComplete).toBe('6m')
    expect(display.questionNumbers).toBe(true)
  })

  test('accepts a duration from 1 to 120 minutes and refuses anything else', () => {
    for (const ok of ['1m', '9m', '45m', '99m', '110m', '120m']) {
      expect(decode({ timeToComplete: ok }).timeToComplete).toBe(ok)
    }
    for (const bad of ['0m', '121m', '3', '3 minutes', '1h', '03m', '2.5m', 'm']) {
      expect(() => decode({ timeToComplete: bad })).toThrow()
    }
  })

  test('refuses an unknown progress format', () => {
    expect(() => decode({ progress: { format: 'fraction' } })).toThrow()
  })
})

describe('FormDesignSchema', () => {
  test('takes colours, dark colours and radii of the form alone', () => {
    const result = Schema.decodeExit(FormDesignSchema)({
      colors: { primary: '#0f766e' },
      darkColors: { primary: '#5eead4' },
      radius: { base: '0' },
    })
    expect(result._tag).toBe('Success')
  })

  test('refuses a token name that is not kebab-case and a radius that is not a length', () => {
    const decode = Schema.decodeUnknownExit(FormDesignSchema)
    expect(decode({ colors: { Primary: '#0f766e' } })._tag).toBe('Failure')
    expect(decode({ radius: { base: 'url(/x.png)' } })._tag).toBe('Failure')
  })

  test('refuses a colour carrying more than a colour', () => {
    const result = Schema.decodeExit(FormDesignSchema)({
      colors: { primary: '#0f766e; color: red' },
    })
    expect(result._tag).toBe('Failure')
  })
})

describe('FormDisplaySchema requiredMark', () => {
  const decode = Schema.decodeUnknownSync(FormDisplaySchema)

  test('accepts asterisk and optional', () => {
    expect(decode({ requiredMark: 'asterisk' }).requiredMark).toBe('asterisk')
    expect(decode({ requiredMark: 'optional' }).requiredMark).toBe('optional')
  })

  test('refuses a mark that marks neither required nor optional fields', () => {
    expect(() => decode({ requiredMark: 'none' })).toThrow()
  })
})
