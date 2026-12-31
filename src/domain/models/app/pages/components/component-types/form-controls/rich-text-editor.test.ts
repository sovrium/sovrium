/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  RichTextActionSchema,
  RichTextEditorTypeLiteral,
  richTextEditorFields,
} from './rich-text-editor'

const decode = Schema.decodeUnknownSync(Schema.Struct(richTextEditorFields))

const ALL_ACTIONS = [
  'bold',
  'italic',
  'strike',
  'heading',
  'list',
  'ordered-list',
  'code-block',
  'blockquote',
  'link',
  'image',
  'table',
  'horizontal-rule',
] as const

describe('RichTextEditorTypeLiteral', () => {
  test('decodes "rich-text-editor"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(RichTextEditorTypeLiteral)('rich-text-editor')).toBe(
      'rich-text-editor'
    )
  })

  test('refuses the FIELD type it wraps', () => {
    // `rich-text` is a table field type, not a component type. The wrapper
    // exists precisely because the two are addressed differently.
    expect(() => Schema.decodeUnknownSync(RichTextEditorTypeLiteral)('rich-text')).toThrow()
  })
})

describe('richTextEditorFields: the minimum', () => {
  test('every key is optional — a bare editor is a display-only editor', () => {
    // Omitting `name` is the documented way to say "no hidden input, nothing
    // submitted", so the empty struct has to decode.
    expect(() => decode({})).not.toThrow()
  })

  test('needs only a name to be submittable', () => {
    expect(decode({ name: 'notes' }).name).toBe('notes')
  })
})

describe('RichTextActionSchema', () => {
  test('decodes all twelve formatting actions', () => {
    for (const action of ALL_ACTIONS) {
      expect(Schema.decodeSync(RichTextActionSchema)(action)).toBe(action)
    }
  })

  test('refuses an unknown action', () => {
    // Closed here where the field's own `toolbar` is open: an unknown action
    // does nothing at all, so it is a typo, and the console's Configuration
    // table publishes the twelve real names rather than the word "string".
    expect(() => Schema.decodeUnknownSync(RichTextActionSchema)('underline')).toThrow()
  })
})

describe('richTextEditorFields: toolbar', () => {
  test('carries a selection of actions', () => {
    const decoded = decode({ toolbar: ['bold', 'italic', 'link'] })
    expect(decoded.toolbar?.length).toBe(3)
    expect(decoded.toolbar?.[2]).toBe('link')
  })

  test('accepts an EMPTY toolbar, which is not the same as omitting it', () => {
    // The docstring is explicit: omitted gives the default six, `[]` means a
    // toolbar-free editor where the slash menu is the only way to a block
    // action. The empty array is a statement, so it must decode.
    expect(decode({ toolbar: [] }).toolbar?.length).toBe(0)
  })

  test('refuses an unknown action inside the toolbar', () => {
    expect(() => decode({ toolbar: ['bold', 'underline'] })).toThrow()
  })
})

describe('richTextEditorFields: the bounded keys', () => {
  test('refuses a non-positive character limit', () => {
    // `maxLength: 0` would draw a counter at its own limit before a keystroke,
    // refusing every one — which is not an editor.
    expect(() => decode({ maxLength: 0 })).toThrow()
    expect(() => decode({ maxLength: -1 })).toThrow()
  })

  test('accepts a positive character limit', () => {
    expect(decode({ maxLength: 2000 }).maxLength).toBe(2000)
  })

  test('refuses an empty name or image bucket', () => {
    expect(() => decode({ name: '' })).toThrow()
    expect(() => decode({ imageBucket: '' })).toThrow()
  })

  test('accepts an EMPTY value and placeholder', () => {
    // Neither carries a length check: an editor opening empty is the ordinary
    // case, and an empty placeholder is how an author suppresses the default.
    const decoded = decode({ value: '', placeholder: '' })
    expect(decoded.value).toBe('')
    expect(decoded.placeholder).toBe('')
  })

  test('`imageBucket` is INERT under a toolbar with no image action', () => {
    // The bucket is read by the image button and the paste handler; declaring it
    // beside `toolbar: ['bold']` simply goes unread. That is a render-time
    // reading the schema deliberately does not encode, and nothing an author
    // wrote is destroyed by it.
    expect(() => decode({ toolbar: ['bold'], imageBucket: 'attachments' })).not.toThrow()
  })
})

describe('richTextEditorFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      label: 'Notes',
      name: 'notes',
      value: '<p>Rack shelf 1200 for the Lyon site.</p>',
      toolbar: ['bold', 'italic', 'heading', 'link', 'image'],
      placeholder: 'Describe the request…',
      maxLength: 2000,
      imageBucket: 'attachments',
      visibility: { roles: ['admin'] },
    })
    expect(decoded.name).toBe('notes')
    expect(decoded.toolbar?.length).toBe(5)
    expect(decoded.maxLength).toBe(2000)
    expect(decoded.imageBucket).toBe('attachments')
  })
})

describe('richTextEditorFields: the character limit is a count', () => {
  /**
   * The same key name on `textarea` refuses a fraction, and the two describe the
   * same thing — the number of characters a control accepts. One contract, one
   * answer.
   */
  test('a fractional character limit is refused', () => {
    expect(() => decode({ maxLength: 2000 })).not.toThrow()
    expect(() => decode({ maxLength: 2000.5 })).toThrow()
  })
})
