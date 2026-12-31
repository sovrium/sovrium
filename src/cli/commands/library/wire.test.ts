/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bindingName, planYamlAppend, planYamlWire, renderYamlFragment } from './wire'

const REF = './library/block/hero-centered.yaml'
const LINE = `  - ${'$'}ref: ${REF}`

const inserted = (text: string): string => {
  const plan = planYamlWire(text, 'components', REF)
  if (plan.kind !== 'insert') throw new Error(`expected an insert, got ${plan.kind}`)
  return plan.text
}

describe('planYamlWire', () => {
  test('appends one line at the end of an existing block sequence, before the next key', () => {
    const root = [
      '# a comment that must survive',
      'name: app',
      'components:',
      '  - name: card',
      '    type: container',
      '',
      'pages: []',
      '',
    ].join('\n')
    expect(inserted(root)).toBe(
      [
        '# a comment that must survive',
        'name: app',
        'components:',
        '  - name: card',
        '    type: container',
        LINE,
        '',
        'pages: []',
        '',
      ].join('\n')
    )
  })

  test('follows the indentation of the existing items, including an indentless sequence', () => {
    const root = 'name: app\ncomponents:\n- name: card\n  type: container\npages: []\n'
    expect(inserted(root)).toBe(
      `name: app\ncomponents:\n- name: card\n  type: container\n- ${'$'}ref: ${REF}\npages: []\n`
    )
  })

  test('creates the key at the end of the file when it is absent', () => {
    expect(inserted('name: app\n')).toBe(`name: app\n\ncomponents:\n${LINE}\n`)
    expect(inserted('name: app')).toBe(`name: app\n\ncomponents:\n${LINE}\n`)
  })

  test('refuses to guess at a key whose value sits on its own line', () => {
    for (const value of ['[a]', '{ $ref: ./components.yaml }', '*shared', '&anchor']) {
      const plan = planYamlWire(`name: app\ncomponents: ${value}\n`, 'components', REF)
      expect(plan.kind).toBe('unwirable')
    }
  })

  test('turns an empty flow sequence into a block sequence holding the one line', () => {
    expect(inserted('name: app\ncomponents: []\npages: []\n')).toBe(
      `name: app\ncomponents:\n${LINE}\npages: []\n`
    )
    expect(inserted('components: [ ]  # none yet\n')).toBe(`components:  # none yet\n${LINE}\n`)
  })

  test('refuses a key declared twice, naming its lines and what to change', () => {
    expect(planYamlWire('components:\n  - a\ncomponents:\n  - b\n', 'components', REF)).toEqual({
      kind: 'unwirable',
      reason: '`components` is written twice, on lines 1 and 3',
      fix: 'Merge the two',
    })
  })

  test('keeps Windows line endings, reads a quoted key and a document in braces', () => {
    expect(inserted('name: app\r\n"components":\r\n  - a\r\n')).toBe(
      `name: app\r\n"components":\r\n  - a\r\n${LINE}\r\n`
    )
    expect(inserted('{ name: app }\n')).toBe(`name: app\n\ncomponents:\n${LINE}\n`)
  })

  test('reports a line already present rather than adding a second one', () => {
    expect(planYamlWire(`components:\n${LINE}\n`, 'components', REF).kind).toBe('already-wired')
    expect(planYamlWire(`components: [{ ${'$'}ref: ${REF} }]\n`, 'components', REF).kind).toBe(
      'already-wired'
    )
  })
})

/** One item to append, at an indentation. */
const item = (indent: number): string => `${' '.repeat(indent)}- { id: 2 }`

describe('planYamlAppend', () => {
  test('opens a list in brackets, each entry kept as it was written', () => {
    expect(planYamlAppend(`tables: [{id: 1}] # all\npages: []\n`, 'tables', item)).toEqual({
      kind: 'insert',
      text: 'tables: # all\n  - {id: 1}\n  - { id: 2 }\npages: []\n',
      line: '  - { id: 2 }',
    })
  })

  test('refuses a list kept in another file, and one written with a tag', () => {
    expect(planYamlAppend('tables: { $ref: ./t.yaml }\n', 'tables', item)).toMatchObject({
      reason: '`tables` is kept in another file',
    })
    expect(planYamlAppend('tables: !!seq [1]\n', 'tables', item)).toMatchObject({
      reason: '`tables`, on line 1, is written in a way no entry can be added to',
      fix: 'Write `tables` one entry per line',
    })
  })
})

describe('renderYamlFragment', () => {
  test('opens with the provenance comment and carries no trailing spaces', () => {
    const text = renderYamlFragment('sovrium-library: block/x@1.2.3', {
      name: 'x',
      props: { className: 'a' },
    })
    expect(text.split('\n')[0]).toBe('# sovrium-library: block/x@1.2.3')
    expect(text.split('\n').every((line) => line === line.trimEnd())).toBe(true)
    expect(Bun.YAML.parse(text)).toEqual({ name: 'x', props: { className: 'a' } })
  })

  test('writes a value whose only escapes are double quotes in single quotes', () => {
    const text = renderYamlFragment([], { content: 'Say "hi"' })
    expect(text).toBe(`content: 'Say "hi"'\n`)
    expect(Bun.YAML.parse(text)).toEqual({ content: 'Say "hi"' })
  })

  test('keeps a value holding a line break and double quotes double-quoted, and readable', () => {
    const value = { content: '# A comment line\nprint("Hello world!")' }
    expect(Bun.YAML.parse(renderYamlFragment([], [value]))).toEqual([value])
  })
})

describe('bindingName', () => {
  test('camel-cases a kebab name', () => {
    expect(bindingName('hero-home')).toBe('heroHome')
    expect(bindingName('form-to-brevo')).toBe('formToBrevo')
  })
})
