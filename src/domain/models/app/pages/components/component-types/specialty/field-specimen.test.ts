/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { coreFields } from '../modules/core'
import { i18nFields } from '../modules/i18n'
import { visibilityFields } from '../modules/visibility'
import { FieldSpecimenTypeLiteral, fieldSpecimenFields } from './field-specimen'

const FieldSpecimenSchema = Schema.Struct({
  type: FieldSpecimenTypeLiteral,
  ...fieldSpecimenFields,
})

const decode = (value: unknown) => Schema.decodeUnknownResult(FieldSpecimenSchema)(value)

describe('FieldSpecimenTypeLiteral', () => {
  test('is the type literal an author writes', () => {
    expect(FieldSpecimenTypeLiteral.ast.literal).toBe('field-specimen')
  })
})

describe('fieldSpecimenFields', () => {
  test('accepts the minimum declaration — a field type and nothing else', () => {
    // `name` defaults from `fieldType` and the surface is supplied by the
    // renderer, so the common case is one key. A specimen that needed four
    // would make the composed form forty-nine four-line blocks.
    expect(decode({ type: 'field-specimen', fieldType: 'long-text' })._tag).toBe('Success')
  })

  test('requires `fieldType` — there is nothing else to draw from', () => {
    expect(decode({ type: 'field-specimen' })._tag).toBe('Failure')
  })

  test('refuses an empty `fieldType`, which would draw a nameless control', () => {
    expect(decode({ type: 'field-specimen', fieldType: '' })._tag).toBe('Failure')
  })

  test('accepts the two deferred reference forms as well as a literal', () => {
    // Whether the NAME is catalogued is decided in
    // `design-console-component-validation.ts`, which can see the catalogue and
    // can say which type was meant. The schema's job is only to accept the
    // three shapes a value may arrive in — a literal, a row field, a URL
    // segment — since a reference has no value at decode time.
    for (const fieldType of ['long-text', '$record.type', '$param.field']) {
      expect(decode({ type: 'field-specimen', fieldType })._tag, fieldType).toBe('Success')
    }
  })

  test('accepts an explicit anchor name, and refuses an empty one', () => {
    // The anchor rule: `name` is the element a comparison against a real
    // crud-form is made on, because for `rich-text` the first descendant
    // control is a placeholder rather than the mirror input carrying the name.
    // An empty anchor is worse than an absent one — absent defaults, empty
    // silently anchors on nothing.
    expect(decode({ type: 'field-specimen', fieldType: 'long-text', name: 'notes' })._tag).toBe(
      'Success'
    )
    expect(decode({ type: 'field-specimen', fieldType: 'long-text', name: '' })._tag).toBe(
      'Failure'
    )
  })

  test('accepts the illustrative members a specimen may carry', () => {
    expect(
      decode({
        type: 'field-specimen',
        fieldType: 'single-select',
        label: 'Status',
        options: ['Draft', 'Sent', 'Paid'],
        placeholder: 'Pick one',
        description: 'Where this invoice is in the cycle',
        value: 'Draft',
        compact: true,
      })._tag
    ).toBe('Success')
  })

  // ─── THE TWO ABSENCES, ASSERTED ON THE FIELD BAG AND NOT ON A DECODE ──────
  //
  // A bare `Schema.Struct` DROPS an unknown key rather than refusing it — the
  // refusal an author actually meets comes from the excess-property reporter at
  // boot, which is an app-level concern and is tested where it lives. So a
  // `decode(...)` here would report `Success` for both of these and prove
  // nothing about either: the key would simply have vanished.
  //
  // The claim that IS this module's to make is which members it declares, so
  // that is what these read.

  test('declares no `surface`, because there is exactly one to name', () => {
    // The descriptor names which of the three field-drawing surfaces a specimen
    // documents, and only `crud-form-island` exists today. A single-member
    // union is a public contract offering no choice, and publishing it would
    // ask every author to spell a constant. The field arrives on the day a
    // second surface does.
    expect(Object.keys(fieldSpecimenFields)).not.toContain('surface')
  })

  test('declares no layout member — where a control sits belongs to the page', () => {
    // Whether a control spans both columns of a form is a property of the FORM,
    // expressed by the container that composes it, not a fact about the field
    // type — and publishing it would put layout into a config contract.
    expect(Object.keys(fieldSpecimenFields)).not.toContain('fullWidth')
  })

  test('declares exactly the members this component owns, beside the shared bags', () => {
    // A closed statement of the surface, so a member added without a decision
    // fails here rather than appearing in the published JSON Schema unnoticed.
    // The shared modules are subtracted rather than listed: they are byte
    // identical on every component type and are tested where they are declared.
    const shared = new Set([
      ...Object.keys(coreFields),
      ...Object.keys(visibilityFields),
      ...Object.keys(i18nFields),
    ])
    expect(Object.keys(fieldSpecimenFields).filter((key) => !shared.has(key))).toEqual([
      'fieldType',
      'name',
      'label',
      'options',
      'placeholder',
      'description',
      'value',
      'compact',
    ])
  })

  test('spreads the shared modules, so a specimen can be gated and given props', () => {
    // `visibility` is what lets a composed form draw its category headings: the
    // heading node is gated on a row fact, beside the specimen the same row
    // produces. Without the module the form would need one declaration per
    // category and would drift from the registry.
    expect(
      decode({
        type: 'field-specimen',
        fieldType: 'long-text',
        visibility: { record: { field: 'firstInCategory', eq: true } },
        props: { 'data-design-field': 'long-text' },
      })._tag
    ).toBe('Success')
  })
})
