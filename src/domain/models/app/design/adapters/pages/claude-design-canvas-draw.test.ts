/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseHtmlElementTree } from '@/domain/kernel/sanitize/html-element-tree'
import {
  boardPolicyOf,
  drawnTextsOf,
  imageOriginsOf,
  serializeBoardNodes,
  withPlaceholders,
  withScopedIds,
} from './claude-design-canvas-draw'

const nodesOf = (html: string) => {
  const parsed = parseHtmlElementTree(html)
  if (!parsed.ok) throw new Error('unparsed')
  return parsed.nodes
}

describe('drawnTextsOf', () => {
  test('records the text a bound node draws, never a literal copy or a locked one', () => {
    const texts = drawnTextsOf(
      nodesOf(
        '<h1 data-kit="text" data-sovrium-id="p:/components/0">Kestrel <b>Dawn</b></h1>' +
          '<p data-kit="text" data-sovrium-id="p:/components/1" data-kit-content>Literal</p>' +
          '<table data-kit="table" data-sovrium-id="p:/components/2" data-kit-locked="island"><td>row</td></table>'
      )
    )
    expect(texts).toEqual({ 'p:/components/0': 'Kestrel Dawn' })
  })
})

describe('serializeBoardNodes', () => {
  test('parts every {{ of a text with a comment, which the page import reads through', () => {
    const html = serializeBoardNodes(nodesOf('<p>Acme {{beta}} and {{{x}}}</p>'))
    expect(html).toBe('<p>Acme {<!---->{beta}} and {<!---->{<!---->{x}}}</p>')
    expect(nodesOf(html)).toEqual(nodesOf('<p>Acme {{beta}} and {{{x}}}</p>'))
  })

  test('writes every {{ of an attribute as the hole each board fills with {{', () => {
    expect(serializeBoardNodes(nodesOf('<input placeholder="Find {{beta}}">'))).toBe(
      '<input placeholder="Find {{$braces}}beta}}">'
    )
  })

  test('leaves a drawing holding no {{ as the plain serializer writes it', () => {
    expect(serializeBoardNodes(nodesOf('<p title="a { b">c } d</p>'))).toBe(
      '<p title="a { b">c } d</p>'
    )
  })
})

describe('the board policy', () => {
  test('lets nothing leave but the https images the board draws', () => {
    const origins = imageOriginsOf('<img src="https://images.example/a.png"><img src="b.png">')
    expect(origins).toEqual(['https://images.example'])
    const policy = boardPolicyOf(origins)
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("connect-src 'none'")
    expect(policy).toContain('https://images.example')
  })
})

describe('withPlaceholders', () => {
  test('replaces a binding left in drawn text by the name it reads', () => {
    expect(withPlaceholders('On watch: $currentUser.name')).toBe('On watch: [name]')
  })
})

describe('withScopedIds', () => {
  test('scopes every id and every id it references, leaving other attributes as written', () => {
    const scoped = serializeBoardNodes(
      withScopedIds(
        nodesOf(
          '<div><label for="field-name">Name</label>' +
            '<input id="field-name" name="name" aria-labelledby="a  b" placeholder="field-name"></div>'
        ),
        'listing'
      )
    )
    expect(scoped).toContain('for="listing--field-name"')
    expect(scoped).toContain('id="listing--field-name"')
    expect(scoped).toContain('aria-labelledby="listing--a listing--b"')
    expect(scoped).toContain('name="name"')
    expect(scoped).toContain('placeholder="field-name"')
  })

  test('an in-page link and a popover button follow the id they name; other addresses stay', () => {
    const scoped = serializeBoardNodes(
      withScopedIds(
        nodesOf(
          '<div><a href="#setup">Setup</a><a href="#">Top</a><a href="/fleet">Fleet</a>' +
            '<button popovertarget="zoom">Zoom</button><div id="zoom" popover></div>' +
            '<h2 id="setup">Setup</h2></div>'
        ),
        'docs'
      )
    )
    expect(scoped).toContain('href="#docs--setup"')
    expect(scoped).toContain('id="docs--setup"')
    expect(scoped).toContain('href="#"')
    expect(scoped).toContain('href="/fleet"')
    expect(scoped).toContain('popovertarget="docs--zoom"')
    expect(scoped).toContain('id="docs--zoom"')
  })

  test('rewrites values on the parsed tree, so an id carrying markup stays one escaped value', () => {
    const scoped = serializeBoardNodes(
      withScopedIds(nodesOf('<label for="a--b&quot;><script>x</script>">x</label>'), 'v--w')
    )
    expect(scoped).not.toContain('<script>')
    expect(scoped).toContain('for="v--w--a--b&quot;&gt;&lt;script&gt;x&lt;/script&gt;"')
  })
})
