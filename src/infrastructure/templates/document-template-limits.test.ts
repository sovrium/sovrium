/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { renderDocumentTemplate } from './document-template-engine'
import { MAX_CHUNK } from './helper-documents'
import { padEnd, padStart } from './helper-text'
import { renderTemplate } from './template-engine'
import { renderedTextLimit } from './template-engine-live'
import type { DocumentRenderOptions } from '@/application/ports/services/template-engine'

/**
 * The bounds a template cannot talk its way past: the fill of
 * `padStart` / `padEnd`, the group size of `chunk`, and the size of the text a
 * document render produces.
 */

const render = (
  template: string,
  data: Readonly<Record<string, unknown>>,
  options: Partial<DocumentRenderOptions> = {}
) => renderDocumentTemplate(template, data, { mode: 'html', trust: 'authored', ...options })

const groups = (template: string, data: Readonly<Record<string, unknown>>) =>
  render(template, data, { mode: 'text' })

const sources = (template: string, data: Readonly<Record<string, unknown>>) =>
  Result.getOrThrow(render(template, data)).media

describe('padStart and padEnd', () => {
  test('pad as asked within the bound', () => {
    expect(padStart('42', 6, '0')).toBe('000042')
    expect(padEnd('42', 4, '.')).toBe('42..')
  })

  test('never produce more than 10,000 characters, whatever length is asked', () => {
    expect(padStart('7', 50_000_000, '0')).toHaveLength(10_000)
    expect(padEnd('7', Number.MAX_SAFE_INTEGER, 'ab')).toHaveLength(10_000)
    expect(renderTemplate('{{padStart n 99999999 "0"}}', { n: '7' })).toHaveLength(10_000)
  })

  test('a length that is no number pads nothing', () => {
    expect(padStart('7', Number.NaN, '0')).toBe('7')
    expect(padStart('7', Number.POSITIVE_INFINITY, '0')).toBe('7')
  })
})

describe('chunk', () => {
  test('pads every group to the requested size within the cap', () => {
    const rendered = groups(
      '{{#each (chunk labels 21 pad=true)}}{{#each this}}[{{this}}]{{/each}}{{/each}}',
      { labels: ['A', 'B', 'C', 'D', 'E'] }
    )
    expect(Result.getOrThrow(rendered).text).toBe(`[A][B][C][D][E]${'[]'.repeat(16)}`)
  })

  test('a group as large as the cap is accepted', () => {
    const rendered = groups(
      `{{#each (chunk labels ${MAX_CHUNK} pad=true)}}{{this.length}}{{/each}}`,
      {
        labels: ['A'],
      }
    )
    expect(Result.getOrThrow(rendered).text).toBe(String(MAX_CHUNK))
  })

  test('a group larger than the cap is refused, naming chunk and the limit', () => {
    const rendered = groups('{{#each (chunk labels 5000 pad=true)}}x{{/each}}', {
      labels: ['A'],
    })
    expect(Result.isFailure(rendered)).toBe(true)
    const message = Result.isFailure(rendered) ? rendered.failure : ''
    expect(message).toContain('chunk')
    expect(message).toContain(String(MAX_CHUNK))
  })
})

describe('the rendered text limit', () => {
  test('text above the limit fails with render_limit_exceeded, naming the variable', () => {
    const rendered = render(
      '{{#each rows}}<p>{{this}}</p>{{/each}}',
      {
        rows: Array.from({ length: 200 }, (_, i) => `Line ${String(i)} of the statement`),
      },
      { maxOutputBytes: 1024 }
    )
    expect(Result.isFailure(rendered)).toBe(true)
    const message = Result.isFailure(rendered) ? rendered.failure : ''
    expect(message).toContain('render_limit_exceeded')
    expect(message).toContain('RENDERER_MAX_OUTPUT_BYTES')
  })

  test('text within the limit renders', () => {
    const rendered = render('<p>{{name}}</p>', { name: 'Acme' }, { maxOutputBytes: 1024 })
    expect(Result.getOrThrow(rendered).text).toBe('<p>Acme</p>')
  })

  test('counts bytes, not characters', () => {
    const rendered = render(
      '{{word}}',
      { word: 'é'.repeat(600) },
      { maxOutputBytes: 1000, mode: 'text' }
    )
    expect(Result.isFailure(rendered)).toBe(true)
  })

  test('the live engine reads RENDERER_MAX_OUTPUT_BYTES, else the 50 MB default', () => {
    expect(renderedTextLimit({ RENDERER_MAX_OUTPUT_BYTES: '4096' })).toBe(4096)
    expect(renderedTextLimit({})).toBe(52_428_800)
  })
})

describe('image source origin', () => {
  test('a source written in the template is marked as a literal', () => {
    expect(sources('{{image "images/logo.png" width=120}}', {})[0]).toMatchObject({
      kind: 'image',
      source: 'images/logo.png',
      literal: true,
    })
  })

  test('a source read from data, or computed, is not', () => {
    const [fromData, computed] = sources('{{image brand.logo}}{{image (concat "images/" name)}}', {
      brand: { logo: 'images/logo.png' },
      name: 'logo.png',
    })
    expect(fromData).toMatchObject({ source: 'images/logo.png' })
    expect(fromData).not.toHaveProperty('literal')
    expect(computed).toMatchObject({ source: 'images/logo.png' })
    expect(computed).not.toHaveProperty('literal')
  })

  test('in a bucket template too', () => {
    const media = Result.getOrThrow(
      render('{{image "images/logo.png"}}{{image logo}}', { logo: 'x.png' }, { trust: 'untrusted' })
    ).media
    expect(media[0]).toMatchObject({ literal: true })
    expect(media[1]).not.toHaveProperty('literal')
  })
})
