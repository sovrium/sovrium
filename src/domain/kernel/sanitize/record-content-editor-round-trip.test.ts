/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the rich-text editor writes, served back by the record profile byte for
 * byte. The HTML is not written by hand: it is the editor's own serialisation,
 * through the schema of the extensions the editor field registers
 * (`islands/parts/rich-text-editor-field/index.tsx`) and ProseMirror's
 * `DOMSerializer`, into a minimal document that writes HTML as a browser's
 * `innerHTML` does.
 */

import { getSchema } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { DOMSerializer, type Schema } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, test } from 'bun:test'
import { sanitizeRecordRichText, sanitizeRichTextHTML } from './html-sanitization'

/** One element or text node of the minimal document. */
interface FakeNode {
  readonly nodeType: number
  readonly tag?: string
  readonly text?: string
  readonly attributes: (readonly [string, string])[]
  readonly children: FakeNode[]
  appendChild: (child: FakeNode) => FakeNode
  setAttribute: (name: string, value: string) => void
}

const fakeNode = (nodeType: number, tag?: string, text?: string): FakeNode => {
  const node: FakeNode = {
    nodeType,
    ...(tag === undefined ? {} : { tag }),
    ...(text === undefined ? {} : { text }),
    attributes: [],
    children: [],
    appendChild: (child) => {
      node.children.push(child)
      return child
    },
    setAttribute: (name, value) => {
      const kept = node.attributes.filter(([key]) => key !== name)
      node.attributes.splice(0, node.attributes.length, ...kept, [name, String(value)])
    },
  }
  return node
}

const fakeDocument = {
  createElement: (tag: string) => fakeNode(1, tag.toLowerCase()),
  createElementNS: (_ns: string, tag: string) => fakeNode(1, tag.toLowerCase()),
  createTextNode: (text: string) => fakeNode(3, undefined, text),
  createDocumentFragment: () => fakeNode(11),
}

const VOID = new Set(['img', 'br', 'hr', 'col', 'input'])

/** HTML as a browser's `innerHTML` writes it. */
const serialize = (node: FakeNode): string => {
  if (node.nodeType === 3)
    return (node.text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll(String.fromCharCode(0xa0), '&nbsp;')
  const inner = node.children.map(serialize).join('')
  if (node.tag === undefined) return inner
  const attributes = node.attributes
    .map(
      ([name, value]) => ` ${name}="${value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`
    )
    .join('')
  return VOID.has(node.tag)
    ? `<${node.tag}${attributes}>`
    : `<${node.tag}${attributes}>${inner}</${node.tag}>`
}

/** The extensions the editor field registers, as it registers them. */
const schema: Schema = getSchema([
  StarterKit.configure({ link: false }),
  Link.configure({ openOnClick: false }),
  Image,
  Table.configure({ resizable: true }),
  TableRow,
  TableCell,
  TableHeader,
])

/** The HTML the editor writes for a document. */
const editorHtml = (content: readonly unknown[]): string => {
  const doc = schema.nodeFromJSON({ type: 'doc', content })
  const fragment = DOMSerializer.fromSchema(schema).serializeFragment(doc.content, {
    document: fakeDocument as unknown as Document,
  })
  return serialize(fragment as unknown as FakeNode)
}

const text = (value: string, marks?: readonly unknown[]) => ({
  type: 'text',
  text: value,
  ...(marks === undefined ? {} : { marks }),
})
const paragraph = (...content: readonly unknown[]) => ({ type: 'paragraph', content })
const item = (value: string) => ({ type: 'listItem', content: [paragraph(text(value))] })

/** One document per toolbar action, and the image the editor inserts. */
const TOOLBAR_DOCUMENTS: Readonly<Record<string, readonly unknown[]>> = {
  bold: [paragraph(text('Ship '), text('Thursday', [{ type: 'bold' }]))],
  italic: [paragraph(text('a draft', [{ type: 'italic' }]))],
  strike: [paragraph(text('old plan', [{ type: 'strike' }]))],
  underline: [paragraph(text('the deadline', [{ type: 'underline' }]))],
  code: [paragraph(text('Run '), text('bun install', [{ type: 'code' }]))],
  hardBreak: [paragraph(text('Line one'), { type: 'hardBreak' }, text('Line two'))],
  heading: [{ type: 'heading', attrs: { level: 2 }, content: [text('Decisions')] }],
  bulletList: [{ type: 'bulletList', content: [item('Sketches'), item('Moodboard')] }],
  orderedList: [{ type: 'orderedList', content: [item('First'), item('Second')] }],
  orderedListFromThree: [
    { type: 'orderedList', attrs: { start: 3 }, content: [item('Third'), item('Fourth')] },
  ],
  codeBlock: [{ type: 'codeBlock', content: [text('const a = 1 < 2 && b')] }],
  blockquote: [{ type: 'blockquote', content: [paragraph(text('Less, but better.'))] }],
  link: [
    paragraph(
      text('the brief', [{ type: 'link', attrs: { href: 'https://studio.example/brief?a=1&b=2' } }])
    ),
  ],
  horizontalRule: [paragraph(text('Above')), { type: 'horizontalRule' }, paragraph(text('Below'))],
  image: [{ type: 'image', attrs: { src: 'https://cdn.example/sketch.png', alt: 'A sketch' } }],
}

describe("the editor's output through the record profile", () => {
  for (const [action, content] of Object.entries(TOOLBAR_DOCUMENTS)) {
    test(`${action}: served back byte for byte`, () => {
      const written = editorHtml(content)
      expect(written).not.toContain(' class=')
      expect(sanitizeRecordRichText(written)).toBe(written)
    })
  }

  test("the editor's link is written with the record profile's relation and a new tab", () => {
    expect(editorHtml(TOOLBAR_DOCUMENTS['link'] ?? [])).toBe(
      '<p><a target="_blank" rel="noopener noreferrer nofollow" href="https://studio.example/brief?a=1&amp;b=2">the brief</a></p>'
    )
  })

  test("a table loses only what customHTML's profile drops too: its sizing and its cell spans", () => {
    const written = editorHtml([
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [{ type: 'tableHeader', content: [paragraph(text('Day'))] }],
          },
          { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text('Mon'))] }] },
        ],
      },
    ])
    expect(written).not.toContain(' class=')
    expect(sanitizeRecordRichText(written)).toBe(sanitizeRichTextHTML(written))
    expect(sanitizeRecordRichText(written)).toBe(
      '<table><tbody><tr><th><p>Day</p></th></tr><tr><td><p>Mon</p></td></tr></tbody></table>'
    )
  })
})
