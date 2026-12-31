/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildStoredZip } from '../action-handlers/file/zip'
import { readZipEntries } from '../action-handlers/file/zip-read'
import { sanitizeOfficePackage } from './office-package-sanitize'
import { relsSourceOf } from './ooxml-relationships'

/**
 * The conversion sanitizer on real packages built here: what reaches the
 * office engine must name nothing to fetch, however the part spells it.
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const V = 'urn:schemas-microsoft-com:vml'
const O = 'urn:schemas-microsoft-com:office:office'

const encoder = new TextEncoder()

const pkg = (files: Readonly<Record<string, string>>): Uint8Array =>
  buildStoredZip(
    Object.entries(files).map(([name, text]) => ({ name, bytes: encoder.encode(text) }))
  )

const docx = (document: string, rels: string, extra: Readonly<Record<string, string>> = {}) =>
  pkg({
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    '_rels/.rels': `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${PKG}">${rels}</Relationships>`,
    'word/document.xml': document,
    ...extra,
  })

/** Sanitize, assert success, and return every part as text. */
const clean = (bytes: Uint8Array): Readonly<Record<string, string>> => {
  const out = sanitizeOfficePackage(bytes)
  if (out === undefined) throw new Error('expected a cleaned package')
  return Object.fromEntries(
    (readZipEntries(out) ?? []).map((e) => [e.name, new TextDecoder().decode(e.bytes)])
  )
}

const imageRel = (mode: string) =>
  `<Relationship Id="rIdImg" Type="${R}/image" Target="http://169.254.169.254/x.png" TargetMode="${mode}"/>`

describe('sanitizeOfficePackage — relationships', () => {
  test('strips an external relationship whose TargetMode is entity-encoded', () => {
    const doc = `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body><w:p r:id="rIdImg"/></w:body></w:document>`
    const out = clean(docx(doc, imageRel('&#69;xternal')))
    expect(out['word/_rels/document.xml.rels']).not.toContain('169.254')
    expect(out['word/document.xml']).not.toContain('rIdImg')
  })

  test('cleans a relationship part whose name differs only by case', () => {
    const doc = `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body><w:p r:id="rIdImg"/></w:body></w:document>`
    const bytes = pkg({
      '[Content_Types].xml': '<Types/>',
      'word/_RELS/document.xml.RELS': `<Relationships xmlns="${PKG}">${imageRel('External')}</Relationships>`,
      'word/document.xml': doc,
    })
    const out = clean(bytes)
    expect(out['word/_RELS/document.xml.RELS']).not.toContain('169.254')
    expect(out['word/document.xml']).not.toContain('rIdImg')
  })

  test('refuses a package whose relationship part does not parse, External or not', () => {
    expect(sanitizeOfficePackage(docx('<w:document/>', '<Relationship Id="x"'))).toBeUndefined()
  })

  test('leaves a relationship part that loses nothing byte for byte', () => {
    const rels = `<Relationship Id="rIdLink" Type="${R}/hyperlink" Target="https://example.com" TargetMode="External"></Relationship>`
    const out = clean(docx(`<w:document xmlns:w="${W}"/>`, rels))
    expect(out['word/_rels/document.xml.rels']).toContain('></Relationship>')
  })
})

describe('sanitizeOfficePackage — field codes by namespace', () => {
  test('unwraps a fetching simple field written with a prefix other than w:', () => {
    const doc =
      `<x:document xmlns:x="${W}"><x:body><x:p>` +
      '<x:fldSimple x:instr=" INCLUDETEXT &quot;http://10.0.0.1/a&quot; "><x:r><x:t>shown</x:t></x:r></x:fldSimple>' +
      '</x:p></x:body></x:document>'
    const out = clean(docx(doc, ''))['word/document.xml'] ?? ''
    expect(out).not.toContain('INCLUDETEXT')
    expect(out).toContain('shown')
  })

  test('blanks a complex fetching field under a default namespace', () => {
    const doc =
      `<document xmlns="${W}" xmlns:k="${W}"><body><p>` +
      '<r><fldChar k:fldCharType="begin"/></r><r><instrText>INCLUDEPICTURE "http://10.0.0.1/x"</instrText></r>' +
      '<r><fldChar k:fldCharType="separate"/></r><r><t>cached</t></r><r><fldChar k:fldCharType="end"/></r>' +
      '</p></body></document>'
    const out = clean(docx(doc, ''))['word/document.xml'] ?? ''
    expect(out).not.toContain('10.0.0.1')
    expect(out).toContain('cached')
  })

  test('judges an instruction split across runs around a nested field', () => {
    const doc =
      `<w:document xmlns:w="${W}"><w:body><w:p>` +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>INCLUDE</w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '<w:r><w:instrText>PICTURE "http://10.0.0.1/x"</w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>cached</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '</w:p></w:body></w:document>'
    const out = clean(docx(doc, ''))['word/document.xml'] ?? ''
    expect(out).not.toContain('10.0.0.1')
    expect(out).not.toContain('INCLUDE')
    expect(out).toContain(' PAGE ')
    expect(out).toContain('cached')
  })

  test('walks a field of 150,000 instruction runs in linear time', () => {
    // A walk copying the instruction list per run would blow the test timeout.
    const runs = '<w:r><w:instrText>x</w:instrText></w:r>'.repeat(150_000)
    const doc =
      `<w:document xmlns:w="${W}"><w:body><w:p>` +
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r>${runs}<w:r><w:fldChar w:fldCharType="end"/></w:r>` +
      '</w:p></w:body></w:document>'
    expect(sanitizeOfficePackage(docx(doc, ''))).toBeDefined()
  })

  test('keeps a field that fetches nothing', () => {
    const doc = `<w:document xmlns:w="${W}"><w:fldSimple w:instr=" PAGE "/></w:document>`
    expect(clean(docx(doc, ''))['word/document.xml']).toContain('w:instr=" PAGE "')
  })
})

describe('sanitizeOfficePackage — linked media', () => {
  test('drops a DrawingML r:link, even one pointing at a kept web hyperlink', () => {
    const doc = `<w:document xmlns:w="${W}" xmlns:rel="${R}"><w:drawing><a:blip xmlns:a="${A}" rel:link="rIdLink" rel:embed="rIdEmb"/></w:drawing></w:document>`
    const rels = `<Relationship Id="rIdLink" Type="${R}/hyperlink" Target="https://169.254.169.254/x.png" TargetMode="External"/>`
    const out = clean(docx(doc, rels))['word/document.xml'] ?? ''
    expect(out).not.toContain('rel:link')
    expect(out).toContain('rel:embed="rIdEmb"')
  })

  test('drops a VML o:href, r:href and absolute src, keeping an embedded r:id', () => {
    const doc =
      `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:v="${V}" xmlns:o="${O}"><w:pict>` +
      '<v:imagedata o:href="http://10.0.0.1/a.png" r:href="rIdLink" src="\\\\host\\share\\b.png" r:id="rIdEmb"/>' +
      '<v:fill src="file:///etc/passwd"/><v:stroke src="media/local.png"/>' +
      '</w:pict></w:document>'
    const out = clean(docx(doc, ''))['word/document.xml'] ?? ''
    expect(out).not.toContain('10.0.0.1')
    expect(out).not.toContain('r:href')
    expect(out).not.toContain('host')
    expect(out).not.toContain('/etc/passwd')
    expect(out).toContain('r:id="rIdEmb"')
    expect(out).toContain('src="media/local.png"')
  })

  test('copies a part with nothing to clean byte for byte', () => {
    const doc = `<w:document xmlns:w="${W}"><w:p></w:p></w:document>`
    expect(clean(docx(doc, ''))['word/document.xml']).toBe(doc)
  })
})

describe('relsSourceOf', () => {
  test.each([
    ['word/_rels/document.xml.rels', 'word/document.xml'],
    ['_rels/.rels', ''],
    ['xl/_RELS/workbook.xml.Rels', 'xl/workbook.xml'],
    ['word/document.xml', undefined],
  ])('%s → %s', (name, source) => {
    expect(relsSourceOf(name)).toBe(source)
  })
})
