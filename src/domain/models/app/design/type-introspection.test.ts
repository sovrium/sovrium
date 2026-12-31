/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { introspectType } from './type-introspection'

/** Every type the twelve published categories hold. */
const publishedTypes = (): readonly string[] =>
  CATALOG_COMPONENT_CATEGORIES.flatMap((category) => catalogedTypesOf(category))

describe('introspectType — button', () => {
  const button = introspectType('button')

  /**
   * Exact and ordered: the own table renders in DECLARATION order, and the
   * order is what a reader scans. `editSelect` last is the schema's own sequence.
   */
  test('reads the eleven fields button declares itself, in declaration order', () => {
    expect(button.own.map((field) => field.name)).toEqual([
      'variant',
      'size',
      'icon',
      'loading',
      'label',
      'confirm',
      'disabledWhen',
      'disabledReason',
      'hiddenWhenRead',
      'disabledWhenRead',
      'editSelect',
    ])
  })

  /**
   * The own/shared split is computed by REFERENCE IDENTITY against the seven
   * shared modules, not by key. Asserting the shared list exactly is what
   * catches a module gaining a key without every type's own table losing it.
   */
  test('files the seven shared module spreads under shared, not own', () => {
    expect(button.shared).toEqual([
      'props',
      'classes',
      'content',
      'interactions',
      'responsive',
      'visibility',
      'action',
      'i18n',
    ])
    expect(button.own.map((field) => field.name)).not.toContain('props')
  })

  /**
   * The whole reason this reads the AST rather than the source. `button`'s
   * `variant` carries NO annotation of its own — the description and the title
   * both live on `ButtonVariantSchema`, one hop away. A source-scan for
   * `description:` inside the fields block resolves neither, and renders an
   * empty cell indistinguishable from a schema that genuinely documents
   * nothing.
   */
  test('resolves description and title through the named-schema indirection', () => {
    const variant = button.own.find((field) => field.name === 'variant')
    expect(variant?.description).toBe('Visual style variant for button components')
    expect(variant?.title).toBe('Button Variant')
  })

  test('prints a closed union as its members and a primitive as its name', () => {
    const byName = new Map(button.own.map((field) => [field.name, field]))
    expect(byName.get('variant')?.accepts).toBe(
      'default | destructive | outline | secondary | ghost | link | fab'
    )
    expect(byName.get('variant')?.members).toEqual([
      'default',
      'destructive',
      'outline',
      'secondary',
      'ghost',
      'link',
      'fab',
    ])
    expect(byName.get('loading')?.accepts).toBe('boolean')
    expect(byName.get('label')?.accepts).toBe('string')
    expect(byName.get('loading')?.members).toBeUndefined()
  })

  test('names the variant axis and the size union', () => {
    expect(button.variant?.name).toBe('variant')
    expect(button.size?.name).toBe('size')
    expect(button.size?.members).toEqual([
      'xs',
      'sm',
      'default',
      'lg',
      'icon',
      'icon-xs',
      'icon-sm',
      'icon-lg',
    ])
  })
})

describe('introspectType — data-table', () => {
  const dataTable = introspectType('table')

  test('reads its own field bag, starting at dataSource', () => {
    expect(dataTable.own.length).toBeGreaterThanOrEqual(20)
    expect(dataTable.own[0]?.name).toBe('dataSource')
    expect(dataTable.own.map((field) => field.name)).toContain('columns')
  })

  /**
   * Four spreads, not seven: `table` declares no `content`, `interactions`
   * or `action`. A type whose shared list came back as the full seven would
   * mean the split had stopped tracking the modules.
   */
  test('spreads four of the seven shared modules', () => {
    expect(dataTable.shared).toEqual(['props', 'classes', 'responsive', 'visibility', 'i18n'])
  })

  /**
   * Absent, and asserted as absent. The variant rule keys on a resolved title
   * ending `Variant`; broadening it to "any closed literal union" would sweep
   * `rowHeight` (`short | medium | tall`) in here and draw a Variants matrix
   * over a layout knob.
   */
  test('carries neither a variant axis nor a size union', () => {
    expect(dataTable.variant).toBeUndefined()
    expect(dataTable.size).toBeUndefined()
    expect(dataTable.own.find((field) => field.name === 'rowHeight')?.members).toEqual([
      'short',
      'medium',
      'tall',
    ])
  })
})

describe('introspectType — across the whole published catalogue', () => {
  /**
   * The pairing between a `*TypeLiteral` and its `*Fields` bag is a naming
   * convention, and it holds for every catalogued type with no fallback behind
   * it. A type whose bag failed to resolve returns `{own: [], shared: []}` — a
   * page of empty cells rather than a throw — so a silent pairing failure is
   * only ever visible here.
   */
  test('every published type resolves to a non-empty field bag', () => {
    const unresolved = publishedTypes().filter((type) => {
      const { own, shared } = introspectType(type)
      return own.length === 0 && shared.length === 0
    })
    expect(unresolved).toEqual([])
  })

  test('an unknown type yields empty rather than throwing', () => {
    expect(introspectType('not-a-component-type')).toEqual({ own: [], shared: [] })
    expect(introspectType('')).toEqual({ own: [], shared: [] })
  })

  /**
   * The Default column asks the DECODER, not the AST, because
   * `withDecodingDefaultKey` stores its value behind the encoding chain. Exactly
   * one field in the whole catalogue answers, which is also the column's whole
   * justification: it is the only place that fact is stated at all.
   */
  test('reports the one decoding default the catalogue actually declares', () => {
    const declared = publishedTypes().flatMap((type) =>
      introspectType(type)
        .own.filter((field) => field.defaultValue !== undefined)
        .map((field) => `${type}.${field.name}=${field.defaultValue}`)
    )
    expect(declared).toEqual(['code.copy=true'])
  })

  /**
   * Fourteen and ten, exactly. The counts are the honest output of the two rules
   * rather than a shortfall, and pinning them is what stops a widened rule from
   * quietly admitting `element` — thirteen HTML tags — into a Variants matrix.
   *
   * `avatar` is on the size list because its three-rung ladder is a closed
   * union on a field named `size`, which is exactly what the rule looks for. A
   * type appearing here is the rule working, not drifting — what the list is
   * pinned against is a type appearing that has no ladder. `code` is on both
   * lists for the same reason: `variant` and `size` are its two closed unions.
   * `chart` is on the variant list for its `chartVariant`, a closed union of
   * drawings.
   */
  test('finds a variant axis on fourteen types and a size union on ten', () => {
    expect(publishedTypes().filter((type) => introspectType(type).variant !== undefined)).toEqual([
      'alert',
      'badge',
      'button',
      'toggle',
      'toggle-group',
      'chart',
      'code',
      'image',
      'item',
      'marker',
      'tabs',
      'toast',
      'progress',
      'skeleton',
    ])
    expect(publishedTypes().filter((type) => introspectType(type).size !== undefined)).toEqual([
      'button',
      'rating',
      'toggle',
      'toggle-group',
      'card',
      'attachment',
      'code',
      'avatar',
      'alert-dialog',
      'progress',
    ])
  })

  /**
   * `qr-code` declares a `size` that is `Schema.Int`. A size rule keyed on the
   * NAME draws a sizes row over a number with no members, printing however many
   * cells its fallback invents.
   */
  test('refuses a size field that is not a union', () => {
    const qrCode = introspectType('qr-code')
    expect(qrCode.own.find((field) => field.name === 'size')?.accepts).toBe('number')
    expect(qrCode.size).toBeUndefined()
  })
})
