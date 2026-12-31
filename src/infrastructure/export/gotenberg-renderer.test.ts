/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildGotenbergForm } from './gotenberg-client'
import {
  GOTENBERG_DOCUMENT_CSP,
  gotenbergImageForm,
  gotenbergPdfForm,
  sandboxForGotenberg,
} from './gotenberg-renderer'

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

describe('sandboxForGotenberg', () => {
  test('removes active content and writes the CSP before the template', () => {
    const html = sandboxForGotenberg(
      '<html><head><title>x</title></head><body><p>ok</p><script>alert(1)</script><iframe src="https://x"></iframe></body></html>'
    )
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<iframe')
    expect(html).toContain('<p>ok</p>')
    expect(html.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true)
  })

  test('a template doctype is replaced by ours, written before the CSP', () => {
    const html = sandboxForGotenberg('<!DOCTYPE html><p>ok</p>')
    expect(html.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true)
    expect(html.match(/<!doctype/gi)).toHaveLength(1)
  })

  test('the CSP comes before a stylesheet the template writes ahead of a late head', () => {
    const html = sandboxForGotenberg(
      '<!doctype html><style>p { color: red }</style><html><head></head><body><p>x</p></body></html>'
    )
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style'))
  })

  test('removes every meta http-equiv but its own policy', () => {
    const html = sandboxForGotenberg(
      '<meta http-equiv="refresh" content="0;url=http://10.0.0.1/"><META HTTP-EQUIV="Content-Security-Policy" content="default-src *"><p>x</p>'
    )
    expect(html).not.toMatch(/refresh/i)
    expect(html).not.toContain('default-src *')
    expect(html.match(/http-equiv/gi)).toHaveLength(1)
  })

  test('removes every link that loads something, keeping a data: one', () => {
    const html = sandboxForGotenberg(
      '<link rel="stylesheet" href="http://10.0.0.1/a.css"><link rel="preconnect" href="//10.0.0.1"><link rel="icon" href="data:,"><p>x</p>'
    )
    expect(html).not.toContain('10.0.0.1')
    expect(html).toContain('href="data:,"')
  })

  test('strips CSS imports and remote url() from style text and attributes', () => {
    const html = sandboxForGotenberg(
      '<style>@import url("http://10.0.0.1/i.css"); a > b { background: url(data:image/png;base64,AA) }</style>' +
        '<div style="background-image:url(\'http://10.0.0.1/b.png\');padding:4px">x</div>'
    )
    expect(html).not.toContain('10.0.0.1')
    expect(html).not.toMatch(/@import/i)
    expect(html).toContain('a > b')
    expect(html).toContain('url(data:image/png;base64,AA)')
    expect(html).toContain('padding:4px')
  })

  test('without a doctype, the CSP goes first', () => {
    expect(sandboxForGotenberg('<p>ok</p>').startsWith('<meta')).toBe(true)
  })

  test('the CSP allows no script and no network', () => {
    expect(GOTENBERG_DOCUMENT_CSP).toContain("default-src 'none'")
    expect(GOTENBERG_DOCUMENT_CSP).toContain("script-src 'none'")
    expect(GOTENBERG_DOCUMENT_CSP).not.toContain('http')
  })
})

describe('gotenbergPdfForm', () => {
  test('sends the page setup in inches and only index.html without bands', () => {
    const form = gotenbergPdfForm('<p>x</p>', {
      pageSize: 'A3',
      orientation: 'landscape',
      margins: { top: '25.4mm' },
    })
    expect(form.files.map((file) => file.name)).toEqual(['index.html'])
    expect(form.fields['landscape']).toBe('true')
    expect(Number.parseFloat(form.fields['paperWidth'] ?? '')).toBeCloseTo(297 / 25.4)
    expect(form.fields['marginTop']).toBe('1in')
    expect(form.fields['marginLeft']).toBeUndefined()
  })

  test('sends a header and footer as full documents carrying the counters', () => {
    const form = gotenbergPdfForm('<p>x</p>', { footerHtml: 'Page __SOVRIUM_PAGE_NUMBER__' })
    const footer = form.files.find((file) => file.name === 'footer.html')
    expect(form.files.map((file) => file.name)).toEqual([
      'index.html',
      'header.html',
      'footer.html',
    ])
    expect(text(footer?.bytes ?? new Uint8Array())).toContain('<span class="pageNumber"></span>')
  })

  test('builds a multipart form with every file under `files`', () => {
    const form = buildGotenbergForm(gotenbergPdfForm('<p>x</p>', {}).files, { landscape: 'false' })
    expect(form.getAll('files')).toHaveLength(1)
    expect(form.get('landscape')).toBe('false')
  })
})

describe('gotenbergImageForm', () => {
  test('clips to the declared size', () => {
    const form = gotenbergImageForm('<p>x</p>', {
      width: 800,
      height: 418,
      format: 'jpeg',
      quality: 80,
    })
    expect(form.ok).toBe(true)
    if (form.ok) {
      expect(form.fields).toMatchObject({
        width: '800',
        height: '418',
        clip: 'true',
        quality: '80',
      })
    }
  })

  test('names the webview renderer for what Gotenberg cannot do', () => {
    expect(gotenbergImageForm('', { width: 10, height: 10, selector: '#card' })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('RENDERER_PROVIDER=webview'),
    })
    expect(gotenbergImageForm('', { width: 10, height: 10, scale: 2 }).ok).toBe(false)
    expect(gotenbergImageForm('', { width: 10 }).ok).toBe(false)
  })

  test('refuses a clip past the side or the area limit', () => {
    expect(gotenbergImageForm('', { width: 800, height: 16_385 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('16384-pixel side limit'),
    })
    expect(gotenbergImageForm('', { width: 8000, height: 8000 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('area limit'),
    })
    expect(gotenbergImageForm('', { width: 8000, height: 5000 }).ok).toBe(true)
  })
})
