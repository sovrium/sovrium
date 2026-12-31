/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  AggregateDistinctEmptyFunctionSchema,
  AggregateFunctionSchema,
  AggregatePercentileFunctionSchema,
  ComponentSizeSchema,
  OptionItemSchema,
  MenuItemSchema,
  NavItemSchema,
  BreadcrumbItemSchema,
  ButtonVariantSchema,
  BadgeVariantSchema,
  AlertVariantSchema,
  FloatingSideSchema,
  FloatingAlignSchema,
  TimeFormatSchema,
  ProgressVariantSchema,
  ToneSchema,
  ValueLabelsSchema,
} from './shared-schemas'

describe('ComponentSizeSchema', () => {
  test('decodes valid sizes', () => {
    const decode = Schema.decodeUnknownSync(ComponentSizeSchema)
    expect(decode('sm')).toBe('sm')
    expect(decode('default')).toBe('default')
    expect(decode('lg')).toBe('lg')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(ComponentSizeSchema)('xl')).toThrow()
  })
})

describe('OptionItemSchema', () => {
  const decode = Schema.decodeUnknownSync(OptionItemSchema)

  test('decodes a valid option item', () => {
    const result = decode({ label: 'Active', value: 'active' })
    expect(result.label).toBe('Active')
    expect(result.value).toBe('active')
  })

  test('decodes with optional fields', () => {
    const result = decode({ label: 'Pending', value: 'pending', disabled: true, icon: 'clock' })
    expect(result.disabled).toBe(true)
    expect(result.icon).toBe('clock')
  })

  test('rejects missing label', () => {
    expect(() => decode({ value: 'active' })).toThrow()
  })
})

describe('MenuItemSchema', () => {
  const decode = Schema.decodeUnknownSync(MenuItemSchema)

  test('decodes every kind of row in a sub-menu, a nested sub-menu among them', () => {
    const item = decode({
      label: 'Settings',
      children: [
        { label: 'Display', heading: true },
        { label: 'Show archived', toggle: 'unchecked' },
        { separator: true },
        { label: 'Sign out', action: { type: 'auth', method: 'logout' } },
        { label: 'Export', children: [{ label: 'As CSV' }] },
      ],
    })
    expect(item.children?.[1]?.toggle).toBe('unchecked')
    expect(item.children?.[4]?.children?.[0]?.label).toBe('As CSV')
  })

  test('refuses a sub-menu row a menu row would refuse', () => {
    expect(() =>
      decode({ label: 'Settings', children: [{ label: 'Show archived', toggle: true }] })
    ).toThrow(/toggle/)
  })

  test('refuses a sub-menu nested two levels down that holds a row a menu row would refuse', () => {
    expect(() =>
      decode({
        label: 'Settings',
        children: [
          {
            label: 'Theme',
            children: [{ label: 'Sepia', action: { type: 'theme', value: 'sepia' } }],
          },
        ],
      })
    ).toThrow()
  })

  test('accepts a theme action, which only a menu item takes', () => {
    const item = decode({ label: 'Dark', action: { type: 'theme', value: 'dark' } })
    expect(item.action).toEqual({ type: 'theme', value: 'dark' })
  })

  test('still accepts an ordinary component action', () => {
    const item = decode({ label: 'Edit', action: { type: 'navigate', path: '/edit' } })
    expect(item.action).toEqual({ type: 'navigate', path: '/edit' })
  })

  test('refuses a theme action naming no known theme', () => {
    expect(() => decode({ label: 'Sepia', action: { type: 'theme', value: 'sepia' } })).toThrow()
  })

  test('decodes a valid menu item', () => {
    const result = decode({ label: 'Edit', icon: 'pencil' })
    expect(result.label).toBe('Edit')
    expect(result.icon).toBe('pencil')
  })

  test('decodes a separator', () => {
    const result = decode({ separator: true })
    expect(result.separator).toBe(true)
  })

  test('decodes a toggle item in each of its two states', () => {
    expect(decode({ label: 'Show archived', toggle: 'unchecked' }).toggle).toBe('unchecked')
    expect(decode({ label: 'Word wrap', toggle: 'checked' }).toggle).toBe('checked')
  })

  test('an ordinary item carries no toggle at all', () => {
    // The absence is what selects an ordinary row, so it has to be readable as
    // an absence rather than as a falsy value.
    expect(decode({ label: 'Edit' }).toggle).toBeUndefined()
  })

  test('rejects a boolean where the state word belongs', () => {
    // `toggle: true` is the shape a reader of `separator: true` will reach for
    // first, and it says nothing about which way the switch starts. Refusing it
    // at decode is what sends them to `checked` / `unchecked`.
    expect(() => decode({ label: 'Show archived', toggle: true })).toThrow()
  })

  test('rejects a state word outside the pair', () => {
    expect(() => decode({ label: 'Show archived', toggle: 'on' })).toThrow()
  })

  test('a toggle item keeps every other item key', () => {
    // The toggle is an ADDITIONAL axis, not a variant of item: an author may
    // still give the row an icon, a shortcut and an action.
    const result = decode({
      label: 'Show archived',
      icon: 'archive',
      shortcut: 'Ctrl+H',
      toggle: 'checked',
      action: { type: 'navigate', path: '/records?archived=1' },
    })
    expect(result.toggle).toBe('checked')
    expect(result.icon).toBe('archive')
    expect(result.shortcut).toBe('Ctrl+H')
    expect(result.action).toBeDefined()
  })

  test('a separator carrying a toggle still decodes — precedence is a render rule', () => {
    // Stated rather than refused (see the field docstring): the divider wins and
    // the toggle is inert, the same way `label` already is on a separator.
    const result = decode({ separator: true, toggle: 'checked' })
    expect(result.separator).toBe(true)
    expect(result.toggle).toBe('checked')
  })
})

describe('NavItemSchema', () => {
  const decode = Schema.decodeUnknownSync(NavItemSchema)

  test('decodes a valid nav item', () => {
    const result = decode({ label: 'Products', href: '/products' })
    expect(result.label).toBe('Products')
    expect(result.href).toBe('/products')
  })

  test('rejects missing label', () => {
    expect(() => decode({ href: '/test' })).toThrow()
  })
})

describe('BreadcrumbItemSchema', () => {
  const decode = Schema.decodeUnknownSync(BreadcrumbItemSchema)

  test('decodes a valid breadcrumb item', () => {
    const result = decode({ label: 'Home', href: '/' })
    expect(result.label).toBe('Home')
  })

  test('decodes without href (current page)', () => {
    const result = decode({ label: 'Current Page' })
    expect(result.label).toBe('Current Page')
  })
})

describe('ButtonVariantSchema', () => {
  test('decodes valid variants', () => {
    const decode = Schema.decodeUnknownSync(ButtonVariantSchema)
    expect(decode('default')).toBe('default')
    expect(decode('destructive')).toBe('destructive')
    expect(decode('outline')).toBe('outline')
    expect(decode('secondary')).toBe('secondary')
    expect(decode('ghost')).toBe('ghost')
    expect(decode('link')).toBe('link')
  })
})

describe('BadgeVariantSchema', () => {
  test('decodes valid variants', () => {
    const decode = Schema.decodeUnknownSync(BadgeVariantSchema)
    expect(decode('default')).toBe('default')
    expect(decode('secondary')).toBe('secondary')
    expect(decode('destructive')).toBe('destructive')
    expect(decode('outline')).toBe('outline')
  })

  test('decodes the three status tones and refuses one it does not draw', () => {
    const decode = Schema.decodeUnknownSync(BadgeVariantSchema)
    expect(decode('success')).toBe('success')
    expect(decode('warning')).toBe('warning')
    expect(decode('info')).toBe('info')
    expect(() => decode('running')).toThrow()
  })
})

describe('AlertVariantSchema', () => {
  test('decodes valid variants', () => {
    const decode = Schema.decodeUnknownSync(AlertVariantSchema)
    expect(decode('default')).toBe('default')
    expect(decode('destructive')).toBe('destructive')
    expect(decode('warning')).toBe('warning')
    expect(decode('info')).toBe('info')
    expect(decode('success')).toBe('success')
  })
})

describe('FloatingSideSchema', () => {
  test('decodes valid sides', () => {
    const decode = Schema.decodeUnknownSync(FloatingSideSchema)
    expect(decode('top')).toBe('top')
    expect(decode('right')).toBe('right')
    expect(decode('bottom')).toBe('bottom')
    expect(decode('left')).toBe('left')
  })
})

describe('FloatingAlignSchema', () => {
  test('decodes valid alignments', () => {
    const decode = Schema.decodeUnknownSync(FloatingAlignSchema)
    expect(decode('start')).toBe('start')
    expect(decode('center')).toBe('center')
    expect(decode('end')).toBe('end')
  })
})

describe('TimeFormatSchema', () => {
  test('decodes valid time formats', () => {
    expect(Schema.decodeSync(TimeFormatSchema)('12h')).toBe('12h')
    expect(Schema.decodeSync(TimeFormatSchema)('24h')).toBe('24h')
  })
})

describe('ProgressVariantSchema', () => {
  test('decodes valid variants', () => {
    expect(Schema.decodeSync(ProgressVariantSchema)('bar')).toBe('bar')
    expect(Schema.decodeSync(ProgressVariantSchema)('circle')).toBe('circle')
  })
})

describe('ToneSchema', () => {
  test('names the four semantic tones and nothing else', () => {
    const decode = Schema.decodeUnknownSync(ToneSchema)
    expect(['success', 'warning', 'error', 'muted'].map((tone) => decode(tone))).toEqual([
      'success',
      'warning',
      'error',
      'muted',
    ])
    expect(() => decode('text-error')).toThrow()
  })
})

describe('AggregatePercentileFunctionSchema', () => {
  const decode = Schema.decodeUnknownSync(AggregatePercentileFunctionSchema)

  test('accepts the five percentiles a performance tool reports', () => {
    expect(['p50', 'p75', 'p90', 'p95', 'p99'].map((name) => decode(name))).toEqual([
      'p50',
      'p75',
      'p90',
      'p95',
      'p99',
    ])
  })

  test('refuses a percentile outside the five, and the median under another name', () => {
    expect(() => decode('p97')).toThrow()
    expect(() => decode('p100')).toThrow()
    expect(() => decode('median')).toThrow()
  })

  test('stays out of the shared function list a table footer reads', () => {
    expect(() => Schema.decodeUnknownSync(AggregateFunctionSchema)('p95')).toThrow()
  })
})

describe('AggregateDistinctEmptyFunctionSchema', () => {
  const decode = Schema.decodeUnknownSync(AggregateDistinctEmptyFunctionSchema)

  test('accepts the distinct count and the empty count of a field', () => {
    expect([decode('countDistinct'), decode('countEmpty')]).toEqual(['countDistinct', 'countEmpty'])
  })

  test('refuses another spelling of the same counts', () => {
    expect(() => decode('distinct')).toThrow()
    expect(() => decode('countdistinct')).toThrow()
    expect(() => decode('unique')).toThrow()
  })

  test('stays out of the shared function list a table footer reads', () => {
    const footer = Schema.decodeUnknownSync(AggregateFunctionSchema)
    expect(() => footer('countDistinct')).toThrow()
    expect(() => footer('countEmpty')).toThrow()
  })
})

describe('ValueLabelsSchema', () => {
  const decode = Schema.decodeUnknownSync(ValueLabelsSchema)

  test('decodes a stored-value -> words map', () => {
    expect(decode({ done: 'processed', false: 'Active' })).toEqual({
      done: 'processed',
      false: 'Active',
    })
  })

  test('rejects a label that is not text', () => {
    expect(() => decode({ done: true })).toThrow()
  })
})
