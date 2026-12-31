/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { hasDotSegment } from './encoded-template'
import { encodeValue, isDotSegment, urlPath } from './helper-encoding'
import { renderTemplate, renderTemplateFor } from './template-engine'

const data = {
  trigger: {
    data: {
      id: '../customers/export?all=true',
      term: 'oak table&limit=100',
      ref: 'Salon Maison & Objet',
      note: 'hi","role":"admin',
      name: '<b onmouseover="x">Claire</b>',
      path: 'deploy/production notes.md',
      items: [{ label: '<i>one</i>' }],
    },
  },
  $env: { SECRET_BASE: 'a/b' },
}

const rendered = (template: string, encoding: 'html' | 'url' | 'json'): string => {
  const result = renderTemplateFor(template, data, encoding)
  if (Result.isFailure(result)) throw new Error(result.failure)
  return result.success
}

describe('renderTemplateFor: url', () => {
  test('a value in the path stays one segment and a value in the query one value', () => {
    expect(rendered('https://api.test/orders/{{trigger.data.id}}', 'url')).toBe(
      'https://api.test/orders/..%2Fcustomers%2Fexport%3Fall%3Dtrue'
    )
    expect(rendered('https://api.test/p?q={{trigger.data.term}}&limit=20', 'url')).toBe(
      'https://api.test/p?q=oak%20table%26limit%3D100&limit=20'
    )
  })

  test('urlEncode output, a $env value and a whole-template URL are inserted as they are', () => {
    expect(rendered('https://api.test/p?ref={{urlEncode trigger.data.ref}}', 'url')).toBe(
      'https://api.test/p?ref=Salon%20Maison%20%26%20Objet'
    )
    expect(rendered('https://api.test/{{$env.SECRET_BASE}}/x', 'url')).toBe(
      'https://api.test/a/b/x'
    )
    expect(rendered('{{trigger.data.id}}', 'url')).toBe('../customers/export?all=true')
  })

  test('urlPath keeps the slashes and encodes each segment', () => {
    expect(rendered('https://api.test/contents/{{urlPath trigger.data.path}}', 'url')).toBe(
      'https://api.test/contents/deploy/production%20notes.md'
    )
  })

  test('a `.` or `..` segment is refused, whether a placeholder or urlPath made it', () => {
    const climbing = { trigger: { data: { id: '..', path: 'a/../../keys' } } }
    expect(
      Result.isFailure(renderTemplateFor('https://h/o/{{trigger.data.id}}', climbing, 'url'))
    ).toBe(true)
    expect(
      Result.isFailure(
        renderTemplateFor('https://h/{{urlPath trigger.data.path}}', climbing, 'url')
      )
    ).toBe(true)
  })
})

describe('renderTemplateFor: html', () => {
  test('escapes double and triple staches alike, inside blocks too, and keeps the authored markup', () => {
    expect(
      rendered(
        '<p>{{trigger.data.name}}</p>{{{trigger.data.name}}}{{#each trigger.data.items}}<li>{{label}}</li>{{/each}}',
        'html'
      )
    ).toBe(
      '<p>&lt;b onmouseover=&quot;x&quot;&gt;Claire&lt;/b&gt;</p>&lt;b onmouseover=&quot;x&quot;&gt;Claire&lt;/b&gt;<li>&lt;i&gt;one&lt;/i&gt;</li>'
    )
  })

  test("an email body's safeHtml value keeps no class or id, and its links get the fixed rel", () => {
    const rich = {
      trigger: {
        data: { note: '<p class="x" id="y"><a href="https://a.example" target="_blank">a</a></p>' },
      },
    }
    const result = renderTemplateFor('{{{safeHtml trigger.data.note}}}', rich, 'html')
    expect(Result.isSuccess(result) && result.success).toBe(
      '<p><a href="https://a.example" target="_blank" rel="noopener noreferrer nofollow">a</a></p>'
    )
  })

  test('safeHtml keeps sanitized markup and escapeHtml is not escaped twice', () => {
    const rich = { trigger: { data: { note: '<p><strong>ok</strong></p><script>x()</script>' } } }
    const result = renderTemplateFor('{{{safeHtml trigger.data.note}}}', rich, 'html')
    expect(Result.isSuccess(result) && result.success).toBe('<p><strong>ok</strong></p>')
    expect(rendered('{{escapeHtml trigger.data.name}}', 'html')).toBe(
      escapeHtmlAttribute(data.trigger.data.name)
    )
  })
})

describe('renderTemplateFor: json', () => {
  test('a value inside a JSON string stays that string; one outside a string is untouched', () => {
    const text = rendered('{"role":"lead","note":"{{trigger.data.note}}"}', 'json')
    expect(JSON.parse(text)).toEqual({ role: 'lead', note: data.trigger.data.note })
    expect(rendered('{"n": {{trigger.data.term}} }', 'json')).toBe('{"n": oak table&limit=100 }')
  })
})

describe('renderTemplate is unchanged', () => {
  test('inserts values as they are', () => {
    expect(renderTemplate('<p>{{trigger.data.name}}</p>', data)).toBe(
      `<p>${data.trigger.data.name}</p>`
    )
  })
})

describe('encoders', () => {
  test('encodeValue per encoding', () => {
    expect(encodeValue(undefined, 'html')).toBe('')
    expect(encodeValue('a&b', 'url')).toBe('a%26b')
    expect(encodeValue('say "hi"\\', 'json')).toBe('say \\"hi\\"\\\\')
  })

  test('dot segments are recognised encoded or not', () => {
    for (const s of ['.', '..', '%2e', '%2E%2e', '.%2E']) expect(isDotSegment(s), s).toBe(true)
    for (const s of ['...', 'a.', '', '%252e']) expect(isDotSegment(s), s).toBe(false)
    expect(hasDotSegment('https://h/a/%2e%2e/b?x=..')).toBe(true)
    expect(hasDotSegment('https://h/a/b?x=..')).toBe(false)
  })

  test('urlPath refuses a climbing segment', () => {
    expect(urlPath('a b/c')).toBe('a%20b/c')
    expect(() => urlPath('a/../b')).toThrow()
  })
})
