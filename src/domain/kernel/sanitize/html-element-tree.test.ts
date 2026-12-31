/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_HTML_DEPTH,
  MAX_HTML_LENGTH,
  parseHtmlElementTree,
  serializeHtmlNodes,
  textOfHtmlNodes,
  type HtmlNode,
} from './html-element-tree'

const nodesOf = (html: string): readonly HtmlNode[] => {
  const result = parseHtmlElementTree(html)
  if (!result.ok) throw new Error(result.reason)
  return result.nodes
}

describe('parseHtmlElementTree', () => {
  test('reads elements, attributes and text in document order, entities decoded', () => {
    expect(nodesOf('<div class="a" data-x="1&amp;2"><p>Hi &lt;b&gt; &amp; you</p></div>')).toEqual([
      {
        kind: 'element',
        tag: 'div',
        attributes: { class: 'a', 'data-x': '1&2' },
        children: [
          {
            kind: 'element',
            tag: 'p',
            attributes: {},
            children: [{ kind: 'text', text: 'Hi <b> & you' }],
          },
        ],
      },
    ])
  })

  test('never reads the text of a script or a style, and parses no markup inside one', () => {
    const nodes = nodesOf('<script>document.write("<p>x</p>")</script><style>p{}</style><p>y</p>')
    expect(nodes).toEqual([
      { kind: 'element', tag: 'script', attributes: {}, children: [] },
      { kind: 'element', tag: 'style', attributes: {}, children: [] },
      { kind: 'element', tag: 'p', attributes: {}, children: [{ kind: 'text', text: 'y' }] },
    ])
  })

  test('closes void and unclosed elements as a browser does', () => {
    expect(serializeHtmlNodes(nodesOf('<div><br><p>a<p>b</div>'))).toBe(
      '<div><br><p>a</p><p>b</p></div>'
    )
  })

  test('refuses an input that is too large or nested too deep', () => {
    expect(parseHtmlElementTree('x'.repeat(MAX_HTML_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'too-large',
    })
    const deep = `${'<div>'.repeat(MAX_HTML_DEPTH + 2)}x`
    expect(parseHtmlElementTree(deep)).toEqual({ ok: false, reason: 'too-deep' })
  })
})

describe('parseHtmlElementTree, wide input', () => {
  test('reads a document of many siblings in linear time', () => {
    // Building each sibling list by copy would be quadratic: seconds for a
    // hundred thousand siblings, minutes for a 16 MB drawing.
    const siblings = 100_000
    const started = performance.now()
    const nodes = nodesOf(`<div>${'<i>x</i>'.repeat(siblings)}</div>`)
    const elapsed = performance.now() - started
    const [div] = nodes
    expect(div?.kind === 'element' ? div.children.length : 0).toBe(siblings)
    expect(elapsed).toBeLessThan(2000)
  })

  test('merges adjacent text runs and closes what the input left open', () => {
    expect(nodesOf('<p>a &amp; b<b>c')).toEqual([
      {
        kind: 'element',
        tag: 'p',
        attributes: {},
        children: [
          { kind: 'text', text: 'a & b' },
          { kind: 'element', tag: 'b', attributes: {}, children: [{ kind: 'text', text: 'c' }] },
        ],
      },
    ])
  })
})

describe('serializeHtmlNodes', () => {
  test('escapes text and attributes, so what it writes reads back the same', () => {
    const nodes: readonly HtmlNode[] = [
      {
        kind: 'element',
        tag: 'span',
        attributes: { title: 'a "b" <c>', hidden: '' },
        children: [{ kind: 'text', text: '1 < 2 & 3' }],
      },
    ]
    const html = serializeHtmlNodes(nodes)
    expect(html).toBe('<span title="a &quot;b&quot; &lt;c&gt;" hidden>1 &lt; 2 &amp; 3</span>')
    expect(nodesOf(html)).toEqual(nodes)
  })

  test('writes each escaped text run through the given writer, at any depth', () => {
    const html = serializeHtmlNodes(nodesOf('<p>a<b>b &amp; c</b></p>'), (text) => `[${text}]`)
    expect(html).toBe('<p>[a]<b>[b &amp; c]</b></p>')
  })

  test('drops an attribute name HTML cannot carry', () => {
    const node: HtmlNode = {
      kind: 'element',
      tag: 'b',
      attributes: { 'on load="x"': '1', ok: 'y' },
      children: [],
    }
    expect(serializeHtmlNodes([node])).toBe('<b ok="y"></b>')
  })
})

describe('textOfHtmlNodes', () => {
  test('joins every text run, depth first', () => {
    expect(textOfHtmlNodes(nodesOf('<p>Export <b>CSV</b><script>no</script></p>'))).toBe(
      'Export CSV'
    )
  })
})
