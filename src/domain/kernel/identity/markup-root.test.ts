/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isActiveMarkupType, markupType } from './markup-root'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('markupType', () => {
  test('bytes that do not open with "<" are not markup', () => {
    expect(markupType(text('name: atelier\n'))).toBeUndefined()
    expect(markupType(text(''))).toBeUndefined()
  })

  test('an SVG root is SVG, behind a preamble longer than a kilobyte', () => {
    const licence = `<!-- ${'Licensed under the terms below. '.repeat(80)} -->`
    const svg = `\uFEFF<?xml version="1.0"?>\n${licence}\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg xmlns="http://www.w3.org/2000/svg"/>`
    expect(licence.length).toBeGreaterThan(1024)
    expect(markupType(text(svg))).toBe('image/svg+xml')
    expect(markupType(text('<svg:svg xmlns:svg="x"/>'))).toBe('image/svg+xml')
  })

  test('an html root or an HTML doctype is HTML', () => {
    expect(markupType(text('<html><body>hi</body></html>'))).toBe('text/html')
    expect(markupType(text('<!doctype html>\n<head><title>x</title></head>'))).toBe('text/html')
    expect(markupType(text('<!-- only a comment -->'))).toBe('text/html')
  })

  test('any other root is XML, even one carrying an svg element inside', () => {
    expect(markupType(text('<?xml version="1.0"?><gpx version="1.1"/>'))).toBe('application/xml')
    expect(markupType(text('<kml><Document><svg/></Document></kml>'))).toBe('application/xml')
    const subset = '<!DOCTYPE note [ <!ENTITY a "b"> ]>\n<note>x</note>'
    expect(markupType(text(subset))).toBe('application/xml')
    expect(markupType(text('<?xml version="1.0"?><!-- no root -->'))).toBe('application/xml')
  })
})

describe('isActiveMarkupType', () => {
  test('HTML and SVG run a script; XML does not', () => {
    expect(isActiveMarkupType('text/html')).toBe(true)
    expect(isActiveMarkupType('image/svg+xml')).toBe(true)
    expect(isActiveMarkupType('application/xml')).toBe(false)
  })
})
