/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readToolScript,
  RSX_LIMITS,
  RSX_MAX_BRACE_DEPTH,
  stringAttribute,
  type RsxElement,
  type RsxRead,
} from './retool-toolscript-read'

const read = (source: string, limits = RSX_LIMITS): readonly RsxElement[] => {
  const result = readToolScript(source, limits)
  if (!result.ok) throw new Error(result.reason)
  return result.elements
}

const only = (source: string): RsxElement => {
  const [element] = read(source)
  if (element === undefined) throw new Error('no element')
  return element
}

/** A braced value nested `depth` levels deep. */
const nested = (depth: number) => '{'.repeat(depth) + '1' + '}'.repeat(depth)

const reasonOf = (result: RsxRead): string => (result.ok ? '' : result.reason)

describe('readToolScript: elements', () => {
  test('reads nested elements in file order, self-closing and paired', () => {
    const [app] = read(`<App>
  <Include src="./src/inventory.rsx" />
  <Frame id="$main" type="main">
    <Text id="title" value="Inventory" />
  </Frame>
</App>`)
    expect(app?.type).toBe('App')
    expect(app?.children.map((child) => child.type)).toEqual(['Include', 'Frame'])
    expect(app?.children[1]?.children[0]?.type).toBe('Text')
  })

  test('reads several top-level elements and ignores the whitespace between them', () => {
    expect(read('<A />\n\n<B></B>').map((element) => element.type)).toEqual(['A', 'B'])
  })

  test('reads an empty file as no element', () => {
    expect(read('  \n')).toEqual([])
  })
})

describe('readToolScript: attribute values', () => {
  const element = only(`<Column
  id="d4a8f"
  label="Q &amp; A &quot;now&quot; &#169;"
  single='it is'
  required={true}
  hidden={false}
  size={100}
  ratio={-4.5}
  title={null}
  editableOptions={{ showStepper: true }}
  params={{ map: { pageName: "{{ item.id }}" } }}
  changeset={'[{"value":"{{ skuInput.value }}"}]'}
  query={include("../lib/getInventory.sql", "string")}
  data="{{ getInventoryPaginated.data }}"
  autoResize
/>`)

  test('reads a string, decoding JSX entities', () => {
    expect(stringAttribute(element, 'id')).toBe('d4a8f')
    expect(stringAttribute(element, 'label')).toBe('Q & A "now" ©')
    expect(stringAttribute(element, 'single')).toBe('it is')
  })

  test('classifies braced literals without running them', () => {
    expect(element.attributes.get('required')).toEqual({ kind: 'boolean', value: true })
    expect(element.attributes.get('hidden')).toEqual({ kind: 'boolean', value: false })
    expect(element.attributes.get('size')).toEqual({ kind: 'number', value: 100 })
    expect(element.attributes.get('ratio')).toEqual({ kind: 'number', value: -4.5 })
    expect(element.attributes.get('title')).toEqual({ kind: 'null' })
  })

  test('keeps a JSX object prop as code: it is not a binding, even holding one inside', () => {
    expect(element.attributes.get('editableOptions')).toEqual({
      kind: 'code',
      source: '{ showStepper: true }',
    })
    expect(element.attributes.get('params')?.kind).toBe('code')
  })

  test('reads a braced string literal as a string, and an include as the file it names', () => {
    expect(stringAttribute(element, 'changeset')).toBe('[{"value":"{{ skuInput.value }}"}]')
    expect(element.attributes.get('query')).toEqual({
      kind: 'include',
      path: '../lib/getInventory.sql',
    })
  })

  test('keeps a Retool expression verbatim, and reads a bare name as true', () => {
    expect(stringAttribute(element, 'data')).toBe('{{ getInventoryPaginated.data }}')
    expect(element.attributes.get('autoResize')).toEqual({ kind: 'boolean', value: true })
  })

  test('keeps an attribute named after an Object prototype key as data', () => {
    const named = only('<Text __proto__="x" constructor="y" />')
    expect(stringAttribute(named, '__proto__')).toBe('x')
    expect(stringAttribute(named, 'constructor')).toBe('y')
    expect(({} as Record<string, unknown>)['x']).toBeUndefined()
  })

  test('reads a brace inside a string as text, never as nesting', () => {
    const text = only(`<Text value={"a } b { c"} other="<not a tag>" />`)
    expect(stringAttribute(text, 'value')).toBe('a } b { c')
    expect(stringAttribute(text, 'other')).toBe('<not a tag>')
  })
})

describe('readToolScript: refusals and bounds', () => {
  test('refuses a closing tag that closes nothing, and an element never closed', () => {
    expect(reasonOf(readToolScript('<A>\n</B>'))).toContain('</B> at line 2')
    expect(reasonOf(readToolScript('<A><B /></A>\n<C>'))).toContain('never closes <C>')
  })

  test('refuses markup that is not a ToolScript element', () => {
    expect(reasonOf(readToolScript('<A>\n<!-- a comment --></A>'))).toContain('line 2')
  })

  test(`refuses braces nested deeper than ${RSX_MAX_BRACE_DEPTH} levels`, () => {
    expect(readToolScript(`<A x=${nested(RSX_MAX_BRACE_DEPTH)} />`).ok).toBe(true)
    expect(reasonOf(readToolScript(`<A x=${nested(RSX_MAX_BRACE_DEPTH + 1)} />`))).toContain(
      'braces nested deeper'
    )
  })

  test('refuses a file longer, deeper or larger than its bounds', () => {
    const limits = { maxLength: 200, maxDepth: 3, maxElements: 4 }
    expect(reasonOf(readToolScript('<A />'.repeat(50), limits))).toContain('longer than 200')
    expect(reasonOf(readToolScript('<A><B><C><D /></C></B></A>', limits))).toContain(
      'deeper than 3'
    )
    expect(reasonOf(readToolScript('<A /><A /><A /><A /><A />', limits))).toContain('more than 4')
  })

  test('fails a malformed file in time proportional to its length', () => {
    const started = performance.now()
    const unclosed = readToolScript(`<A ${'a={{b:"x"} '.repeat(20_000)}`)
    const strings = readToolScript(`<B ${'y="'.repeat(20_000)}`)
    expect(unclosed.ok).toBe(false)
    expect(strings.ok).toBe(false)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe('readToolScript, values too long for the lexer', () => {
  // The lexing expression gives up on a lexeme past what the engine can hold,
  // and a global match then simply stops: unchecked, the rest of the file reads as
  // nothing at all, an unclosed attribute string turning a file into no element.
  // On Bun 1.5 that lexeme is between 8 and 10 million characters, above the
  // default `maxLength`, so the guard is reached here through a raised bound.
  const raised = { ...RSX_LIMITS, maxLength: 64_000_000 }

  test('refuses a file the lexer stopped short of, never reads it as empty', () => {
    const unclosed = `<App><Text value={"${'a'.repeat(16_000_000)}`
    expect(readToolScript(unclosed, raised)).toEqual({
      ok: false,
      reason: 'holds a value at line 1 too long to read',
    })
    const closed = `<App><Text value={"${'a'.repeat(16_000_000)}"} /></App>`
    expect(readToolScript(closed, raised).ok).toBe(false)
  })

  test('refuses an unclosed value within the default bound, never reads it as empty', () => {
    expect(readToolScript(`<App><Text value={"${'a'.repeat(1_000_000)}`).ok).toBe(false)
  })

  test('still reads a long string attribute it can lex', () => {
    const read = readToolScript(`<App><Text label="${'a'.repeat(1_000_000)}" /></App>`)
    const [app] = read.ok ? read.elements : []
    const [text] = app?.children ?? []
    expect(text === undefined ? undefined : stringAttribute(text, 'label')?.length).toBe(1_000_000)
  })

  test('still reads a long braced string value it can lex', () => {
    const read = readToolScript(`<App><Text value={"${'a'.repeat(1_000_000)}"} /></App>`)
    const [app] = read.ok ? read.elements : []
    const value = app?.children[0]?.attributes.get('value')
    expect(value?.kind === 'string' ? value.value.length : undefined).toBe(1_000_000)
  })
})
