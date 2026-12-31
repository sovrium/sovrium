/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  OrientationSchema,
  DatePickerModeSchema,
  InputTypeSchema,
  SkeletonVariantSchema,
  DrawerSideSchema,
  DrawerSizeSchema,
  ScrollOrientationSchema,
  AccordionTypeSchema,
  TabsOrientationSchema,
  ToggleTypeSchema,
} from './form-controls'

describe('OrientationSchema', () => {
  test('decodes valid orientations', () => {
    expect(Schema.decodeSync(OrientationSchema)('horizontal')).toBe('horizontal')
    expect(Schema.decodeSync(OrientationSchema)('vertical')).toBe('vertical')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(OrientationSchema)('diagonal')).toThrow()
  })
})

describe('DatePickerModeSchema', () => {
  test('decodes valid modes', () => {
    expect(Schema.decodeSync(DatePickerModeSchema)('single')).toBe('single')
    expect(Schema.decodeSync(DatePickerModeSchema)('range')).toBe('range')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(DatePickerModeSchema)('multi')).toThrow()
  })
})

describe('InputTypeSchema', () => {
  test('decodes valid input types', () => {
    const decode = Schema.decodeUnknownSync(InputTypeSchema)
    expect(decode('text')).toBe('text')
    expect(decode('email')).toBe('email')
    expect(decode('password')).toBe('password')
    expect(decode('number')).toBe('number')
    expect(decode('tel')).toBe('tel')
    expect(decode('url')).toBe('url')
    expect(decode('search')).toBe('search')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(InputTypeSchema)('file')).toThrow()
  })
})

describe('SkeletonVariantSchema', () => {
  test('decodes valid variants', () => {
    const decode = Schema.decodeUnknownSync(SkeletonVariantSchema)
    expect(decode('text')).toBe('text')
    expect(decode('circular')).toBe('circular')
    expect(decode('rectangular')).toBe('rectangular')
  })
})

describe('DrawerSideSchema', () => {
  test('decodes valid sides', () => {
    const decode = Schema.decodeUnknownSync(DrawerSideSchema)
    expect(decode('left')).toBe('left')
    expect(decode('right')).toBe('right')
    expect(decode('top')).toBe('top')
    expect(decode('bottom')).toBe('bottom')
  })
})

describe('DrawerSizeSchema', () => {
  test('decodes valid sizes', () => {
    const decode = Schema.decodeUnknownSync(DrawerSizeSchema)
    expect(decode('sm')).toBe('sm')
    expect(decode('md')).toBe('md')
    expect(decode('lg')).toBe('lg')
    expect(decode('full')).toBe('full')
  })
})

describe('ScrollOrientationSchema', () => {
  test('decodes valid orientations', () => {
    const decode = Schema.decodeUnknownSync(ScrollOrientationSchema)
    expect(decode('vertical')).toBe('vertical')
    expect(decode('horizontal')).toBe('horizontal')
    expect(decode('both')).toBe('both')
  })
})

describe('AccordionTypeSchema', () => {
  test('decodes valid types', () => {
    expect(Schema.decodeSync(AccordionTypeSchema)('single')).toBe('single')
    expect(Schema.decodeSync(AccordionTypeSchema)('multiple')).toBe('multiple')
  })
})

describe('TabsOrientationSchema', () => {
  test('decodes valid orientations', () => {
    expect(Schema.decodeSync(TabsOrientationSchema)('horizontal')).toBe('horizontal')
    expect(Schema.decodeSync(TabsOrientationSchema)('vertical')).toBe('vertical')
  })
})

describe('ToggleTypeSchema', () => {
  test('decodes valid types', () => {
    expect(Schema.decodeSync(ToggleTypeSchema)('single')).toBe('single')
    expect(Schema.decodeSync(ToggleTypeSchema)('multiple')).toBe('multiple')
  })
})
