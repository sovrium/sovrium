/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildStoredZip } from '../action-handlers/file/zip'
import { readZipDirectory, readZipEntries } from '../action-handlers/file/zip-read'
import { isInPackageReference, sanitizeOpenDocumentPackage } from './opendocument-sanitize'

/**
 * An OpenDocument file leaves for the office engine with every reference that
 * would make LibreOffice fetch something removed, and its web and mail
 * hyperlinks kept.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const entry = (name: string, text: string) => ({ name, bytes: encoder.encode(text) })

const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
const TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
const DRAW = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0'
const XLINK = 'http://www.w3.org/1999/xlink'

const content = (body: string, xlinkPrefix = 'xlink') =>
  '<?xml version="1.0" encoding="UTF-8"?>' +
  `<office:document-content xmlns:office="${OFFICE}" xmlns:text="${TEXT}" xmlns:draw="${DRAW}" xmlns:${xlinkPrefix}="${XLINK}">` +
  `<office:body><office:text>${body}</office:text></office:body></office:document-content>`

const odt = (body: string, xlinkPrefix?: string) =>
  buildStoredZip([
    entry('mimetype', 'application/vnd.oasis.opendocument.text'),
    entry('content.xml', content(body, xlinkPrefix)),
    entry('styles.xml', `<office:document-styles xmlns:office="${OFFICE}"/>`),
    entry('Pictures/logo.png', 'not really a png'),
  ])

const parts = (bytes: Uint8Array | undefined): Readonly<Record<string, string>> =>
  Object.fromEntries(
    (readZipEntries(bytes ?? new Uint8Array()) ?? []).map((e) => [e.name, decoder.decode(e.bytes)])
  )

describe('sanitizeOpenDocumentPackage', () => {
  test('removes a linked picture, a linked section and a DDE source, and keeps the text', () => {
    const cleaned = parts(
      sanitizeOpenDocumentPackage(
        odt(
          '<text:p>Service agreement</text:p>' +
            '<draw:frame><draw:image xlink:href="http://10.0.0.5/beacon.png" xlink:type="simple"/></draw:frame>' +
            '<text:section text:name="Clause"><text:section-source xlink:href="file:///etc/passwd"/><text:p>kept</text:p></text:section>' +
            '<text:p><office:dde-source office:dde-application="soffice"/>after</text:p>'
        )
      )
    )
    const xml = cleaned['content.xml'] ?? ''
    expect(xml).not.toContain('10.0.0.5')
    expect(xml).not.toContain('/etc/passwd')
    expect(xml).not.toContain('section-source')
    expect(xml).not.toContain('dde-source')
    expect(xml).toContain('Service agreement')
    expect(xml).toContain('<draw:image')
    expect(xml).toContain('kept')
  })

  test('keeps web and mail hyperlinks, and in-package references', () => {
    const xml =
      parts(
        sanitizeOpenDocumentPackage(
          odt(
            '<text:p><text:a xlink:href="https://www.atelier-dupont.example/terms">terms</text:a></text:p>' +
              '<text:p><text:a xlink:href="mailto:contact@atelier-dupont.example">mail us</text:a></text:p>' +
              '<draw:frame><draw:image xlink:href="Pictures/logo.png"/></draw:frame>' +
              '<text:p><text:a xlink:href="#Clause">see clause</text:a></text:p>'
          )
        )
      )['content.xml'] ?? ''
    expect(xml).toContain('https://www.atelier-dupont.example/terms')
    expect(xml).toContain('mailto:contact@atelier-dupont.example')
    expect(xml).toContain('Pictures/logo.png')
    expect(xml).toContain('#Clause')
  })

  test('a web URL on anything but a hyperlink is removed: a picture is fetched, a link is not', () => {
    const xml =
      parts(
        sanitizeOpenDocumentPackage(
          odt('<draw:frame><draw:image xlink:href="https://cdn.example/logo.png"/></draw:frame>')
        )
      )['content.xml'] ?? ''
    expect(xml).not.toContain('cdn.example')
  })

  test('a hyperlink to a file or a script is removed, its text kept', () => {
    const xml =
      parts(
        sanitizeOpenDocumentPackage(
          odt('<text:p><text:a xlink:href="file:///srv/secret.odt">open</text:a></text:p>')
        )
      )['content.xml'] ?? ''
    expect(xml).not.toContain('secret.odt')
    expect(xml).toContain('open')
  })

  test('matches the xlink namespace by its URI, whatever the prefix', () => {
    const xml =
      parts(
        sanitizeOpenDocumentPackage(
          odt('<draw:frame><draw:image q:href="http://10.0.0.5/x.png"/></draw:frame>', 'q')
        )
      )['content.xml'] ?? ''
    expect(xml).not.toContain('10.0.0.5')
  })

  test('drops xml:base, which would re-anchor a relative reference outside the package', () => {
    const xml =
      parts(
        sanitizeOpenDocumentPackage(
          odt(
            '<draw:frame xml:base="http://10.0.0.5/"><draw:image xlink:href="Pictures/logo.png"/></draw:frame>'
          )
        )
      )['content.xml'] ?? ''
    expect(xml).not.toContain('10.0.0.5')
    expect(xml).toContain('Pictures/logo.png')
  })

  test('keeps the entry order, so mimetype stays first and stored', () => {
    const cleaned = sanitizeOpenDocumentPackage(
      odt('<draw:image xlink:href="http://10.0.0.5/x.png"/>')
    )
    const directory = readZipDirectory(cleaned ?? new Uint8Array()) ?? []
    expect(directory.map((e) => e.name)).toEqual([
      'mimetype',
      'content.xml',
      'styles.xml',
      'Pictures/logo.png',
    ])
    expect(directory[0]?.method).toBe(0)
  })

  test('refuses a part with a document type, and a file that is no package', () => {
    const withDoctype = buildStoredZip([
      entry('mimetype', 'application/vnd.oasis.opendocument.text'),
      entry('content.xml', '<!DOCTYPE x [<!ENTITY e SYSTEM "http://10.0.0.5/">]><x>&e;</x>'),
    ])
    expect(sanitizeOpenDocumentPackage(withDoctype)).toBeUndefined()
    expect(sanitizeOpenDocumentPackage(encoder.encode('{\\rtf1 hello}'))).toBeUndefined()
  })
})

describe('isInPackageReference', () => {
  test.each([
    ['Pictures/logo.png', true],
    ['./Object 1', true],
    ['#bookmark', true],
    ['../outside.odt', false],
    ['Pictures/../../outside.odt', false],
    ['%2e%2e/outside.odt', false],
    ['/etc/passwd', false],
    ['\\\\host\\share\\a.odt', false],
    ['//host/a.png', false],
    ['http://10.0.0.5/a.png', false],
    ['vnd.sun.star.script:Standard.Module1.Main', false],
  ])('%s → %p', (href, expected) => {
    expect(isInPackageReference(href)).toBe(expected)
  })
})
