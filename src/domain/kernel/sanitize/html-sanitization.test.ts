/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  htmlToTextLines,
  sanitizeFormRichText,
  sanitizeRecordRichText,
  sanitizeRichTextHTML,
  sanitizeRichTextHTMLReportingLinks,
  sanitizeSvgDrawing,
} from './html-sanitization'

describe('sanitizeRichTextHTML', () => {
  test('preserves safe HTML tags', () => {
    const html = '<p>Hello <strong>world</strong></p>'
    expect(sanitizeRichTextHTML(html)).toBe(html)
  })

  test('strips <script> blocks', () => {
    const result = sanitizeRichTextHTML('<p>Safe</p><script>alert(1)</script>')
    expect(result).toBe('<p>Safe</p>')
    expect(result).not.toMatch(/<script/i)
  })

  test('strips multi-line <script> blocks', () => {
    const result = sanitizeRichTextHTML(
      '<p>Safe</p><script>\n  window.x = true\n  alert("pwn")\n</script><p>End</p>'
    )
    expect(result).toBe('<p>Safe</p><p>End</p>')
  })

  test('strips inline event-handler attributes', () => {
    const result = sanitizeRichTextHTML('<p onclick="alert(1)">Click</p>')
    expect(result).toBe('<p>Click</p>')
    expect(result).not.toMatch(/\son\w+\s*=/i)
  })

  test('strips multiple event-handler attributes', () => {
    const result = sanitizeRichTextHTML('<a href="#" onclick="x()" onmouseover="y()">Link</a>')
    expect(result).toBe('<a href="#">Link</a>')
  })

  test('strips javascript: URLs', () => {
    const result = sanitizeRichTextHTML('<a href="javascript:alert(1)">Bad</a>')
    expect(result).not.toMatch(/javascript:/i)
  })

  test('preserves nested formatting', () => {
    const html = '<h2>Heading</h2><p><em>italic</em> and <strong>bold</strong></p>'
    expect(sanitizeRichTextHTML(html)).toBe(html)
  })

  test('preserves images with safe src', () => {
    const html = '<img src="/api/buckets/blog/files/abc-photo.png" alt="photo">'
    expect(sanitizeRichTextHTML(html)).toBe(html)
  })

  test('handles empty string', () => {
    expect(sanitizeRichTextHTML('')).toBe('')
  })

  test('handles plain text without HTML', () => {
    expect(sanitizeRichTextHTML('Just some text')).toBe('Just some text')
  })

  // ── Bypass-resistance regression tests ─────────────────────────────────

  test('defeats the nested-tag bypass (single-pass would leak <script>)', () => {
    // `<scr<script>ipt>...</scr</script>ipt>` — a single regex pass strips
    // the inner block and leaves `<scr` + `ipt>` = `<script>`. Iterative
    // stripping must close this hole.
    const input = '<scr<script>ipt>alert(1)</scr</script>ipt>'
    const result = sanitizeRichTextHTML(input)
    expect(result).not.toMatch(/<script\b/i)
  })

  test('strips orphan <script> opening tags', () => {
    expect(sanitizeRichTextHTML('hello <script>')).not.toMatch(/<script\b/i)
  })

  test('strips orphan </script> closing tags', () => {
    expect(sanitizeRichTextHTML('hello </script>')).not.toMatch(/<\/script/i)
  })

  test('strips <iframe> blocks (srcdoc XSS sink)', () => {
    const input = '<p>safe</p><iframe srcdoc="<script>alert(1)</script>"></iframe>'
    const result = sanitizeRichTextHTML(input)
    expect(result).not.toMatch(/<iframe\b/i)
    expect(result).toContain('<p>safe</p>')
  })

  test('strips <object> blocks', () => {
    const input = '<object data="data:text/html,<script>alert(1)</script>"></object>'
    expect(sanitizeRichTextHTML(input)).not.toMatch(/<object\b/i)
  })

  test('strips <embed> tags', () => {
    expect(sanitizeRichTextHTML('<embed src="evil.swf">')).not.toMatch(/<embed\b/i)
  })

  test('strips javascript: with newline obfuscation', () => {
    const result = sanitizeRichTextHTML('<a href="java\nscript:alert(1)">x</a>')
    expect(result).not.toMatch(/javascript\s*:/i)
  })

  test('strips javascript: with HTML-entity obfuscation (&Tab;)', () => {
    const result = sanitizeRichTextHTML('<a href="java&Tab;script:alert(1)">x</a>')
    expect(result).not.toMatch(/javascript\s*:/i)
    expect(result).not.toMatch(/&Tab;script:/i)
  })

  test('strips javascript: with numeric character reference (&#115;)', () => {
    const result = sanitizeRichTextHTML('<a href="java&#115;cript:alert(1)">x</a>')
    expect(result).not.toMatch(/javascript:/i)
  })

  test('strips on* attribute with whitespace before =', () => {
    const result = sanitizeRichTextHTML('<p onclick\n =\n"alert(1)">x</p>')
    expect(result).not.toMatch(/\son\w+\s*=/i)
  })

  test('strips on* attribute with tab before name', () => {
    const result = sanitizeRichTextHTML('<p\tonclick="x()">y</p>')
    expect(result).not.toMatch(/\son\w+\s*=/i)
  })

  test('keeps a table caption and the header and span attributes of its cells', () => {
    const result = sanitizeRichTextHTML(
      '<table><caption>Invoices</caption><tr><th scope="col" abbr="Client" colspan="2">Client name</th></tr>' +
        '<tr><th scope="row" id="r1" rowspan="2">Lumen</th><td headers="r1" colspan="1">1</td></tr></table>'
    )
    expect(result).toContain('<caption>Invoices</caption>')
    expect(result).toContain('<th scope="col" abbr="Client" colspan="2">Client name</th>')
    expect(result).toContain('<th scope="row" id="r1" rowspan="2">Lumen</th>')
    expect(result).toContain('<td headers="r1" colspan="1">1</td>')
  })

  test('still strips handlers, styles and scripts from table cells and captions', () => {
    const result = sanitizeRichTextHTML(
      '<table><caption onclick="x()" style="color:red">C<script>alert(1)</script></caption>' +
        '<tr><td onmouseover="x()" style="width:1px" headers="h">v</td></tr></table>'
    )
    expect(result).not.toMatch(/\son\w+\s*=/i)
    expect(result).not.toContain('style=')
    expect(result).not.toContain('script')
    expect(result).toContain('<caption>C</caption>')
    expect(result).toContain('<td headers="h">v</td>')
  })

  test('drops scope and abbr on a data cell, where they mean nothing', () => {
    const result = sanitizeRichTextHTML('<table><tr><td scope="row" abbr="a">v</td></tr></table>')
    expect(result).toContain('<td>v</td>')
  })

  test('keeps a span that is a whole number from 1 to 100', () => {
    const result = sanitizeRichTextHTML(
      '<table><tr><td colspan="2">a</td><th rowspan="100">b</th></tr></table>'
    )
    expect(result).toContain('<td colspan="2">a</td>')
    expect(result).toContain('<th rowspan="100">b</th>')
  })

  test('drops a span outside 1 to 100, leaving the default span', () => {
    for (const span of ['0', '101', '1e3', '-1', '2.5', ' 2', 'x']) {
      const result = sanitizeRichTextHTML(
        `<table><tr><td colspan="${span}">a</td><th rowspan="${span}" scope="col">b</th></tr></table>`
      )
      expect(result).toContain('<td>a</td>')
      expect(result).toContain('<th scope="col">b</th>')
    }
  })

  test('the record and form profiles keep a caption and no cell attribute', () => {
    const table =
      '<table><caption>Invoices</caption><tr><th scope="col" colspan="2" headers="h" abbr="C">Client</th>' +
      '<td colspan="2" rowspan="2" headers="h">1</td></tr></table>'
    for (const result of [sanitizeRecordRichText(table), sanitizeFormRichText(table)]) {
      expect(result).toContain('<caption>Invoices</caption>')
      expect(result).toContain('<th>Client</th>')
      expect(result).toContain('<td>1</td>')
    }
  })
})

describe('htmlToTextLines', () => {
  test('defeats the nested-tag bypass (single-pass would leak <script>)', () => {
    // A regex `<[^>]*>` strip would leave `<scr` + `ipt>` = `<script>`. The
    // parser-based stripper must remove all markup and never resurrect a tag.
    const result = htmlToTextLines('<scr<script>ipt>alert(1)</script>')
    expect(result.join('\n')).not.toMatch(/<script\b/i)
  })

  test('does not double-unescape entities (&amp;lt; stays &lt;)', () => {
    // `&amp;lt;` decodes to the literal text `&lt;`, NOT to `<`. Decoding
    // `&amp;` last is what prevents the double-unescape.
    const result = htmlToTextLines('<p>&amp;lt;</p>')
    expect(result).toEqual(['&lt;'])
  })

  test('decodes a single ampersand entity to a literal &', () => {
    expect(htmlToTextLines('<p>Tom &amp; Jerry</p>')).toEqual(['Tom & Jerry'])
  })

  test('converts block-closing tags (and <br>) to separate lines', () => {
    // The targeted regex breaks on <br> and the closing block tags
    // (</p>, </h1-6>, </div>, </li>); opening tags are stripped without a
    // break, so `<p>c</p>d</p>` yields one `c` line then `d`.
    expect(htmlToTextLines('a<br>b<br>c')).toEqual(['a', 'b', 'c'])
    // A self-closing break, as the sanitizer writes it, breaks the line too.
    expect(htmlToTextLines('<p>a<br />b<br/>c</p>')).toEqual(['a', 'b', 'c'])
    expect(htmlToTextLines('<p>one</p><p>two</p>')).toEqual(['one', 'two'])
    expect(htmlToTextLines('<li>x</li><li>y</li>')).toEqual(['x', 'y'])
  })

  test('collapses intra-line whitespace and drops empty lines', () => {
    expect(htmlToTextLines('<p>  hello    world  </p><p></p>')).toEqual(['hello world'])
  })

  test('returns an empty array for markup with no text content', () => {
    expect(htmlToTextLines('<div></div>')).toEqual([])
  })
})

describe('sanitizeRichTextHTML email profile', () => {
  const LAYOUT =
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#0f172a">' +
    '<tr><td style="color:#ffffff;padding:24px;font-family:Arial,sans-serif">Hi</td></tr></table>'

  test('bounds a cell span to 1 to 100, as every other profile does', () => {
    const html = sanitizeRichTextHTML(
      '<table><tr><td colspan="2">a</td><td colspan="101">b</td><th rowspan="0">c</th></tr></table>',
      { profile: 'email' }
    )
    expect(html).toContain('<td colspan="2">a</td>')
    expect(html).toContain('<td>b</td>')
    expect(html).toContain('<th>c</th>')
  })

  test('keeps inline style and the table layout attributes', () => {
    const html = sanitizeRichTextHTML(LAYOUT, { profile: 'email' })
    expect(html).toContain('style="background-color:#0f172a"')
    expect(html).toContain('padding:24px')
    expect(html).toContain('cellpadding="0"')
    expect(html).toContain('role="presentation"')
  })

  test('the rich-text profile, the default, keeps neither', () => {
    const html = sanitizeRichTextHTML(LAYOUT)
    expect(html).not.toContain('style=')
    expect(html).not.toContain('cellpadding')
  })

  test('drops style values that load, compute or reposition', () => {
    const html = sanitizeRichTextHTML(
      '<div style="background:url(https://x/p.gif);position:fixed;width:expression(1);color:var(--x);margin:-20px;color:red">t</div>',
      { profile: 'email' }
    )
    expect(html).not.toMatch(/url\(|position|expression|var\(|-20px/)
    expect(html).toContain('color:red')
  })

  test('never keeps a <style> element, and allows images over https or cid only', () => {
    const html = sanitizeRichTextHTML(
      '<style>p{color:red}</style><img src="http://x/a.png"><img src="https://x/b.png"><img src="cid:logo">',
      { profile: 'email' }
    )
    expect(html).not.toContain('<style')
    expect(html).not.toContain('http://x/a.png')
    expect(html).toContain('https://x/b.png')
    expect(html).toContain('cid:logo')
  })

  test('keeps quotes in text escaped', () => {
    expect(
      sanitizeRichTextHTML('<p>&lt;a href=&quot;https://x&quot;&gt;</p>', { profile: 'email' })
    ).toBe('<p>&lt;a href=&quot;https://x&quot;&gt;</p>')
  })

  test('forces rel on links', () => {
    expect(sanitizeRichTextHTML('<a href="https://x.y">l</a>', { profile: 'email' })).toContain(
      'rel="noopener noreferrer"'
    )
  })
})

describe('sanitizeRichTextHTMLReportingLinks', () => {
  const LINKS =
    '<p><a href="sovrium://new?bundle=https://x.example/k.tar.gz">Open in   Sovrium</a></p>' +
    '<p><a href="https://x.example/k.tar.gz">Download</a> <a href="mailto:a@x.example">Write</a></p>' +
    '<p><a href=" JavaScript:alert(1)"><b>Run</b> it</a><a href="//x.example">Relative</a><a>Bare</a></p>'

  test('returns the same HTML as sanitizeRichTextHTML, in both profiles', () => {
    for (const profile of ['rich-text', 'email'] as const) {
      expect(sanitizeRichTextHTMLReportingLinks(LINKS, { profile }).html).toBe(
        sanitizeRichTextHTML(LINKS, { profile })
      )
    }
    expect(sanitizeRichTextHTMLReportingLinks(LINKS).html).toBe(sanitizeRichTextHTML(LINKS))
  })

  test('names each link dropped for its scheme, in document order, by scheme and text', () => {
    expect(sanitizeRichTextHTMLReportingLinks(LINKS, { profile: 'email' }).droppedLinks).toEqual([
      { scheme: 'sovrium', text: 'Open in Sovrium' },
      { scheme: 'javascript', text: 'Run it' },
    ])
  })

  test('reports nothing when every link is kept', () => {
    expect(
      sanitizeRichTextHTMLReportingLinks('<a href="https://x.example">Go</a>').droppedLinks
    ).toEqual([])
  })
})

describe('linkSchemes: the link schemes a caller adds', () => {
  const MIXED =
    '<p><a href="sovrium://open?app=crm">Open</a>' +
    '<a href="zoommtg://zoom.us/join?confno=1">Join</a>' +
    '<a href="https://x.example">Web</a><a href="mailto:a@x.example">Mail</a></p>'

  test('keeps a named scheme beside http, https and mailto, in both profiles', () => {
    for (const profile of ['rich-text', 'email'] as const) {
      const html = sanitizeRichTextHTML(MIXED, { profile, linkSchemes: ['sovrium'] })
      expect(html).toContain('href="sovrium://open?app=crm"')
      expect(html).toContain('href="https://x.example"')
      expect(html).toContain('href="mailto:a@x.example"')
      expect(html).not.toContain('zoommtg:')
      expect(html).toContain('Join')
    }
  })

  test('reports the unnamed scheme alone, never the named one', () => {
    expect(
      sanitizeRichTextHTMLReportingLinks(MIXED, { profile: 'email', linkSchemes: ['sovrium'] })
        .droppedLinks
    ).toEqual([{ scheme: 'zoommtg', text: 'Join' }])
  })

  test('reads a scheme name case-insensitively', () => {
    expect(sanitizeRichTextHTML(MIXED, { linkSchemes: ['Sovrium'] })).toContain(
      'href="sovrium://open?app=crm"'
    )
  })

  test('never opens javascript, data or vbscript, whatever the caller names', () => {
    const scripting =
      '<a href="javascript:alert(1)">A</a><a href=" JavaScript:alert(1)">B</a>' +
      '<a href="data:text/html,<script>alert(1)</script>">C</a><a href="vbscript:msgbox(1)">D</a>'
    for (const profile of ['rich-text', 'email'] as const) {
      const result = sanitizeRichTextHTMLReportingLinks(scripting, {
        profile,
        linkSchemes: ['javascript', 'DATA', ' vbscript ', 'sovrium'],
      })
      expect(result.html).not.toMatch(/href=/)
      expect(result.droppedLinks.map((link) => link.scheme)).toEqual([
        'javascript',
        'javascript',
        'data',
        'vbscript',
      ])
    }
  })

  test('ignores a name that is not a URI scheme', () => {
    expect(
      sanitizeRichTextHTML(MIXED, { linkSchemes: ['zoom mtg', 'zoommtg:', ''] })
    ).not.toContain('zoommtg:')
  })

  test('widens links only: an image keeps its own schemes', () => {
    const image = '<img src="sovrium://logo.png" alt="Logo">'
    for (const profile of ['rich-text', 'email'] as const) {
      expect(sanitizeRichTextHTML(image, { profile, linkSchemes: ['sovrium'] })).not.toContain(
        'sovrium:'
      )
    }
  })

  test('an empty list changes nothing', () => {
    expect(sanitizeRichTextHTML(MIXED, { linkSchemes: [] })).toBe(sanitizeRichTextHTML(MIXED))
  })
})

const draw = (inner: string, root = 'viewBox="0 0 10 10"') =>
  sanitizeSvgDrawing(`<svg ${root}>${inner}</svg>`, 'p-')

/** The markup of a drawing that must exist. */
const markup = (inner: string): string => draw(inner)?.markup ?? 'NOT A DRAWING'

describe('sanitizeSvgDrawing', () => {
  describe('what is not a drawing', () => {
    test.each([
      ['a web page holding an svg', '<!doctype html><html><body><svg></svg></body></html>'],
      ['an element before the root', '<p>hello</p><svg></svg>'],
      ['text alone', 'just some words'],
      ['nothing', ''],
      ['an upper-case root', '<SVG></SVG>'],
      ['a namespaced root', '<svg:svg></svg:svg>'],
      ['two roots', '<svg></svg><svg></svg>'],
    ])('%s is refused', (_label, source) => {
      expect(sanitizeSvgDrawing(source, 'p-')).toBeUndefined()
    })

    test('text around the root is not the drawing, and the root still is', () => {
      expect(sanitizeSvgDrawing('  <svg></svg>\n', 'p-')).toEqual({ attributes: {}, markup: '' })
    })

    test('anything after the root is left out', () => {
      expect(sanitizeSvgDrawing('<svg></svg><script>x</script><p>words</p>', 'p-')).toEqual({
        attributes: {},
        markup: '',
      })
    })

    test('a nested svg is part of the one drawing', () => {
      expect(sanitizeSvgDrawing('<svg><svg x="1"></svg></svg>', 'p-')?.markup).toBe(
        '<svg x="1"></svg>'
      )
    })
  })

  describe('removed with what they hold', () => {
    test.each([
      ['script', '<script>drawingRan()</script>'],
      ['style', '<style>path { fill: red }</style>'],
      ['foreignObject', '<foreignObject><div>Injected panel</div><path d="M9"/></foreignObject>'],
      ['title', '<title>Export 12</title>'],
      ['use', '<use href="#a"/>'],
      ['animate', '<animate attributeName="href" to="javascript:x"/>'],
      ['animateTransform', '<animateTransform attributeName="transform"/>'],
      ['animateMotion', '<animateMotion path="M0 0"/>'],
      ['set', '<set attributeName="onclick" to="x"/>'],
      ['image', '<image href="https://evil.example/a.png"/>'],
      ['feImage', '<feImage href="https://evil.example/a.png"/>'],
      ['iframe', '<iframe src="https://evil.example"></iframe>'],
      ['object', '<object data="https://evil.example"></object>'],
      ['embed', '<embed src="https://evil.example"/>'],
      ['link', '<link href="https://evil.example"/>'],
      ['base', '<base href="https://evil.example"/>'],
      ['meta', '<meta content="x"/>'],
      [
        'an unknown element',
        '<sodipodi:namedview><dc:title>Inkscape title</dc:title></sodipodi:namedview>',
      ],
      ['a comment', '<!-- Exported from a tool -->'],
      ['metadata', '<metadata><rdf:RDF>Some words</rdf:RDF></metadata>'],
    ])('%s', (_label, carrier) => {
      expect(markup(`${carrier}<path d="M1"></path>`)).toBe('<path d="M1"></path>')
    })

    test('the XML declaration and a doctype with its entities', () => {
      const drawing = sanitizeSvgDrawing(
        '<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY a "boom"> ]><svg><text>&a;</text></svg>',
        'p-'
      )
      expect(drawing?.markup).not.toContain('boom')
      expect(drawing?.markup).not.toContain('ENTITY')
    })

    test('an unclosed carrier takes the rest of the file with it, and leaves no trace', () => {
      const drawing = sanitizeSvgDrawing('<svg><path d="M1"></path><script>x', 'p-')
      expect(drawing?.markup ?? '').not.toContain('script')
      expect(drawing?.markup ?? '').not.toContain('removed')
    })
  })

  describe('spellings that must not get through', () => {
    test.each([
      ['an upper-case element', '<SCRIPT>x</SCRIPT>'],
      ['a mixed-case element', '<ScRiPt>x</ScRiPt>'],
      ['a namespaced element', '<svg:script>x</svg:script>'],
      ['a mixed-case foreignObject', '<FOREIGNOBJECT>Injected panel</FOREIGNOBJECT>'],
      ['a lower-case foreignobject', '<foreignobject>Injected panel</foreignobject>'],
      ['an image in another namespace', '<xhtml:img src="x"/>'],
      ['CDATA in a carrier', '<script><![CDATA[x]]></script>'],
    ])('%s', (_label, carrier) => {
      expect(markup(carrier)).toBe('')
    })

    test.each([
      ['an upper-case handler', 'ONLOAD="x"'],
      ['a mixed-case handler', 'OnClick="x"'],
      ['a plain handler', 'onmouseover="x"'],
      ['a namespaced handler', 'ev:onload="x"'],
      ['href', 'href="#a"'],
      ['a javascript href', 'href="javascript:x"'],
      ['xlink:href', 'xlink:href="#a"'],
      ['an upper-case xlink:href', 'XLINK:HREF="#a"'],
      ['a namespace declaration', 'xmlns:xlink="http://www.w3.org/1999/xlink"'],
      ['a class', 'class="fixed inset-0"'],
      ['src', 'src="https://evil.example"'],
    ])('%s', (_label, attribute) => {
      expect(markup(`<path ${attribute}></path>`)).toBe('<path></path>')
    })

    test.each([
      ['another origin', 'url(https://evil.example/a.svg#x)'],
      ['a protocol-relative address', 'url(//evil.example/a.svg#x)'],
      ['a path', "url('/secret.svg#f')"],
      ['upper case', 'URL(https://evil.example/a.svg#x)'],
      ['an encoded name', 'u&#114;l(https://evil.example/a.svg#x)'],
      ['a CSS escape', 'u\\72l(https://evil.example/a.svg#x)'],
      ['a backslash in the fragment', 'url(#a\\29)'],
      ['a comment in the call', 'url/**/(https://evil.example)'],
      ['a fallback holding an address', 'var(--x, url(https://evil.example))'],
      ['a data address', 'url(data:image/svg+xml,x)'],
      ['a function that loads', 'image-set("https://evil.example/a.png" 1x)'],
      ['a space before the paren', 'url (https://evil.example)'],
    ])('a paint value naming %s is removed', (_label, value) => {
      expect(markup(`<path fill="${value}" d="M1"></path>`)).toBe('<path d="M1"></path>')
      expect(markup(`<path filter="${value}" mask="${value}" d="M1"></path>`)).toBe(
        '<path d="M1"></path>'
      )
    })
  })

  describe('kept', () => {
    test('names keep their case', () => {
      const drawing = sanitizeSvgDrawing(
        '<svg viewBox="0 0 1 1"><linearGradient gradientUnits="userSpaceOnUse"></linearGradient><clipPath></clipPath></svg>',
        'p-'
      )
      expect(drawing?.attributes).toEqual({ viewBox: '0 0 1 1' })
      expect(drawing?.markup).toBe(
        '<linearGradient gradientUnits="userSpaceOnUse"></linearGradient><clipPath></clipPath>'
      )
    })

    test('a link goes and its drawing stays', () => {
      expect(markup('<a href="javascript:x"><text>Open the annex</text></a>')).toBe(
        '<text>Open the annex</text>'
      )
    })

    test.each(['currentColor', 'var(--color-primary)', '#fff', 'rgb(1, 2, 3)', 'none'])(
      'the paint %s',
      (value) => {
        expect(markup(`<path fill="${value}"></path>`)).toBe(`<path fill="${value}"></path>`)
      }
    )

    test('a transform', () => {
      expect(markup('<g transform="translate(1 2) rotate(3)"></g>')).toBe(
        '<g transform="translate(1 2) rotate(3)"></g>'
      )
    })

    test('text is escaped', () => {
      expect(markup('<text>&lt;script&gt;</text>')).toBe('<text>&lt;script&gt;</text>')
    })

    test('text outside a text element is dropped', () => {
      expect(markup('stray<g>words</g>')).toBe('<g></g>')
    })

    test('the root keeps its paint for the renderer', () => {
      expect(
        draw('', 'viewBox="0 0 1 1" fill="none" onload="x" style="stroke: red"')?.attributes
      ).toEqual({
        viewBox: '0 0 1 1',
        fill: 'none',
        style: 'stroke: red',
      })
    })
  })

  describe('ids', () => {
    test('an id and each url(#id) take the prefix, on both sides', () => {
      expect(
        markup('<linearGradient id="sky"></linearGradient><rect fill="url(#sky)"></rect>')
      ).toBe('<linearGradient id="p-sky"></linearGradient><rect fill="url(#p-sky)"></rect>')
    })

    test('a quoted fragment is read as one', () => {
      expect(markup(`<rect clip-path="url('#a')" mask='url("#b")'></rect>`)).toBe(
        '<rect clip-path="url(#p-a)" mask="url(#p-b)"></rect>'
      )
    })

    test('inside a style attribute too', () => {
      expect(markup('<rect style="fill: url(#a)"></rect>')).toBe(
        '<rect style="fill: url(#p-a)"></rect>'
      )
    })
  })

  describe('a style attribute', () => {
    test('keeps its paint and loses everything else, one declaration at a time', () => {
      expect(
        markup(
          '<path style="stroke: var(--color-destructive); stroke-width: 4; position: fixed; background: url(https://evil.example); fill: url(//evil.example/a.svg#x); --x: red; mask: image-set(&quot;https://evil.example&quot; 1x)"></path>'
        )
      ).toBe('<path style="stroke: var(--color-destructive); stroke-width: 4"></path>')
    })

    test('with nothing left, it goes', () => {
      expect(markup('<path style="position: fixed"></path>')).toBe('<path></path>')
    })

    test('a declaration with a backslash or a quote goes', () => {
      expect(markup('<path style="fill: u\\72l(x); stroke: &quot;a"></path>')).toBe('<path></path>')
    })

    test('a property name is matched whatever its case', () => {
      expect(markup('<path style="FILL: red; POSITION: fixed"></path>')).toBe(
        '<path style="fill: red"></path>'
      )
    })

    test('a font family keeps its quotes', () => {
      expect(markup(`<text style="font-family: 'Geist'"></text>`)).toBe(
        `<text style="font-family: 'Geist'"></text>`
      )
    })
  })
})

describe('sanitizeRichTextHTML lists', () => {
  test('keeps ul, ol, li and u, and a numbered list start that is a number', () => {
    const html = '<ul><li><u>a</u></li></ul><ol start="3"><li>b</li></ol>'
    expect(sanitizeRichTextHTML(html)).toBe(html)
  })

  test('drops a start that is not a number, and a style on a list', () => {
    expect(sanitizeRichTextHTML('<ol start="3 onclick" style="color:red"><li>b</li></ol>')).toBe(
      '<ol><li>b</li></ol>'
    )
  })

  test('the email profile keeps no start', () => {
    expect(sanitizeRichTextHTML('<ol start="3"><li>b</li></ol>', { profile: 'email' })).toBe(
      '<ol><li>b</li></ol>'
    )
  })
})

describe('the form profile', () => {
  test('keeps no image, on another host or on the app', () => {
    expect(
      sanitizeFormRichText('<p>Rye</p><img src="https://tracker.example/p.png" alt="p">')
    ).toBe('<p>Rye</p>')
    expect(sanitizeFormRichText('<p><img src="/logo.png" alt="logo">Rye</p>')).toBe('<p>Rye</p>')
  })

  test('keeps no image given by srcset, inside a link, or in a picture', () => {
    expect(sanitizeFormRichText('<img srcset="https://tracker.example/p.png 1x">')).toBe('')
    expect(
      sanitizeFormRichText(
        '<a href="https://bakery.example"><img src="https://tracker.example/p.png">Bakery</a>'
      )
    ).toBe('<a href="https://bakery.example" rel="noopener noreferrer nofollow">Bakery</a>')
    expect(
      sanitizeFormRichText(
        '<picture><source srcset="https://tracker.example/p.webp"><img src="https://tracker.example/p.png"></picture><p>Rye</p>'
      )
    ).toBe('<p>Rye</p>')
  })

  test('keeps the text and the marks the record profile keeps', () => {
    const letter = '<p>I <strong>love</strong> <em>rye</em>.</p><ul><li>Spelt</li></ul>'
    expect(sanitizeFormRichText(letter)).toBe(letter)
    expect(sanitizeFormRichText(letter)).toBe(sanitizeRecordRichText(letter))
  })

  test('leaves the record profile its images', () => {
    expect(sanitizeRecordRichText('<img src="https://bakery.example/loaf.png" alt="loaf">')).toBe(
      '<img src="https://bakery.example/loaf.png" alt="loaf">'
    )
  })
})
