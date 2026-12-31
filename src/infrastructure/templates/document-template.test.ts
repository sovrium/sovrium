/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { renderDocumentTemplate } from './document-template-engine'

const render = (
  template: string,
  data: Readonly<Record<string, unknown>>,
  mode: 'html' | 'xml' | 'text',
  trust: 'authored' | 'untrusted' = 'authored'
): string => Result.getOrThrow(renderDocumentTemplate(template, data, { mode, trust })).text

describe('renderDocumentTemplate', () => {
  test('html escapes every inserted value, triple-stache included', () => {
    const data = { name: '<b>Ada</b> & co' }
    expect(render('<p>{{name}}|{{{name}}}</p>', data, 'html')).toBe(
      '<p>&lt;b&gt;Ada&lt;/b&gt; &amp; co|&lt;b&gt;Ada&lt;/b&gt; &amp; co</p>'
    )
  })

  test('safeHtml is the one raw path, and it sanitizes', () => {
    const data = { bio: '<b>bold</b><script>alert(1)</script>' }
    expect(render('{{{safeHtml bio}}}', data, 'html')).toBe('<b>bold</b>')
  })

  test("safeHtml cleans a record's rich text: no class or id, links with the fixed rel", () => {
    const data = {
      note: '<p class="fixed inset-0" id="main"><a href="https://a.example" target="_top" rel="opener">a</a></p>',
    }
    expect(render('<div class="card">{{{safeHtml note}}}</div>', data, 'html')).toBe(
      '<div class="card"><p><a href="https://a.example" rel="noopener noreferrer nofollow">a</a></p></div>'
    )
    expect(render('<w:t>{{{safeHtml note}}}</w:t>', data, 'xml')).not.toContain('class=')
  })

  test('xml escapes, safeHtml included, and drops characters XML cannot carry', () => {
    const data = { name: 'Dupont & Fils <SA>\u0001', bio: '<b>x</b>' }
    expect(render('<w:t>{{name}}</w:t>{{{safeHtml bio}}}', data, 'xml')).toBe(
      '<w:t>Dupont &amp; Fils &lt;SA&gt;</w:t>&lt;b&gt;x&lt;/b&gt;'
    )
  })

  // Pinned on purpose (see ALREADY_ENCODED in encoded-template.ts): in XML,
  // `escapeHtml` is NOT trusted as the encoding, so its output is escaped
  // again and prints its entities. A value is escaped already; the helper adds
  // nothing there.
  test('xml escapes escapeHtml output again: the helper is redundant in XML', () => {
    expect(render('<w:t>{{escapeHtml name}}</w:t>', { name: 'A & B' }, 'xml')).toBe(
      '<w:t>A &amp;amp; B</w:t>'
    )
  })

  test('text escapes nothing', () => {
    expect(render('Hi {{name}}', { name: '<Ada & co>' }, 'text')).toBe('Hi <Ada & co>')
  })

  test('loops and conditions run over data', () => {
    const data = { items: [{ n: 'a' }, { n: 'b' }], vip: false }
    expect(render('{{#each items}}[{{n}}]{{/each}}{{#if vip}}VIP{{/if}}', data, 'html')).toBe(
      '[a][b]'
    )
  })

  test('a template that does not compile fails instead of printing its source', () => {
    const result = renderDocumentTemplate(
      '{{#each items}}',
      {},
      { mode: 'html', trust: 'authored' }
    )
    expect(Result.isFailure(result)).toBe(true)
  })

  test('the render state reaches the helpers, and a template reads nothing of it', () => {
    for (const trust of ['authored', 'untrusted'] as const) {
      const result = renderDocumentTemplate(
        '{{t "total"}}[{{typeof @sovriumRender.translate}}][{{@sovriumRender.target}}]',
        {},
        { mode: 'html', trust, translate: (key) => `${key}-fr` }
      )
      expect(Result.isSuccess(result) ? result.success.text : result.failure, trust).toBe(
        'total-fr[undefined][]'
      )
    }
  })

  describe('untrusted templates', () => {
    test('render like authored ones', () => {
      expect(render('<p>{{uppercase name}}</p>', { name: 'a<b' }, 'html', 'untrusted')).toBe(
        '<p>A&lt;B</p>'
      )
    })

    test('cannot call regex, matchAll or log', () => {
      ;['{{regex name "a+"}}', '{{matchAll name "a"}}', '{{log name}}'].forEach((template) => {
        const result = renderDocumentTemplate(
          template,
          { name: 'aaa' },
          {
            mode: 'html',
            trust: 'untrusted',
          }
        )
        expect(Result.isFailure(result)).toBe(true)
      })
    })

    test('an unknown name is a path, never a helper call', () => {
      expect(render('[{{nothing}}]', {}, 'html', 'untrusted')).toBe('[]')
    })

    test('cannot read inherited members', () => {
      expect(
        render('[{{constructor}}][{{name.constructor}}]', { name: 'x' }, 'text', 'untrusted')
      ).toBe('[][]')
    })

    test('many distinct templates do not break rendering (bounded cache)', () => {
      const outputs = Array.from({ length: 300 }, (_, i) =>
        render(`${i}:{{v}}`, { v: 'x' }, 'text', 'untrusted')
      )
      expect(outputs[299]).toBe('299:x')
      expect(render('0:{{v}}', { v: 'y' }, 'text', 'untrusted')).toBe('0:y')
    })
  })
})
