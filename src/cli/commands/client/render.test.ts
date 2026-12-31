/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { fieldValueType, renderClientFile, renderTableShape, stripRuntimeHeader } from './render'

/**
 * Unit tests for the pure rendering half of `sovrium client`. Whether the
 * rendered file type-checks and refuses misspellings is pinned end to end by
 * `specs/cli/commands/client.spec.ts`.
 */

const RUNTIME = `/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 */

export const runtime = 1
`

describe('fieldValueType', () => {
  it('maps the field families to their wire types', () => {
    expect(fieldValueType({ name: 'a', type: 'email' })).toBe('string')
    expect(fieldValueType({ name: 'a', type: 'currency' })).toBe('number')
    expect(fieldValueType({ name: 'a', type: 'checkbox' })).toBe('boolean')
    expect(fieldValueType({ name: 'a', type: 'geolocation' })).toBe('unknown')
  })

  it('renders select options as a literal union, object options by value', () => {
    expect(
      fieldValueType({ name: 's', type: 'single-select', options: ['Open', { value: 'Done' }] })
    ).toBe('"Open" | "Done"')
    expect(fieldValueType({ name: 'm', type: 'multi-select', options: ['A'] })).toBe(
      'ReadonlyArray<"A">'
    )
  })

  it('renders a to-many relationship as an array of ids', () => {
    const field = { name: 'r', type: 'relationship', relationType: 'many-to-many' }
    expect(fieldValueType(field)).toBe('ReadonlyArray<string>')
    expect(fieldValueType({ ...field, relationType: 'many-to-one' })).toBe('string')
  })
})

describe('renderTableShape', () => {
  const shape = renderTableShape({
    name: 'tasks',
    fields: [
      { name: 'title', type: 'single-line-text', required: true },
      { name: 'total', type: 'formula' },
      { name: 'due date', type: 'date' },
    ],
    views: [{ id: 'open' }, { id: 2 }],
  })

  it('keeps every field optional and nullable on a row', () => {
    expect(shape).toContain('readonly row: {\n      readonly title?: string | null')
  })

  it('requires required fields on insert and leaves computed fields out', () => {
    const insert = shape.slice(shape.indexOf('insert'), shape.indexOf('update'))
    expect(insert).toContain('readonly title: string')
    expect(insert).not.toContain('total')
    expect(insert).toContain('readonly "due date"?: string | null')
  })

  it('declares the view ids as a union', () => {
    expect(shape).toContain('readonly view: "open" | 2')
  })
})

describe('renderClientFile', () => {
  const file = renderClientFile({
    appName: 'crm',
    version: '1.2.3',
    runtime: RUNTIME,
    tables: [{ name: 'tasks' }],
  })

  it('opens with a do-not-edit banner naming the app and the version, no timestamp', () => {
    const banner = file.split('\n').slice(0, 4).join('\n')
    expect(banner).toContain('"crm"')
    expect(banner).toContain('Sovrium 1.2.3')
    expect(banner).toMatch(/do not edit/i)
    expect(file).toBe(
      renderClientFile({
        appName: 'crm',
        version: '1.2.3',
        runtime: RUNTIME,
        tables: [{ name: 'tasks' }],
      })
    )
  })

  it('strips the runtime copyright header', () => {
    expect(stripRuntimeHeader(RUNTIME)).toBe('export const runtime = 1\n')
    expect(file).not.toContain('Copyright')
  })
})
