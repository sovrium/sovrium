/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import Handlebars from 'handlebars'
import { buildDeflatedZip, buildStoredZip } from '../action-handlers/file/zip'
import { readZipEntries } from '../action-handlers/file/zip-read'
import { DOCX_CONTENT_TYPE, fillDocxTemplate, type DocxFillInput } from './docx-template'

/**
 * The OOXML template engine, end to end on real packages built here.
 *
 * The renderer is a fresh Handlebars instance with ESCAPING ON — the shape the
 * `document/generateDocx` handler injects (xml mode). Handlebars' HTML
 * escaping writes `&amp; &lt; &gt; &quot; &#x27; &#x3D; &#x60;`, all valid XML.
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PROLOG = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
const DOC_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
const TEMPLATE_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml'

const handlebars = Handlebars.create()
handlebars.registerHelper('eq', (a: unknown, b: unknown) => a === b)
const render: DocxFillInput['render'] = (template, data) =>
  handlebars.compile(template, { strict: false })(data)

const p = (text: string, pPr = ''): string =>
  `<w:p>${pPr}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`

interface DocxParts {
  readonly body: string
  readonly header?: string
  readonly footer?: string
  readonly rels?: string
  readonly mainType?: string
  readonly extra?: Readonly<Record<string, string>>
}

const encoder = new TextEncoder()

const docxEntries = (parts: DocxParts) => {
  const files: Record<string, string> = {
    '[Content_Types].xml':
      `${PROLOG}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/word/document.xml" ContentType="${parts.mainType ?? DOC_TYPE}"/></Types>`,
    '_rels/.rels':
      `${PROLOG}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels':
      `${PROLOG}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>${parts.rels ?? ''}</Relationships>`,
    'word/document.xml': `${PROLOG}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${parts.body}<w:sectPr/></w:body></w:document>`,
    'word/styles.xml': `${PROLOG}<w:styles xmlns:w="${W}"><w:style w:styleId="Normal"></w:style></w:styles>`,
    ...(parts.header === undefined
      ? {}
      : { 'word/header1.xml': `${PROLOG}<w:hdr xmlns:w="${W}">${parts.header}</w:hdr>` }),
    ...(parts.footer === undefined
      ? {}
      : { 'word/footer1.xml': `${PROLOG}<w:ftr xmlns:w="${W}">${parts.footer}</w:ftr>` }),
    ...parts.extra,
  }
  return Object.entries(files).map(([name, text]) => ({ name, bytes: encoder.encode(text) }))
}

const buildDocx = (parts: DocxParts): Uint8Array => buildStoredZip(docxEntries(parts))

/** Fill, assert success, and return every part of the output as text. */
const fill = (
  template: Uint8Array,
  data: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, string>> => {
  const result = fillDocxTemplate({ template, templateName: 'contract.docx', data, render })
  if (!result.ok) throw new Error(result.error.message)
  expect(result.contentType).toBe(DOCX_CONTENT_TYPE)
  const entries = readZipEntries(result.bytes)
  expect(entries).toBeDefined()
  return Object.fromEntries((entries ?? []).map((e) => [e.name, new TextDecoder().decode(e.bytes)]))
}

const failure = (template: Uint8Array, data: Readonly<Record<string, unknown>> = {}) => {
  const result = fillDocxTemplate({
    template,
    templateName: 'templates/contract.docx',
    data,
    render,
  })
  if (result.ok) throw new Error('expected the fill to fail')
  return result.error
}

/** The visible text of a part, paragraph by paragraph. */
const paragraphs = (xml: string): ReadonlyArray<string> =>
  [...xml.matchAll(/<w:p(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:p>)/g)].map((m) =>
    [...m[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('')
  )

const rows = (xml: string): ReadonlyArray<string> =>
  [...xml.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((m) => paragraphs(m[0]).join(' | '))

const isWellFormed = (xml: string): boolean => {
  try {
    Bun.XML.parse(xml.replace(/^<\?xml[^?]*\?>\s*/, ''))
    return true
  } catch {
    return false
  }
}

describe('fillDocxTemplate — inline tags', () => {
  test('fills the body, and the output re-opens as a package', () => {
    const out = fill(buildDocx({ body: p('Contract with {{client.name}}') }), {
      client: { name: 'Acme SARL' },
    })
    expect(paragraphs(out['word/document.xml'] ?? '')).toEqual(['Contract with Acme SARL'])
    expect(Object.keys(out)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
    ])
  })

  test('keeps each part’s own XML declaration, which Bun.XML never represents', () => {
    const out = fill(buildDocx({ body: p('{{x}}') }), { x: 'y' })
    expect(out['word/document.xml']?.startsWith(PROLOG)).toBe(true)
  })

  test('copies a part with no text to fill byte for byte, `<a></a>` included', () => {
    const template = buildDocx({ body: p('{{x}}') })
    const original = new TextDecoder().decode(
      readZipEntries(template)?.find((e) => e.name === 'word/styles.xml')?.bytes
    )
    expect(fill(template, { x: 'y' })['word/styles.xml']).toBe(original)
  })

  test('XML-escapes values, so the part stays well-formed', () => {
    const xml = fill(buildDocx({ body: p('Contract for {{name}}') }), {
      name: 'Dupont & Fils <SARL>',
    })['word/document.xml']
    expect(xml).toContain('Contract for Dupont &amp; Fils &lt;SARL&gt;')
    expect(isWellFormed(xml ?? '')).toBe(true)
  })

  test('writes a triple-stash value as text, never as markup', () => {
    const xml = fill(buildDocx({ body: p('{{{payload}}} and {{&amp;payload}}') }), {
      payload: '</w:t></w:r><w:r><w:t>injected',
    })['word/document.xml']
    expect(xml).not.toContain('<w:t>injected')
    expect(paragraphs(xml ?? '')).toEqual([
      '&lt;/w:t&gt;&lt;/w:r&gt;&lt;w:r&gt;&lt;w:t&gt;injected and &lt;/w:t&gt;&lt;/w:r&gt;&lt;w:r&gt;&lt;w:t&gt;injected',
    ])
  })

  test('fills headers and footers as well as the body', () => {
    const out = fill(
      buildDocx({
        body: p('Dear {{client.name}},'),
        header: p('{{company}} — confidential'),
        footer: p('Ref. {{client.reference}}'),
      }),
      { client: { name: 'Acme', reference: 'CTR-17' }, company: 'Atelier Dupont' }
    )
    expect(paragraphs(out['word/header1.xml'] ?? '')).toEqual(['Atelier Dupont — confidential'])
    expect(paragraphs(out['word/footer1.xml'] ?? '')).toEqual(['Ref. CTR-17'])
  })

  test('reads a tag Word autocorrected to curly quotes', () => {
    const body = p('{{#if (eq status “paid”)}}Paid{{else}}Due{{/if}}')
    expect(
      paragraphs(fill(buildDocx({ body }), { status: 'paid' })['word/document.xml'] ?? '')
    ).toEqual(['Paid'])
  })
})

describe('fillDocxTemplate — run normalisation', () => {
  const split =
    '<w:p><w:r><w:t xml:space="preserve">Dear {{cli</w:t></w:r>' +
    '<w:r><w:rPr><w:b/></w:rPr><w:t>ent.na</w:t></w:r>' +
    '<w:r><w:t>me}},</w:t></w:r></w:p>'

  test('fills a tag Word split across three runs', () => {
    const xml = fill(buildDocx({ body: split }), { client: { name: 'Acme SARL' } })[
      'word/document.xml'
    ]
    expect(paragraphs(xml ?? '')).toEqual(['Dear Acme SARL,'])
    expect(xml).not.toContain('{{')
  })

  test('gives the tag the first run’s formatting and drops the run it emptied', () => {
    const xml =
      fill(buildDocx({ body: split }), { client: { name: 'Acme' } })['word/document.xml'] ?? ''
    expect(xml).not.toContain('<w:b/>')
    expect(xml.match(/<w:r>/g)).toHaveLength(2)
  })

  test('merges a split tag interleaved with proofing marks and a split brace', () => {
    const body =
      '<w:p><w:r><w:t>{</w:t></w:r><w:proofErr w:type="spellStart"/>' +
      '<w:r><w:t>{name</w:t></w:r><w:proofErr w:type="spellEnd"/>' +
      '<w:r><w:rPr><w:i/></w:rPr><w:t>}}!</w:t></w:r></w:p>'
    const xml = fill(buildDocx({ body }), { name: 'Zoé' })['word/document.xml'] ?? ''
    expect(paragraphs(xml)).toEqual(['Zoé!'])
    expect(xml).toContain('<w:i/>')
  })

  test('leaves a paragraph with no split tag untouched', () => {
    const body = '<w:p><w:r><w:t>A</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>B</w:t></w:r></w:p>'
    expect(fill(buildDocx({ body }))['word/document.xml']).toContain(body)
  })
})

const table = (rowsXml: string): string => `<w:tbl><w:tblPr/>${rowsXml}</w:tbl>`
const row = (...cells: ReadonlyArray<string>): string =>
  `<w:tr>${cells.map((c) => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`

describe('fillDocxTemplate — row loops', () => {
  const lines = [
    { label: 'Oak table', quantity: 1 },
    { label: 'Oak chair', quantity: 6 },
    { label: 'Delivery', quantity: 1 },
  ]

  test('repeats a row once per item, in order, when the loop wraps its cells', () => {
    const body = table(
      row('Item', 'Quantity') + row('{{#each lines}}{{this.label}}', '{{this.quantity}}{{/each}}')
    )
    expect(rows(fill(buildDocx({ body }), { lines })['word/document.xml'] ?? '')).toEqual([
      'Item | Quantity',
      'Oak table | 1',
      'Oak chair | 6',
      'Delivery | 1',
    ])
  })

  test('repeats a group of rows when the loop opens in one row and closes in another', () => {
    const body = table(
      row('{{#each lines}}{{label}}', 'qty') + row('note', '{{quantity}}{{/each}}')
    )
    expect(
      rows(fill(buildDocx({ body }), { lines: lines.slice(0, 2) })['word/document.xml'] ?? '')
    ).toEqual(['Oak table | qty', 'note | 1', 'Oak chair | qty', 'note | 6'])
  })

  test('keeps a row only when its condition holds', () => {
    const body = table(row('Total', 'x') + row('{{#if discount}}Discount', '{{discount}}{{/if}}'))
    expect(rows(fill(buildDocx({ body }), { discount: '10%' })['word/document.xml'] ?? '')).toEqual(
      ['Total | x', 'Discount | 10%']
    )
    expect(rows(fill(buildDocx({ body }), {})['word/document.xml'] ?? '')).toEqual(['Total | x'])
  })

  test('drops a table every row of which a loop over nothing removed', () => {
    const body = table(row('{{#each lines}}{{label}}', '{{quantity}}{{/each}}')) + p('After')
    const xml = fill(buildDocx({ body }), { lines: [] })['word/document.xml'] ?? ''
    expect(xml).not.toContain('<w:tbl>')
    expect(paragraphs(xml)).toEqual(['After'])
  })

  test('keeps an inline block inside a cell as inline', () => {
    const body = table(row('{{#if a}}yes{{/if}}', 'b'))
    expect(rows(fill(buildDocx({ body }), { a: true })['word/document.xml'] ?? '')).toEqual([
      'yes | b',
    ])
  })
})

describe('fillDocxTemplate — paragraph blocks', () => {
  const bullet =
    '<w:pPr><w:pStyle w:val="ListBullet"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr>'

  test('repeats the paragraphs between tag paragraphs, keeping style and bullets', () => {
    const body =
      p('Items:') + p('{{#each items}}') + p('{{this}}', bullet) + p('{{/each}}') + p('End')
    const xml =
      fill(buildDocx({ body }), { items: ['One', 'Two', 'Three'] })['word/document.xml'] ?? ''
    expect(paragraphs(xml)).toEqual(['Items:', 'One', 'Two', 'Three', 'End'])
    expect(xml.match(/<w:numId w:val="3"\/>/g)).toHaveLength(3)
  })

  test('keeps or removes the paragraphs of a condition and leaves no empty line', () => {
    const body =
      p('Contract for {{name}}') +
      p('{{#if vip}}') +
      p('Priority support') +
      p('{{/if}}') +
      p('Thank you')
    const read = (vip: boolean) =>
      paragraphs(fill(buildDocx({ body }), { name: 'Acme', vip })['word/document.xml'] ?? '')
    expect(read(true)).toEqual(['Contract for Acme', 'Priority support', 'Thank you'])
    expect(read(false)).toEqual(['Contract for Acme', 'Thank you'])
  })

  test('nests conditions with an else, and loops inside conditions', () => {
    const body =
      p('{{#if a}}') +
      p('A') +
      p('{{#if b}}') +
      p('A and B') +
      p('{{/if}}') +
      p('{{#each list}}') +
      p('item {{this}}') +
      p('{{/each}}') +
      p('{{else}}') +
      p('not A') +
      p('{{/if}}')
    const read = (data: Readonly<Record<string, unknown>>) =>
      paragraphs(fill(buildDocx({ body }), data)['word/document.xml'] ?? '')
    expect(read({ a: true, b: true, list: [1, 2] })).toEqual(['A', 'A and B', 'item 1', 'item 2'])
    expect(read({ a: true, b: false, list: [] })).toEqual(['A'])
    expect(read({ a: false })).toEqual(['not A'])
  })

  test('removes a comment-only paragraph', () => {
    const body = p('{{!-- internal note --}}') + p('Visible')
    expect(paragraphs(fill(buildDocx({ body }))['word/document.xml'] ?? '')).toEqual(['Visible'])
  })

  test('treats tag paragraphs that open the first cell and close the last as a row block', () => {
    const body = table(`<w:tr><w:tc>${p('{{#if x}}')}${p('kept')}${p('{{/if}}')}</w:tc></w:tr>`)
    expect(fill(buildDocx({ body }), { x: false })['word/document.xml']).not.toContain('<w:tbl>')
    expect(rows(fill(buildDocx({ body }), { x: true })['word/document.xml'] ?? '')).toEqual([
      ' | kept | ',
    ])
  })

  test('gives a cell a paragraph back when a block emptied it', () => {
    const cell = `<w:tc>${p('{{#if x}}')}${p('kept')}${p('{{/if}}')}</w:tc>`
    const body = table(`<w:tr>${cell}<w:tc>${p('other')}</w:tc></w:tr>`)
    const xml = fill(buildDocx({ body }), { x: false })['word/document.xml'] ?? ''
    expect(xml).toMatch(/<w:tc><w:p\/><\/w:tc>/)
    expect(rows(xml)).toEqual([' | other'])
  })
})

/** A one-link document whose relationship points at `target`. */
const linkTo = (target: string): Readonly<Record<string, string>> =>
  fill(
    buildDocx({
      body: `<w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>site</w:t></w:r></w:hyperlink></w:p>`,
      rels: `<Relationship Id="rIdLink" Type="${R}/hyperlink" Target="${target}" TargetMode="External"/>`,
    })
  )

describe('fillDocxTemplate — safety', () => {
  test('keeps an https hyperlink and the reference to it', () => {
    const out = linkTo('https://example.com/terms')
    expect(out['word/_rels/document.xml.rels']).toContain('Target="https://example.com/terms"')
    expect(out['word/document.xml']).toContain('r:id="rIdLink"')
  })

  test('keeps a mailto hyperlink, whatever the case of its scheme', () => {
    const out = linkTo(' MailTo:contact@example.com')
    expect(out['word/_rels/document.xml.rels']).toContain('rIdLink')
    expect(out['word/document.xml']).toContain('r:id="rIdLink"')
  })

  test.each([
    ['file:', 'file:///etc/passwd'],
    ['javascript:', 'javascript:alert(1)'],
    ['UNC', '\\\\attacker\\share\\x.docx'],
    ['data:', 'data:text/html,hi'],
  ])('strips a %s hyperlink and the reference to it', (_scheme, target) => {
    const out = linkTo(target)
    expect(out['word/_rels/document.xml.rels']).not.toContain('rIdLink')
    expect(out['word/_rels/document.xml.rels']).toContain('rIdStyles')
    expect(out['word/document.xml']).not.toContain('rIdLink')
    expect(paragraphs(out['word/document.xml'] ?? '')).toEqual(['site'])
  })

  test('still strips an external image, even one served over https', () => {
    const out = fill(
      buildDocx({
        body: '<w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" r:link="rIdImg"/></w:drawing></w:r></w:p>',
        rels: `<Relationship Id="rIdImg" Type="${R}/image" Target="https://169.254.169.254/x.png" TargetMode="External"/>`,
      })
    )
    expect(out['word/_rels/document.xml.rels']).not.toContain('External')
    expect(out['word/document.xml']).not.toContain('rIdImg')
    expect(out['word/document.xml']).toContain('<a:blip')
  })

  test('neutralizes INCLUDEPICTURE split over runs, and unwraps a simple INCLUDETEXT', () => {
    const body =
      '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText xml:space="preserve"> INCLUDEPIC</w:instrText></w:r>' +
      '<w:r><w:instrText>TURE "http://10.0.0.1/x.png"</w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>cached</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>' +
      '<w:p><w:fldSimple w:instr=" INCLUDETEXT &quot;\\\\\\\\host\\\\share&quot; "><w:r><w:t>shown</w:t></w:r></w:fldSimple></w:p>' +
      '<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>'
    const xml = fill(buildDocx({ body }))['word/document.xml'] ?? ''
    expect(xml).not.toContain('INCLUDE')
    expect(xml).not.toContain('10.0.0.1')
    expect(xml).toContain('w:instr=" PAGE "')
    expect(paragraphs(xml)).toEqual(['cached', 'shown', '1'])
  })

  test('cleans a part it does not render too', () => {
    const template = buildDocx({
      body: p('x'),
      extra: {
        'word/settings.xml': `<w:settings xmlns:w="${W}"><w:fldSimple w:instr="INCLUDETEXT x"/></w:settings>`,
      },
    })
    expect(fill(template)['word/settings.xml']).not.toContain('INCLUDETEXT')
  })

  test('refuses a part that declares a document type', () => {
    const template = buildDocx({ body: p('x') }).slice()
    const entries = docxEntries({ body: p('x') }).map((e) =>
      e.name === 'word/document.xml'
        ? {
            ...e,
            bytes: encoder.encode(`<!DOCTYPE w [<!ENTITY a "b">]><w:document xmlns:w="${W}"/>`),
          }
        : e
    )
    expect(template.length).toBeGreaterThan(0)
    expect(failure(buildStoredZip(entries))).toMatchObject({
      reason: 'not_a_docx',
      part: 'word/document.xml',
    })
  })

  test('refuses a zip bomb before inflating it', () => {
    const entries = [
      ...docxEntries({ body: p('x') }),
      { name: 'word/media/bomb.bin', bytes: new Uint8Array(16 * 1024 * 1024) },
    ]
    expect(failure(buildDeflatedZip(entries)).reason).toBe('package_too_large')
  })
})

describe('fillDocxTemplate — post-render stages (the `{{image}}` seam)', () => {
  test('runs each stage over each rendered part, after the render', () => {
    const seen: string[] = []
    const result = fillDocxTemplate({
      template: buildDocx({ body: p('{{x}}'), header: p('h') }),
      templateName: 't.docx',
      data: { x: 'rendered' },
      render,
      stages: [
        (partName, root) => {
          seen.push(`${partName}:${JSON.stringify(root).includes('rendered')}`)
          return root
        },
      ],
    })
    expect(result.ok).toBe(true)
    expect(seen).toEqual(['word/document.xml:true', 'word/header1.xml:false'])
  })
})

describe('fillDocxTemplate — refusals and template kinds', () => {
  test('refuses bytes that are not a Word package, naming the template and docx', () => {
    const error = failure(encoder.encode('%PDF-1.4\n%%EOF'))
    expect(error.reason).toBe('not_a_docx')
    expect(error.message).toContain('templates/contract.docx')
    expect(error.message).toMatch(/docx/)
  })

  test('refuses a ZIP that holds no Word document', () => {
    const error = failure(buildStoredZip([{ name: 'a.txt', bytes: encoder.encode('a') }]))
    expect(error.reason).toBe('not_a_docx')
  })

  test('refuses a workbook and a macro-enabled document', () => {
    const sheet = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
    expect(failure(buildDocx({ body: p('x'), mainType: sheet })).reason).toBe('not_a_docx')
    const macro = 'application/vnd.ms-word.document.macroEnabled.main+xml'
    expect(failure(buildDocx({ body: p('x'), mainType: macro })).reason).toBe('macro_enabled')
  })

  test('turns a .dotx template into a .docx document', () => {
    const out = fill(buildDocx({ body: p('{{x}}'), mainType: TEMPLATE_TYPE }), { x: 'filled' })
    expect(out['[Content_Types].xml']).toContain(DOC_TYPE)
    expect(out['[Content_Types].xml']).not.toContain('template.main')
    expect(paragraphs(out['word/document.xml'] ?? '')).toEqual(['filled'])
  })

  test('reports a template Handlebars cannot compile as a render failure', () => {
    const error = failure(buildDocx({ body: p('{{#each items}}') + p('never closed') }))
    expect(error).toMatchObject({ reason: 'render_failed', part: 'word/document.xml' })
    expect(error.message).toContain('templates/contract.docx')
  })

  test('reports a block that crosses a table boundary as an invalid template', () => {
    const body = table(row('{{#if a}}inside', 'cell')) + p('outside{{/if}}')
    expect(failure(buildDocx({ body }), { a: false })).toMatchObject({
      reason: 'invalid_output',
      part: 'word/document.xml',
    })
  })

  test('refuses output a non-escaping renderer would corrupt, rather than writing it', () => {
    const raw = Handlebars.create()
    const result = fillDocxTemplate({
      template: buildDocx({ body: p('{{x}}') }),
      templateName: 't.docx',
      data: { x: 'a < b' },
      render: (template, data) => raw.compile(template, { noEscape: true })(data),
    })
    expect(result).toMatchObject({ ok: false, error: { reason: 'invalid_output' } })
  })
})
