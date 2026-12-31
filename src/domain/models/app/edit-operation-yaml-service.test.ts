/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { removeField } from './edit-operation-detail-removal-service'
import {
  addRootEntry,
  appendField,
  appendFieldOptions,
  appendNestedItem,
  appendPageComponent,
  appendRootItems,
  removeRootItem,
  renameColumnHeadings,
  replaceField,
  replaceRootItem,
  rootDisplayName,
  setFieldRule,
  setFieldValue,
  setRootDisplayName,
  setRootValue,
  setTableValue,
  tableLayoutProblem,
} from './edit-operation-yaml-service'

const TEXT = `# The studio
name: atelier
tables:
  - id: 1
    name: clients # who pays
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
    permissions:
      read: authenticated
`

/** Every line of `before` is still in `after`, in order: only insertions or in-place rewrites. */
const keepsComments = (after: string | undefined): void => {
  expect(after).toContain('# The studio')
  expect(after).toContain('name: clients # who pays')
}

describe('appendRootItems', () => {
  test('open a missing root list at the end and append to it', () => {
    const next = appendRootItems(TEXT, 'pages', [{ name: 'clients', path: '/clients' }])
    keepsComments(next)
    expect(next?.endsWith('pages:\n  - { name: clients, path: /clients }\n')).toBe(true)
    expect(Bun.YAML.parse(next ?? '')).toMatchObject({ pages: [{ path: '/clients' }] })
  })

  test('replace an empty flow list', () => {
    const next = appendRootItems('name: a\npages: []\n', 'pages', [{ name: 'x', path: '/x' }])
    expect(Bun.YAML.parse(next ?? '')).toMatchObject({ pages: [{ name: 'x' }] })
  })
})

describe('field edits', () => {
  test('append a field in the style of its neighbours', () => {
    const next = appendField(TEXT, 'clients', { id: 2, name: 'phone', type: 'phone-number' })
    keepsComments(next)
    expect(next).toContain('      - { id: 2, name: phone, type: phone-number }')
  })

  test('rewrite a field label on its own line', () => {
    const next = setFieldValue(TEXT, 'clients', 'company', { label: 'Business' })
    expect(Bun.YAML.parse(next ?? '')).toMatchObject({
      tables: [{ fields: [{ name: 'company', label: 'Business' }] }],
    })
  })

  test('answer undefined for a table or field that is not there', () => {
    expect(appendField(TEXT, 'suppliers', { id: 1, name: 'x' })).toBeUndefined()
    expect(setFieldValue(TEXT, 'clients', 'phone', { label: 'x' })).toBeUndefined()
  })
})

describe('access edits', () => {
  test('set a table rule in place and add a missing one', () => {
    const read = setTableValue(TEXT, 'clients', ['permissions', 'read'], ['admin'])
    const add = setTableValue(TEXT, 'clients', ['permissions', 'create'], 'authenticated')
    expect(Bun.YAML.parse(read ?? '')).toMatchObject({
      tables: [{ permissions: { read: ['admin'] } }],
    })
    expect(Bun.YAML.parse(add ?? '')).toMatchObject({
      tables: [{ permissions: { read: 'authenticated', create: 'authenticated' } }],
    })
  })

  test('upsert a field rule by field name', () => {
    const once = setFieldRule(TEXT, 'clients', 'company', { read: ['admin'] })
    const twice = setFieldRule(once ?? '', 'clients', 'company', { write: ['admin'] })
    keepsComments(twice)
    expect(Bun.YAML.parse(twice ?? '')).toMatchObject({
      tables: [
        { permissions: { fields: [{ field: 'company', read: ['admin'], write: ['admin'] }] } },
      ],
    })
  })
})

describe('renameColumnHeadings', () => {
  const PAGES = `name: atelier
pages:
  # Monday's page
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource: { table: invoices }
        columns:
          - { field: due_date, label: due DATE }
          - { field: amount, label: Total incl. VAT }
      - type: section
        children:
          - type: table
            dataSource:
              table: invoices
            columns:
              - field: due_date
                label: Due date # the owner's heading
  - name: clients
    path: /clients
    components:
      - type: table
        dataSource:
          table: clients
        columns:
          - { field: due_date, label: Due date }
`
  const renamed = (from: string, field: string): string =>
    renameColumnHeadings(PAGES, { table: 'invoices', field, from, to: 'Payment due' })

  test('rename every heading of the field that repeats the old label, case ignored', () => {
    const next = renamed('Due date', 'due_date')
    expect(next).toContain('- { field: due_date, label: Payment due }')
    expect(next).toContain("label: Payment due # the owner's heading")
    expect(next).toContain("  # Monday's page")
    expect(next.split('\n')).toHaveLength(PAGES.split('\n').length)
  })

  test('keep a heading worded otherwise, and the same field name of another table', () => {
    const next = renamed('Amount', 'amount')
    expect(next).toContain('label: Total incl. VAT')
    expect(renamed('Due date', 'due_date')).toContain('- { field: due_date, label: Due date }\n')
  })
})

describe('addRootEntry', () => {
  const STUDIO = `name: studio
# What the studio keeps
tables:
  - id: 1
    name: rooms
`

  test('writes the entry above what the app tracks, and above the comment that opens it', () => {
    expect(addRootEntry(STUDIO, 'auth', { strategies: [{ type: 'emailAndPassword' }] })).toBe(
      `name: studio
auth:
  strategies:
    - { type: emailAndPassword }
# What the studio keeps
tables:
  - id: 1
    name: rooms
`
    )
  })

  test('writes at the end when the app tracks nothing yet, and never over a key already there', () => {
    expect(addRootEntry('name: studio\n', 'auth', { strategies: [] })).toContain('auth:')
    expect(addRootEntry('name: studio\nauth:\n  strategies: []\n', 'auth', {})).toBeUndefined()
  })
})

describe('a table in a file of its own', () => {
  const CONTACTS = `# The people at those accounts.
id: 2
name: contacts
fields:
  - id: 1
    name: email
    type: email
    # One person, one record.
    unique: true
  - id: 2
    name: role
    type: single-select
    options:
      - Owner
      - Buyer
  - id: 3
    name: stage
    type: single-select
    options:
      - { value: Lead, color: '#e2e8f0' } # where a deal starts
`

  test('is edited as a table of the root file is, its comments kept', () => {
    const added = appendField(CONTACTS, 'contacts', {
      id: 4,
      name: 'dietary_needs',
      label: 'Dietary needs',
      type: 'single-line-text',
    })
    expect(added).toContain('# The people at those accounts.')
    expect(added?.endsWith('    label: Dietary needs\n    type: single-line-text\n')).toBe(true)
    const lifted = setFieldValue(CONTACTS, 'contacts', 'email', { unique: false })
    expect(lifted).toBe(CONTACTS.replace('unique: true', 'unique: false'))
  })

  test('is not mistaken for another table, nor an app for a table', () => {
    expect(appendField(CONTACTS, 'companies', { name: 'x' })).toBeUndefined()
    expect(appendField('name: contacts\n', 'contacts', { name: 'x' })).toBeUndefined()
  })

  test('takes choices after its own, in the style they are written in', () => {
    expect(appendFieldOptions(CONTACTS, 'contacts', 'role', ['Sommelier'])).toBe(
      CONTACTS.replace('      - Buyer\n', '      - Buyer\n      - Sommelier\n')
    )
    expect(
      appendFieldOptions(CONTACTS, 'contacts', 'stage', [{ value: 'Tasting', color: '#dbeafe' }])
    ).toBe(
      `${CONTACTS}      - { value: Tasting, color: '#dbeafe' }\n`.replace(/'#dbeafe'/, '"#dbeafe"')
    )
    expect(appendFieldOptions(CONTACTS, 'contacts', 'email', ['x'])).toBeUndefined()
  })

  test('takes choices in a list written on one line', () => {
    const inline = 'name: a\nfields:\n  - name: role\n    options: [Owner, Buyer] # who\n'
    expect(appendFieldOptions(inline, 'a', 'role', ['Cook'])).toBe(
      inline.replace('Buyer]', 'Buyer, Cook]')
    )
    const flow = 'name: a\nfields:\n  - { name: role, options: [Owner] }\n'
    expect(appendFieldOptions(flow, 'a', 'role', ['Cook'])).toBe(
      flow.replace('[Owner]', '[Owner, Cook]')
    )
  })
})

/** One app, one key per line. */
const PLAIN = `# note
name: atelier
displayName: Atelier
auth:
  roles:
    - { name: chef }
design:
  colors:
    accent: "#fff"
tables:
  - id: 1
    name: clients
    label: "Client: one, #1"
    fields:
      - { id: 1, name: company, label: "007", type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [New, "Won, paid"] }
    permissions:
      read: authenticated
      fields:
        - { field: status, read: [admin] }
pages:
  - name: clients
    path: /clients
    components:
      - type: table
        dataSource: { table: clients }
        columns:
          - { field: company, label: Company }
          - { field: status, label: Status }
  - { name: home, path: / }
`

const APP = Bun.YAML.parse(PLAIN) as Readonly<Record<string, unknown>>

/** The same app in the other layouts, the note kept in each. */
const LAYOUTS: Readonly<Record<string, string>> = {
  'each part on one line': `# note\n${Object.entries(APP)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`)
    .join('')}`,
  'each part in brackets over several lines, a comma after the last': `# note\n${Object.entries(APP)
    .map(([key, value]) =>
      typeof value === 'string'
        ? `'${key}': ${value}\n`
        : `'${key}': ${JSON.stringify(value, undefined, 2).replaceAll(/([}\]"])\n/g, '$1,\n')}\n`
    )
    .join('')}`,
  'the whole file on one line': `# note\n${JSON.stringify(APP)}\n`,
  JSON: `# note\n${JSON.stringify(APP, undefined, 2)}\n`,
  'quoted keys': PLAIN.replaceAll(/^( *(?:- )?)(\w+):/gm, '$1"$2":'),
  'Windows line endings': PLAIN.replaceAll('\n', '\r\n'),
}

const FIELD = { id: 3, name: 'phone', type: 'phone-number' }

/** Each edit, on a text. */
const EDITS: Readonly<Record<string, (text: string) => string | undefined>> = {
  appendRootItems: (text) => appendRootItems(text, 'tables', [{ id: 2, name: 'invoices' }]),
  addRootEntry: (text) => addRootEntry(text, 'env', { KEY: { default: 'a' } }),
  appendPageComponent: (text) => appendPageComponent(text, 'clients', { type: 'text' }),
  'appendPageComponent, to a page with none': (text) =>
    appendPageComponent(text, 'home', { type: 'text' }),
  appendField: (text) => appendField(text, 'clients', FIELD),
  setTableValue: (text) => setTableValue(text, 'clients', ['permissions', 'read'], ['chef']),
  setFieldValue: (text) => setFieldValue(text, 'clients', 'company', { label: 'A: b' }),
  setFieldRule: (text) => setFieldRule(text, 'clients', 'status', { write: ['chef'] }),
  'setFieldRule, a new one': (text) =>
    setFieldRule(text, 'clients', 'company', { write: ['chef'] }),
  renameColumnHeadings: (text) =>
    renameColumnHeadings(text, { table: 'clients', field: 'status', from: 'status', to: 'Stage' }),
  setRootDisplayName: (text) => setRootDisplayName(text, 'Studio'),
  removeRootItem: (text) => removeRootItem(text, 'pages', 'home'),
  replaceRootItem: (text) => replaceRootItem(text, 'pages', 'home', { name: 'home', path: '/h' }),
  replaceField: (text) => replaceField(text, 'clients', 'company', { ...FIELD, id: 1 }),
  removeField: (text) => removeField(text, 'clients', 'status'),
  appendFieldOptions: (text) => appendFieldOptions(text, 'clients', 'status', ['Lost: no']),
  setRootValue: (text) => setRootValue(text, ['design', 'colors', 'primary'], '#123456'),
  appendNestedItem: (text) => appendNestedItem(text, ['auth'], 'roles', { name: 'waiter' }),
}

describe('an app file in any layout', () => {
  test.each(Object.keys(LAYOUTS))('%s is the same app', (layout) => {
    expect(Bun.YAML.parse(LAYOUTS[layout] ?? '')).toEqual(APP)
  })

  for (const [edit, run] of Object.entries(EDITS)) {
    test(`${edit} gives the app it gives one key per line`, () => {
      const wanted: unknown = Bun.YAML.parse(run(PLAIN) ?? '')
      expect(wanted).not.toEqual(APP)
      for (const [layout, text] of Object.entries(LAYOUTS)) {
        const next = run(text) ?? ''
        expect(next, layout).toContain('# note')
        expect(Bun.YAML.parse(next), layout).toEqual(wanted)
        const isWindows = text.includes('\r\n')
        expect(
          next
            .split('\n')
            .slice(0, -1)
            .every((line) => line.endsWith('\r') === isWindows),
          layout
        ).toBe(true)
      }
    })
  }

  test('the display name reads the same in each', () => {
    expect(Object.values(LAYOUTS).map(rootDisplayName)).toEqual(
      Object.values(LAYOUTS).map(() => 'Atelier')
    )
  })
})

describe('tableLayoutProblem', () => {
  test('names a list written twice or kept elsewhere, and nothing for a table it can change', () => {
    expect(tableLayoutProblem(PLAIN, 'clients')).toBeUndefined()
    expect(tableLayoutProblem('name: a\nfields: []\nfields: []\n', 'a')).toEqual({
      kind: 'twice',
      at: 'fields',
      lines: [2, 3],
    })
    expect(
      tableLayoutProblem('tables:\n  - name: a\n    fields: { $ref: ./f.yaml }\n', 'a')?.kind
    ).toBe('elsewhere')
  })
})
