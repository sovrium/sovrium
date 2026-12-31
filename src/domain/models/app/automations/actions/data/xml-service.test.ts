/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildXmlDocument, decodeXmlText, parseXmlDocument } from './xml-service'

const read = (xml: string, arrayPaths: readonly string[] = []) =>
  parseXmlDocument(xml, { maxBytes: 1024 * 1024, arrayPaths })

const value = <T>(result: {
  readonly ok: boolean
  readonly value?: T
  readonly reason?: string
}) => {
  if (!result.ok) throw new Error(result.reason)
  return result.value as T
}

describe('parseXmlDocument', () => {
  test('reads elements, @ attributes, #text, listed paths as lists, and keeps text as text', () => {
    const xml =
      '<?xml version="1.0"?><order id="PO-1"><postcode>01234</postcode><item sku="B"><qty>40</qty></item></order>'
    expect(value(read(xml, ['order.item']))).toEqual({
      order: { '@id': 'PO-1', postcode: '01234', item: [{ '@sku': 'B', qty: '40' }] },
    })
  })

  test('refuses a DOCTYPE or an ENTITY declaration before reading anything', () => {
    for (const xml of [
      '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
      '<!doctype a><a/>',
      '<a><!-- <!ENTITY x "y"> --></a>',
    ]) {
      const result = read(xml)
      expect(result.ok).toBe(false)
      expect(result.ok ? '' : result.reason).toContain('DOCTYPE')
    }
  })

  test('refuses a document over its byte bound, counting bytes rather than characters', () => {
    const result = parseXmlDocument('<a>éé</a>', { maxBytes: 10, arrayPaths: [] })
    expect(result.ok ? '' : result.reason).toContain('10')
    expect(parseXmlDocument('<a>ee</a>', { maxBytes: 10, arrayPaths: [] }).ok).toBe(true)
  })

  test('refuses nesting deeper than 100 levels and malformed XML', () => {
    const deep = read(`${'<n>'.repeat(150)}x${'</n>'.repeat(150)}`)
    expect(deep.ok ? '' : deep.reason).toContain('100')
    expect(read('<a><b></a>').ok).toBe(false)
  })

  test('decodes the predefined entities once and leaves any other reference as written', () => {
    expect(value(read('<a b="x&amp;&quot;y">D &amp; F &amp;lt; &#65;&#x42; &nbsp;</a>'))).toEqual({
      a: { '@b': 'x&"y', '#text': 'D & F &lt; AB &nbsp;' },
    })
    expect(decodeXmlText('&#0;&#xD800;')).toBe('&#0;&#xD800;')
  })

  test('reads a CDATA section literally and in place', () => {
    expect(value(read('<a><b><![CDATA[x &amp; <y>]]></b><c>t<![CDATA[ & ]]>u</c></a>'))).toEqual({
      a: { b: 'x &amp; <y>', c: 't & u' },
    })
  })

  test('reads a CDATA opener inside a comment or an instruction as part of it, keeping the elements between', () => {
    expect(value(read('<r><!-- <![CDATA[ --><x>a</x><!-- ]]> --></r>'))).toEqual({ r: { x: 'a' } })
    expect(value(read('<r><?pi <![CDATA[ ?><x>1</x><![CDATA[ q ]]></r>'))).toEqual({
      r: { x: '1', '#text': 'q' },
    })
  })

  test('keeps namespace prefixes in names, and drops comments and processing instructions', () => {
    expect(
      value(read('<x:a xmlns:x="urn:x"><?pi data?><!-- note --><x:b x:k="1">t</x:b></x:a>'))
    ).toEqual({ 'x:a': { '@xmlns:x': 'urn:x', 'x:b': { '@x:k': '1', '#text': 't' } } })
  })

  test('refuses an element or attribute named after an inherited property, polluting nothing', () => {
    for (const xml of [
      '<a><__proto__><polluted>1</polluted></__proto__></a>',
      '<a><constructor>1</constructor></a>',
      '<a><prototype>1</prototype></a>',
      '<a><toString>1</toString></a>',
      '<a __proto__="1"><b>1</b></a>',
      '<a constructor="x"/>',
    ]) {
      expect(read(xml).ok, xml).toBe(false)
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('buildXmlDocument', () => {
  test('writes compact XML under the root, @ keys as attributes, #text as text, lists repeated', () => {
    const written = buildXmlDocument(
      { '@number': 'INV-7', customer: 'A', line: [{ '@sku': 'B', '#text': '40' }, { '#text': 2 }] },
      { root: 'invoice', declaration: true }
    )
    expect(value(written)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><invoice number="INV-7"><customer>A</customer><line sku="B">40</line><line>2</line></invoice>'
    )
  })

  test('escapes every text and attribute value', () => {
    const written = buildXmlDocument(
      { '@ref': 'R" x=\'1', name: 'A & B</name><ok>1</ok>' },
      { root: 'a', declaration: false }
    )
    expect(value(written)).toBe(
      '<a ref="R&quot; x=\'1"><name>A &amp; B&lt;/name&gt;&lt;ok&gt;1&lt;/ok&gt;</name></a>'
    )
  })

  test('refuses a key that is not an XML name, an inherited name, and a non-object value', () => {
    for (const data of [
      { 'unit price': 1 },
      { constructor: 1 },
      { '@__proto__': 1 },
      { '1st': 1 },
    ]) {
      const result = buildXmlDocument(data, { root: 'a', declaration: false })
      expect(result.ok, JSON.stringify(data)).toBe(false)
    }
    expect(
      buildXmlDocument(JSON.parse('{"__proto__": {"x": 1}}'), { root: 'a', declaration: false }).ok
    ).toBe(false)
    expect(buildXmlDocument([1], { root: 'a', declaration: false }).ok).toBe(false)
    expect(buildXmlDocument({ a: 1 }, { root: 'bad root', declaration: false }).ok).toBe(false)
  })

  test('round-trips through parseXmlDocument', () => {
    const data = {
      '@id': 'X&1',
      name: '<b>',
      item: [
        { '@k': '1', '#text': 'a' },
        { '@k': '2', '#text': 'b' },
      ],
    }
    const xml = value(buildXmlDocument(data, { root: 'r', declaration: true }))
    expect(value(read(xml, ['r.item']))).toEqual({ r: data })
  })
})

const feed = (bins: number) =>
  `<feed>${Array.from({ length: bins }, (_, i) => `<bin id="${String(i)}"/>`).join('')}</feed>`

describe('the node bound', () => {
  test('refuses a document of more than 100000 elements and attributes together, and reads one at the bound', () => {
    expect(read(feed(50_000))).toMatchObject({ ok: false })
    expect((read(feed(50_000)) as { reason: string }).reason).toContain('100000')
    expect(read(feed(49_999)).ok).toBe(true)
  })

  test('counts no tag written inside a comment, a CDATA section or an attribute value', () => {
    const hidden = '<x/>'.repeat(60_000)
    const xml = `<r a="${'&lt;b c=1&gt;'.repeat(10)}"><!-- ${hidden} --><![CDATA[${hidden}]]></r>`
    expect(value(read(xml))).toMatchObject({ r: { '@a': expect.any(String) } })
  })
})

describe('control characters', () => {
  test('refuses one raw or as a reference, naming its code point', () => {
    for (const note of ['gate\u00083', 'gate&#8;3', 'gate&#x1F;3']) {
      const result = read(`<order><note>${note}</note></order>`)
      expect(result.ok, note).toBe(false)
      expect((result as { reason: string }).reason).toMatch(/U\+00(08|1F)/)
    }
  })

  test('keeps tab, line feed and carriage return, and a reference that is literal text in CDATA', () => {
    expect(value(read('<n>a\n\tb</n>'))).toEqual({ n: 'a\n\tb' })
    expect(value(read('<n><![CDATA[&#8;]]></n>'))).toEqual({ n: '&#8;' })
  })

  test('sets comments, instructions and CDATA aside in one scan, keeping the text between them', () => {
    expect(read('<n>&#<!---->8;</n>').ok).toBe(false)
    expect(read('<n a="&#8;">x</n>').ok).toBe(false)
    expect(value(read('<n><!-- &#8; --><?pi &#8; ?>t</n>'))).toEqual({ n: 't' })
    expect(value(read('<n><![CDATA[<!-- a -->]]><![CDATA[<b>]]></n>'))).toEqual({
      n: '<!-- a --><b>',
    })
  })

  test('buildXmlDocument refuses a value holding one, naming the key, and writes nothing', () => {
    const written = buildXmlDocument(
      { customer: 'Atelier\u0008Dumas' },
      { root: 'invoice', declaration: true }
    )
    expect(written).toEqual({
      ok: false,
      reason: "the value of the key 'customer' holds the control character U+0008",
    })
  })
})
