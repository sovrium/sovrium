/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readYaml } from './yaml-open-path'
import { editToTree } from './yaml-tree-edit'

type Doc = Record<string, any>

/** `text` once `change` was made to the document it reads as. */
const after = (text: string, change: (doc: Doc) => unknown): string | undefined => {
  const doc = structuredClone(readYaml(text)) as Doc
  return editToTree(text, change(doc) ?? doc)
}

/** The lines `text` gained and lost. */
const difference = (before: string, text: string | undefined) => {
  const [old, now] = [before.split('\n'), (text ?? '').split('\n')]
  return {
    added: now.filter((line) => !old.includes(line)),
    lost: old.filter((line) => !now.includes(line)),
  }
}

const COMPANIES = `# The companies the studio works for.
name: companies # stored name
label: Company
fields:
  # The name comes first.
  - { id: 1, name: name, label: Name }
  - id: 2
    name: size
    options: [Small, Large] # as the studio says it
permissions:
  read: authenticated
  delete: [admin]
`

describe('editToTree, on lines of their own', () => {
  test('answers the same bytes for the same document', () => {
    expect(editToTree(COMPANIES, readYaml(COMPANIES))).toBe(COMPANIES)
  })

  test('sets one value and keeps the comment after it', () => {
    const text = after(COMPANIES, (doc) => {
      doc['name'] = 'clients'
    })
    expect(difference(COMPANIES, text)).toEqual({
      added: ['name: clients # stored name'],
      lost: ['name: companies # stored name'],
    })
  })

  test('adds an item to a list in brackets, its comment kept', () => {
    const text = after(COMPANIES, (doc) => {
      doc['fields'][1].options.push('Huge')
    })
    expect(difference(COMPANIES, text).added).toEqual([
      '    options: [Small, Large, Huge] # as the studio says it',
    ])
  })

  test('adds a block item where the items are not all in braces', () => {
    const text = after(COMPANIES, (doc) => {
      doc['fields'].push({ id: 3, name: 'vat', label: 'VAT number' })
    })
    expect(difference(COMPANIES, text)).toEqual({
      added: ['  - id: 3', '    name: vat', '    label: VAT number'],
      lost: [],
    })
  })

  test('adds a mapping, takes a key out, and leaves the rest', () => {
    const text = after(COMPANIES, (doc) => {
      doc['permissions'].fields = [{ field: 'size', read: ['admin'] }]
      delete doc['permissions'].read
    })
    expect(difference(COMPANIES, text)).toEqual({
      added: ['  fields:', '    - { field: size, read: [admin] }'],
      lost: ['  read: authenticated'],
    })
  })

  test('takes out the first key of an item, and an item', () => {
    const text = after(COMPANIES, (doc) => {
      doc['fields'].splice(0, 1)
      delete doc['fields'][0].id
    })
    expect(text).toContain('  - name: size\n    options: [Small, Large] # as the studio says it')
    expect(text).toContain('# The name comes first.')
  })

  test('keeps a long text as lines when one of them changes', () => {
    const long = `title: A page\nbody: |\n  First line.\n\n  Last line.\nend: 1\n`
    const text = after(long, (doc) => {
      doc['body'] = 'First line.\n\nAnother line.\n'
    })
    expect(difference(long, text)).toEqual({ added: ['  Another line.'], lost: ['  Last line.'] })
  })

  test('replaces a mapping by a value, and a value by a mapping', () => {
    const text = `access: authenticated # the team\nshow:\n  all: true\nend: 1\n`
    const next = { access: { require: ['admin'] }, show: 'none', end: 1 }
    expect(editToTree(text, next)).toBe(
      'access: # the team\n  require: [admin]\nshow: none\nend: 1\n'
    )
  })

  test('leaves a blank line between items where the list has one', () => {
    const text = `- name: a\n  path: /a\n\n- name: b\n  path: /b\n`
    expect(after(text, (doc) => [...(doc as unknown as unknown[]), { name: 'c' }])).toBe(
      `${text}\n- name: c\n`
    )
    expect(after(text, (doc) => [(doc as unknown as unknown[])[1]])).toBe('- name: b\n  path: /b\n')
  })

  test('finds a key holding a dot, as translations are written', () => {
    const text = `en:\n  nav.tasks: Tasks # menu\n  nav.home: Home\n`
    expect(
      after(text, (doc) => {
        doc['en']['nav.tasks'] = 'Errands'
      })
    ).toBe(`en:\n  nav.tasks: Errands # menu\n  nav.home: Home\n`)
  })

  test('keeps Windows line endings', () => {
    const text = 'a: 1\r\nb: [x]\r\n'
    expect(
      after(text, (doc) => {
        doc['b'].push('z')
      })
    ).toBe('a: 1\r\nb: [x, z]\r\n')
  })
})

const LIST = `# The companies as rows.
type: table
columns:
  - { field: name } # always first
  - { field: size }
`

const BRACKETS = `items:
  [
    { label: Tasks, href: /tasks }, # opened every morning
    { label: Home, href: /home },
  ]
flat: [a, b, c]
`

describe('editToTree, in brackets', () => {
  test('adds an item in braces beside items in braces, one line more', () => {
    const text = after(LIST, (doc) => {
      doc['columns'].push({ field: 'vat_number' })
    })
    expect(text).toBe(`${LIST}  - { field: vat_number }\n`)
  })

  test('adds a key inside the braces of an item', () => {
    const text = after(LIST, (doc) => {
      doc['columns'][0].width = 200
    })
    expect(text).toContain('  - { field: name, width: 200 } # always first\n')
  })

  test('adds and inserts on lines of their own where the others have one', () => {
    const last = after(BRACKETS, (doc) => {
      doc['items'].push({ label: 'Calls', href: '/calls' })
    })
    expect(last).toContain(
      '    { label: Home, href: /home },\n    { label: Calls, href: /calls }\n  ]'
    )
    const between = after(BRACKETS, (doc) => {
      doc['items'].splice(1, 0, { label: 'Calls', href: '/calls' })
    })
    expect(between).toContain(
      '# opened every morning\n    { label: Calls, href: /calls },\n    { label: Home'
    )
  })

  test('takes an item out with its line, or from between the others', () => {
    const text = after(BRACKETS, (doc) => {
      doc['items'].splice(0, 1)
      doc['flat'].splice(1, 1)
    })
    expect(text).toBe('items:\n  [\n    { label: Home, href: /home },\n  ]\nflat: [a, c]\n')
  })

  test('reaches a value inside brackets inside brackets', () => {
    const text = `a: { b: [{ c: 1, 'd e': { f: x } }], g: 2 } # note\n`
    expect(
      after(text, (doc) => {
        doc['a'].b[0]['d e'].f = 'z'
      })
    ).toBe(`a: { b: [{ c: 1, 'd e': { f: z } }], g: 2 } # note\n`)
  })
})

describe('editToTree, where no line reads with certainty', () => {
  test('gives no text for a value an anchor shares', () => {
    const text = `a: &x { n: 1 }\nb: *x\n`
    expect(
      after(text, (doc) => {
        doc['b'] = { n: 2 }
        doc['a'] = { n: 1, m: 3 }
      })
    ).toBeUndefined()
  })

  test('gives no text for a key written twice', () => {
    expect(editToTree('a: 1\na: 2\n', { a: 3 })).toBeUndefined()
  })

  test('gives no text when the document itself becomes something else', () => {
    expect(editToTree('a: 1\n', ['a'])).toBeUndefined()
  })
})

describe('editToTree, the file of a part', () => {
  const FLEET = { $ref: './config/tables/fleet.yaml' }

  test('names it on one line of the list, whatever shape the other items have', () => {
    const inBraces = 'tables:\n  - { id: 1, name: tasks }\n'
    expect(after(inBraces, (doc) => doc['tables'].push(FLEET) && doc)).toBe(
      `${inBraces}  - $ref: ./config/tables/fleet.yaml\n`
    )
    const includes = 'tables:\n  - { $ref: ./a.yaml }\n'
    expect(after(includes, (doc) => doc['tables'].push(FLEET) && doc)).toBe(
      `${includes}  - { $ref: ./config/tables/fleet.yaml }\n`
    )
  })

  test('names the first of a list, and a whole key, under the key', () => {
    expect(after('name: studio\n', (doc) => ({ ...doc, tables: [FLEET] }))).toBe(
      'name: studio\ntables:\n  - $ref: ./config/tables/fleet.yaml\n'
    )
    expect(
      after('name: studio\n', (doc) => ({ ...doc, design: { $ref: './config/design.yaml' } }))
    ).toBe('name: studio\ndesign:\n  $ref: ./config/design.yaml\n')
  })

  test('opens the brackets of a list that held nothing', () => {
    expect(
      after('tables: [] # none yet\npages: []\n', (doc) => ({ ...doc, tables: [FLEET] }))
    ).toBe('tables: # none yet\n  - $ref: ./config/tables/fleet.yaml\npages: []\n')
  })

  test('takes the place of what stood there, its comment above kept', () => {
    const text =
      'tables:\n  # The cars.\n  - id: 2\n    name: fleet\n    fields:\n      - { id: 1 }\n'
    expect(after(text, (doc) => ({ ...doc, tables: [FLEET] }))).toBe(
      'tables:\n  # The cars.\n  - $ref: ./config/tables/fleet.yaml\n'
    )
  })

  test('quotes a path YAML would read otherwise', () => {
    const named = { $ref: './config/pages/Who: us #1.yaml' }
    const text = after('name: studio\n', (doc) => ({ ...doc, pages: [named] }))
    expect(text).toContain('- $ref: "./config/pages/Who: us #1.yaml"')
    expect(readYaml(text ?? '')).toEqual({ name: 'studio', pages: [named] })
  })
})
