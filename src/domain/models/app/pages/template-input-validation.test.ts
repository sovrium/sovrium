/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllTemplateInputs } from './template-input-validation'

const GRID = {
  name: 'app-grid',
  type: 'table',
  inputs: {
    label: { kind: 'text', required: true },
    dataSource: { kind: 'json', required: true },
    columns: { kind: 'json', required: true },
    emptyMessage: { kind: 'text' },
  },
  props: { 'aria-label': '$label' },
  dataSource: '$dataSource',
  columns: '$columns',
  emptyMessage: '$emptyMessage',
}

const VALID_VARS = {
  label: 'Invoices',
  dataSource: { table: 'invoices' },
  columns: [{ field: 'number', label: 'Number' }],
}

const appWith = (placement: Readonly<Record<string, unknown>>, template: unknown = GRID) => ({
  components: [template],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      components: [{ type: 'container', children: [placement] }],
    },
  ],
})

describe('validateAllTemplateInputs', () => {
  test('accepts an app with no template declaring inputs', () => {
    expect(
      validateAllTemplateInputs({
        components: [{ name: 'card', type: 'card', content: '$label' }],
        pages: [{ name: 'home', components: [{ component: 'card', vars: { label: 1 } }] }],
      })
    ).toBe(true)
  })

  test('accepts a placement passing every value in its shape, optional ones left out', () => {
    expect(validateAllTemplateInputs(appWith({ component: 'app-grid', vars: VALID_VARS }))).toBe(
      true
    )
  })

  test('refuses a required input left out, naming the page, the placement and the input', () => {
    const { dataSource: _left, ...vars } = VALID_VARS
    const message = validateAllTemplateInputs(
      appWith({ component: 'app-grid', key: 'invoice-grid', vars })
    )
    expect(message).toContain("Page 'invoices'")
    expect(message).toContain("'invoice-grid'")
    expect(message).toContain("template 'app-grid'")
    expect(message).toContain("required input 'dataSource'")
  })

  test('names a placement without a key by its pointer on the page', () => {
    const { label: _left, ...vars } = VALID_VARS
    expect(validateAllTemplateInputs(appWith({ component: 'app-grid', vars }))).toContain(
      'at /components/0/children/0'
    )
  })

  test('refuses a value of the wrong shape, naming the input that filled the field', () => {
    const message = validateAllTemplateInputs(
      appWith({ component: 'app-grid', key: 'g', vars: { ...VALID_VARS, columns: 'A, B' } })
    )
    expect(message).toContain("input 'columns'")
    expect(message).toContain('wrong shape')
  })

  test('refuses a list or an object passed to a scalar input', () => {
    const message = validateAllTemplateInputs(
      appWith({ $ref: 'app-grid', vars: { ...VALID_VARS, emptyMessage: ['none'] } })
    )
    expect(message).toContain("input 'emptyMessage', of kind text")
  })

  test('refuses a json input written inside a longer string', () => {
    const template = {
      name: 'grid-summary',
      type: 'text',
      inputs: { columns: { kind: 'json' } },
      content: 'Columns: $columns',
    }
    const message = validateAllTemplateInputs(
      appWith({ component: 'grid-summary', vars: { columns: [] } }, template)
    )
    expect(message).toMatch(/grid-summary[\s\S]*columns[\s\S]*json[\s\S]*whole value/)
  })

  test('checks a placement whose template fills a slot, the slot drawing empty', () => {
    const framed = {
      name: 'frame',
      type: 'container',
      inputs: { header: { kind: 'json', required: true } },
      children: [
        { type: 'container', children: '$header' },
        { type: 'container', children: '$children' },
      ],
    }
    expect(
      validateAllTemplateInputs(
        appWith({ component: 'frame', vars: { header: [{ type: 'text', content: 'Hi' }] } }, framed)
      )
    ).toBe(true)
    expect(
      validateAllTemplateInputs(
        appWith({ component: 'frame', vars: { header: 'not a list' } }, framed)
      )
    ).toContain("input 'header'")
  })
})
