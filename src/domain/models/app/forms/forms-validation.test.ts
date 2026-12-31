/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { validateAllFormsReferences } from './forms-validation'

const baseSubmitTo = { table: 'tickets' }

describe('validateAllFormsReferences', () => {
  it('returns true when no forms are present', () => {
    expect(validateAllFormsReferences({})).toBe(true)
  })

  it('returns true for a single valid form', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'contact', submitTo: baseSubmitTo }],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toBe(true)
  })

  it('detects duplicate form names', () => {
    const result = validateAllFormsReferences({
      forms: [
        { id: 1, name: 'contact', submitTo: baseSubmitTo },
        { id: 2, name: 'contact', submitTo: baseSubmitTo },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain("forms[].name 'contact' is duplicated")
  })

  it('detects duplicate form ids', () => {
    const result = validateAllFormsReferences({
      forms: [
        { id: 1, name: 'a', submitTo: baseSubmitTo },
        { id: 1, name: 'b', submitTo: baseSubmitTo },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain('forms[].id 1 is duplicated')
  })

  it('detects duplicate form paths', () => {
    const result = validateAllFormsReferences({
      forms: [
        { id: 1, name: 'a', path: '/contact', submitTo: baseSubmitTo },
        { id: 2, name: 'b', path: '/contact', submitTo: baseSubmitTo },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain("forms[].path '/contact' is duplicated")
  })

  it('allows multiple forms without paths', () => {
    const result = validateAllFormsReferences({
      forms: [
        { id: 1, name: 'a', submitTo: baseSubmitTo },
        { id: 2, name: 'b', submitTo: baseSubmitTo },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toBe(true)
  })

  it('detects form-vs-page path collision', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'a', path: '/foo', submitTo: baseSubmitTo }],
      pages: [{ name: 'foo-page', path: '/foo' }],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain('Path collision')
  })

  it('detects unknown submitTo.table', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'a', submitTo: { table: 'ghost' } }],
    })
    expect(result).toContain("submitTo.table 'ghost' does not match")
  })

  it('detects unknown submitTo.automation', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'a', submitTo: { automation: 'ghost' } }],
    })
    expect(result).toContain("submitTo.automation 'ghost' does not match")
  })

  it('accepts known submitTo.automation', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'a', submitTo: { automation: 'on-submit' } }],
      automations: [{ name: 'on-submit' }],
    })
    expect(result).toBe(true)
  })

  it('detects unknown formRef on a page form component', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'real-form', submitTo: baseSubmitTo }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ type: 'form', formRef: 'ghost' }],
        },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain("formRef 'ghost' does not match any forms[].name")
  })

  it('rejects formRef when combined with inline dataSource', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'real-form', submitTo: baseSubmitTo }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              type: 'form',
              formRef: 'real-form',
              dataSource: { table: 'tickets' },
            },
          ],
        },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain('mutually exclusive with inline dataSource')
  })

  it('lists all inline conflict keys when multiple are present', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'real-form', submitTo: baseSubmitTo }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              type: 'form',
              formRef: 'real-form',
              dataSource: { table: 'tickets' },
              fields: [],
            },
          ],
        },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toContain('dataSource, fields')
  })

  it('ignores non-form components on pages', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'real-form', submitTo: baseSubmitTo }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ type: 'heading', formRef: 'ghost' }],
        },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toBe(true)
  })

  it('ignores form components without formRef', () => {
    const result = validateAllFormsReferences({
      forms: [{ id: 1, name: 'real-form', submitTo: baseSubmitTo }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ type: 'form', dataSource: { table: 'tickets' } }],
        },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(result).toBe(true)
  })

  it('short-circuits at the first failing rule', () => {
    // duplicate name AND duplicate id; name check runs first
    const result = validateAllFormsReferences({
      forms: [
        { id: 1, name: 'dup', submitTo: baseSubmitTo },
        { id: 1, name: 'dup', submitTo: baseSubmitTo },
      ],
      tables: [{ name: 'tickets' }],
    })
    expect(typeof result).toBe('string')
    expect(result).toContain("forms[].name 'dup' is duplicated")
  })

  describe('validateTableFieldColumns', () => {
    it('rejects a kind: table-field whose column does not exist on the bound table', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'contact',
            submitTo: { table: 'tickets' },
            fields: [{ kind: 'table-field', column: 'ghost_column' }],
          },
        ],
        tables: [{ name: 'tickets', fields: [{ name: 'subject' }] }],
      })
      expect(typeof result).toBe('string')
      expect(result).toContain("column 'ghost_column'")
      expect(result).toContain("table 'tickets'")
    })

    it('rejects a kind: table-field when submitTo.table is unset', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'feedback',
            submitTo: {},
            fields: [{ kind: 'table-field', column: 'subject' }],
          },
        ],
      })
      expect(typeof result).toBe('string')
      expect(result).toContain("kind 'table-field' requires submitTo.table")
    })

    it('accepts a kind: table-field whose column exists on the bound table', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'contact',
            submitTo: { table: 'tickets' },
            fields: [{ kind: 'table-field', column: 'subject' }],
          },
        ],
        tables: [{ name: 'tickets', fields: [{ name: 'subject' }] }],
      })
      expect(result).toBe(true)
    })

    it('defers to validateSubmitToTable when submitTo.table is unknown', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'contact',
            submitTo: { table: 'ghost_table' },
            fields: [{ kind: 'table-field', column: 'subject' }],
          },
        ],
      })
      // submitTo.table 'ghost_table' check runs before column existence check
      expect(typeof result).toBe('string')
      expect(result).toContain("submitTo.table 'ghost_table' does not match")
    })

    it('ignores non-table-field kinds when bound table is missing', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'feedback',
            submitTo: {},
            fields: [{ kind: 'standalone', name: 'comment', inputType: 'long-text' }],
          },
        ],
      })
      expect(result).toBe(true)
    })
  })

  describe('validateFieldNameUniqueness', () => {
    it('detects two standalone fields with the same name', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'feedback',
            submitTo: {},
            fields: [
              { kind: 'standalone', name: 'comment', inputType: 'long-text' },
              { kind: 'standalone', name: 'comment', inputType: 'short-text' },
            ],
          },
        ],
      })
      expect(typeof result).toBe('string')
      expect(result).toContain("identifier 'comment' is duplicated")
    })

    it('detects cross-kind collisions (table-field column vs standalone name)', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'contact',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              { kind: 'standalone', name: 'email', inputType: 'email' },
            ],
          },
        ],
        tables: [{ name: 'tickets', fields: [{ name: 'email' }] }],
      })
      expect(typeof result).toBe('string')
      expect(result).toContain("identifier 'email' is duplicated")
    })

    it('does not collide on multiple section fields (no identifier)', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'contact',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'section' },
              { kind: 'section' },
              { kind: 'table-field', column: 'subject' },
            ],
          },
        ],
        tables: [{ name: 'tickets', fields: [{ name: 'subject' }] }],
      })
      // Each section uses a fresh Symbol() identifier so they never collide.
      expect(result).toBe(true)
    })

    it('accepts a form with a single field', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'feedback',
            submitTo: {},
            fields: [{ kind: 'standalone', name: 'comment', inputType: 'long-text' }],
          },
        ],
      })
      expect(result).toBe(true)
    })
  })

  describe('validateDefaultValueTypes', () => {
    it('rejects a string defaultValue on an inputType: number standalone', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'count',
            submitTo: {},
            fields: [
              {
                kind: 'standalone',
                name: 'count',
                inputType: 'number',
                defaultValue: 'two',
              },
            ],
          },
        ],
      })
      expect(typeof result).toBe('string')
      expect(result).toContain('count')
      expect(result).toContain('number')
      expect(result).toContain('defaultValue')
    })

    it('rejects a string defaultValue on an inputType: checkbox standalone', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'agree',
            submitTo: {},
            fields: [
              {
                kind: 'standalone',
                name: 'agree',
                inputType: 'checkbox',
                defaultValue: 'yes', // should be boolean
              },
            ],
          },
        ],
      })
      expect(typeof result).toBe('string')
      expect(result).toContain('boolean')
    })

    it('accepts $query.X reference defaults regardless of input type', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'count',
            submitTo: {},
            fields: [
              {
                kind: 'standalone',
                name: 'count',
                inputType: 'number',
                defaultValue: '$query.initialCount',
              },
            ],
          },
        ],
      })
      expect(result).toBe(true)
    })

    it('accepts $user.X / $parent.X / $now reference defaults', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'count',
            submitTo: {},
            fields: [
              {
                kind: 'standalone',
                name: 'count',
                inputType: 'number',
                defaultValue: '$user.id',
              },
              {
                kind: 'standalone',
                name: 'count2',
                inputType: 'number',
                defaultValue: '$parent.id',
              },
              {
                kind: 'standalone',
                name: 'count3',
                inputType: 'number',
                defaultValue: '$now',
              },
            ],
          },
        ],
      })
      expect(result).toBe(true)
    })

    it('accepts a numeric defaultValue on an inputType: number standalone', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'count',
            submitTo: {},
            fields: [
              {
                kind: 'standalone',
                name: 'count',
                inputType: 'number',
                defaultValue: 42,
              },
            ],
          },
        ],
      })
      expect(result).toBe(true)
    })

    it('skips type-checking for input types without a known JS-type expectation', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'note',
            submitTo: {},
            fields: [
              {
                kind: 'standalone',
                name: 'note',
                inputType: 'long-text',
                defaultValue: 'whatever',
              },
            ],
          },
        ],
      })
      expect(result).toBe(true)
    })

    it('does not type-check table-field defaults (deferred to submit-time coercion)', () => {
      const result = validateAllFormsReferences({
        forms: [
          {
            id: 1,
            name: 'contact',
            submitTo: { table: 'tickets' },
            fields: [{ kind: 'table-field', column: 'count', defaultValue: 'twelve' }],
          },
        ],
        tables: [{ name: 'tickets', fields: [{ name: 'count' }] }],
      })
      // table-field defaults flow through unchecked here; the table-create
      // path coerces against the column's actual type at submission time.
      expect(result).toBe(true)
    })
  })
})
