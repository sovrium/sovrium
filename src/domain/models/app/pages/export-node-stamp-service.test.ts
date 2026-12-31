/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveExportStamps, withoutExportStamps } from './export-node-stamp-service'

const open = (id: string) => `<template data-sovrium-stamp="${id}"></template>`
const close = (id: string) => `<template data-sovrium-stamp-end="${id}"></template>`

describe('resolveExportStamps', () => {
  test('stamps the root a node drew, and drops the markers', () => {
    const html = `${open('p:/components/0')}<div data-island="select"><span>a</span></div>${close('p:/components/0')}`
    expect(resolveExportStamps(html)).toBe(
      '<div data-sovrium-id="p:/components/0" data-island="select"><span>a</span></div>'
    )
  })

  test('resolves innermost first, so a parent never takes its child root', () => {
    const html = `${open('a')}${open('b')}<p>x</p>${close('b')}${close('a')}`
    expect(resolveExportStamps(html)).toBe('<p data-sovrium-id="b">x</p>')
  })

  test('keeps a stamp a renderer already wrote, on its root or deeper', () => {
    const root = `${open('a')}<div data-sovrium-id="a">x</div>${close('a')}`
    expect(resolveExportStamps(root)).toBe('<div data-sovrium-id="a">x</div>')
    const deep = `${open('a')}<div><table data-sovrium-id="a"></table></div>${close('a')}`
    expect(resolveExportStamps(deep)).toBe('<div><table data-sovrium-id="a"></table></div>')
  })

  test('skips a leading style block, and never stamps a node that drew no element first', () => {
    const styled = `${open('a')}<style>a>b{}</style><span>x</span>${close('a')}`
    expect(resolveExportStamps(styled)).toBe(
      '<style>a>b{}</style><span data-sovrium-id="a">x</span>'
    )
    const text = `${open('a')}hello <b>x</b>${close('a')}`
    expect(resolveExportStamps(text)).toBe('hello <b>x</b>')
  })

  test('is not fooled by a stamp escaped inside an attribute value', () => {
    const html = `${open('a')}<div data-island-props="{&quot;html&quot;:&quot;data-sovrium-id=\\&quot;a\\&quot;&quot;}">x</div>${close('a')}`
    expect(resolveExportStamps(html)).toStartWith('<div data-sovrium-id="a" data-island-props=')
  })

  test('drops markers escaped inside island props', () => {
    const html =
      '<div data-island-props="{&quot;childrenHtml&quot;:&quot;&lt;template data-sovrium-stamp=\\&quot;a\\&quot;&gt;&lt;/template&gt;&lt;p&gt;x&lt;/p&gt;&quot;}"></div>'
    expect(resolveExportStamps(html)).not.toContain('sovrium-stamp')
  })

  test('steps past whitespace, comments, styles and scripts drawn ahead of the root', () => {
    const html = `${open('a')} <!-- c --><style>p{}</style>\n<script>x()</script><p>x</p>${close('a')}`
    expect(resolveExportStamps(html)).toBe(
      ' <!-- c --><style>p{}</style>\n<script>x()</script><p data-sovrium-id="a">x</p>'
    )
  })

  test('a node that drew only a style or a script is stamped on that block', () => {
    const html = `${open('a')}<style>p{}</style> <script src="x.js"></script> ${close('a')}`
    expect(resolveExportStamps(html)).toBe(
      '<style>p{}</style> <script data-sovrium-id="a" src="x.js"></script> '
    )
  })

  test('a node that drew text first, or an unclosed tag, is left unstamped', () => {
    expect(resolveExportStamps(`${open('a')}text<p>x</p>${close('a')}`)).toBe('text<p>x</p>')
    expect(resolveExportStamps(`${open('a')}<!-- open <p>x${close('a')}`)).toBe('<!-- open <p>x')
    expect(resolveExportStamps(`${open('a')}<p${close('a')}`)).toBe('<p')
  })

  test('a tag name ending in hyphens keeps them in its attributes, as a word boundary reads it', () => {
    expect(resolveExportStamps(`${open('a')}<x-- y>z${close('a')}`)).toBe(
      '<x data-sovrium-id="a"-- y>z'
    )
  })

  test('a long run of lead-in items is read in linear time', () => {
    const lead = ' <!---->'.repeat(50_000)
    const started = performance.now()
    const unmatched = resolveExportStamps(`${open('a')}${lead}<!--${close('a')}`)
    const matched = resolveExportStamps(`${open('b')}${lead}<i>${close('b')}`)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(unmatched).toBe(`${lead}<!--`)
    expect(matched).toBe(`${lead}<i data-sovrium-id="b">`)
    const blocks = '<style></style>'.repeat(20_000)
    expect(resolveExportStamps(`${open('c')}${blocks}x${close('c')}`)).toBe(
      `${'<style></style>'.repeat(19_999)}<style data-sovrium-id="c"></style>x`
    )
  })

  test('leaves markup without markers untouched', () => {
    expect(resolveExportStamps('<p>x</p>')).toBe('<p>x</p>')
  })
})

describe('withoutExportStamps', () => {
  test('removes both markers and stamps from a copy', () => {
    const html = `${open('a')}<p data-sovrium-id="a">x</p>${close('a')}`
    expect(withoutExportStamps(html)).toBe('<p>x</p>')
  })
})
