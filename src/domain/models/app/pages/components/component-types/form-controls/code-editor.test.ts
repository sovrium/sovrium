/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CodeEditorTypeLiteral, codeEditorFields } from './code-editor'

const decode = Schema.decodeUnknownSync(Schema.Struct(codeEditorFields))

describe('CodeEditorTypeLiteral', () => {
  test('decodes "code-editor"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(CodeEditorTypeLiteral)('code-editor')).toBe('code-editor')
  })

  test('refuses the config-editor names it must not be mistaken for', () => {
    // Config-editor types (which would POST into the records API behind a
    // Save button) do not exist. This type edits a VALUE and carries no submit
    // control; none of those names may decode here.
    expect(() => Schema.decodeUnknownSync(CodeEditorTypeLiteral)('schema-code-editor')).toThrow()
    expect(() => Schema.decodeUnknownSync(CodeEditorTypeLiteral)('code')).toThrow()
  })
})

describe('codeEditorFields: the minimum', () => {
  test('every key is optional — a bare editor is a display-only editor', () => {
    expect(() => decode({})).not.toThrow()
  })

  test('needs only a name to be submittable', () => {
    expect(decode({ name: 'formula' }).name).toBe('formula')
  })
})

describe('codeEditorFields: language is deliberately OPEN', () => {
  test('decodes each of the eleven grammars that ship', () => {
    for (const language of [
      'javascript',
      'typescript',
      'jsx',
      'tsx',
      'json',
      'html',
      'css',
      'sql',
      'markdown',
      'python',
      'yaml',
    ]) {
      expect(decode({ language }).language).toBe(language)
    }
  })

  test('accepts an ARBITRARY grammar name rather than refusing it', () => {
    // The opposite call from `rich-text-editor.toolbar`, and deliberately: an
    // unknown toolbar action does nothing at all, while an unknown language
    // still edits as plain text. A closed union here would refuse a config that
    // works.
    expect(decode({ language: 'brainfuck' }).language).toBe('brainfuck')
    expect(decode({ language: 'COBOL' }).language).toBe('COBOL')
  })

  test('refuses an EMPTY language, which names no grammar at all', () => {
    // Open is not unchecked: omitting the key is how an author asks for plain
    // text, so an empty string is a second spelling of the default.
    expect(() => decode({ language: '' })).toThrow()
  })
})

describe('codeEditorFields: tabSize', () => {
  test('accepts both ends of the range', () => {
    expect(decode({ tabSize: 1 }).tabSize).toBe(1)
    expect(decode({ tabSize: 8 }).tabSize).toBe(8)
  })

  test('refuses a width below one or above eight', () => {
    // Zero is an indent that does not indent; nine is past the point where an
    // indent level fits the bounded box the editor draws.
    expect(() => decode({ tabSize: 0 })).toThrow()
    expect(() => decode({ tabSize: 9 })).toThrow()
    expect(() => decode({ tabSize: -2 })).toThrow()
  })
})

describe('codeEditorFields: the height bounds', () => {
  test('accepts positive row counts', () => {
    const decoded = decode({ minLines: 3, maxLines: 20 })
    expect(decoded.minLines).toBe(3)
    expect(decoded.maxLines).toBe(20)
  })

  test('refuses a non-positive row count at either bound', () => {
    // A box reserving zero rows reserves nothing, which is the layout jump the
    // minimum exists to prevent.
    expect(() => decode({ minLines: 0 })).toThrow()
    expect(() => decode({ maxLines: 0 })).toThrow()
    expect(() => decode({ minLines: -1 })).toThrow()
  })

  test('an INVERTED pair is not refused — the ordering is not encoded', () => {
    // `minLines` above `maxLines` is nonsense, and the schema says nothing about
    // it: the two are independent bounded numbers with no cross-key check. That
    // is a render-time reading, pinned here so its absence is deliberate rather
    // than assumed.
    expect(() => decode({ minLines: 20, maxLines: 3 })).not.toThrow()
  })
})

describe('codeEditorFields: the flags and the value', () => {
  test('carries both booleans', () => {
    const decoded = decode({ lineNumbers: false, readOnly: true })
    expect(decoded.lineNumbers).toBe(false)
    expect(decoded.readOnly).toBe(true)
  })

  test('refuses a non-boolean flag', () => {
    expect(() => decode({ readOnly: 'yes' })).toThrow()
  })

  test('refuses an empty name but accepts an EMPTY value', () => {
    // `name` keys a submitted value and cannot be blank; `value` carries no
    // length check, because an editor opening empty is the ordinary case.
    expect(() => decode({ name: '' })).toThrow()
    expect(decode({ value: '' }).value).toBe('')
  })

  test('`name` is INERT under `readOnly`, not refused', () => {
    // Read-only keeps the text selectable and copyable and refuses edits; the
    // hidden input under `name` still exists and still submits whatever it was
    // opened with. Neither key destroys the other, so this composes rather than
    // being a contradiction the schema has to catch.
    expect(() => decode({ name: 'formula', readOnly: true })).not.toThrow()
  })
})

describe('codeEditorFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      label: 'Formula',
      name: 'formula',
      value: 'SUM({amount}) * 1.2',
      language: 'sql',
      lineNumbers: true,
      readOnly: false,
      tabSize: 4,
      minLines: 5,
      maxLines: 12,
      visibility: { roles: ['admin'] },
    })
    expect(decoded.language).toBe('sql')
    expect(decoded.tabSize).toBe(4)
    expect(decoded.minLines).toBe(5)
    expect(decoded.value).toBe('SUM({amount}) * 1.2')
  })
})

describe('codeEditorFields: the line bounds are counts', () => {
  /**
   * Both bound the same box in ROWS, so a fraction names no height. `textarea`
   * refuses a fractional `rows` too: the three have the same shape.
   */
  test('a fractional line bound is refused', () => {
    expect(() => decode({ minLines: 3, maxLines: 20 })).not.toThrow()
    expect(() => decode({ minLines: 3.5 })).toThrow()
    expect(() => decode({ maxLines: 20.5 })).toThrow()
  })
})
