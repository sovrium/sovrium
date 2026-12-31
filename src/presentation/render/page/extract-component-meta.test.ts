/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { extractComponentMetaFromSections } from './extract-component-meta'
import type { Components } from '@/domain/models/app/components'
import type { Component } from '@/domain/models/app/pages/components'

const templates = [
  {
    name: 'note-hero',
    type: 'container',
    props: { meta: { title: '$heading', description: '$blurb', image: '$img' } },
  },
  {
    name: 'fixed-hero',
    type: 'container',
    props: { meta: { title: 'Notes', image: 'https://cdn.example/cover.avif' } },
  },
  {
    name: 'product-card',
    type: 'container',
    props: { meta: { title: '$title', image: '$imageAlt' } },
  },
  {
    name: 'dotted-hero',
    type: 'container',
    props: { meta: { title: '$aXb' } },
  },
  {
    name: 'cdn-hero',
    type: 'container',
    props: { meta: { image: 'https://cdn.example/$slug/cover.avif' } },
  },
] as unknown as Components

/** A page section placing `name` with `vars`, as a reference. */
const placed = (name: string, vars: Record<string, string>) =>
  [{ $ref: name, vars }] as unknown as readonly Component[]

/** The sharing image a `product-card` placement with `vars` gives the page. */
const sharing = (vars: Record<string, string>) =>
  extractComponentMetaFromSections(placed('product-card', vars), templates)?.image

describe('extractComponentMetaFromSections', () => {
  test('fills the Open Graph values from the placement', () => {
    expect(
      extractComponentMetaFromSections(
        placed('note-hero', {
          heading: 'Kiln log',
          blurb: 'Firing notes',
          img: 'https://ada.example/kiln.avif',
        }),
        templates
      )
    ).toEqual({
      title: 'Kiln log',
      description: 'Firing notes',
      image: 'https://ada.example/kiln.avif',
    })
  })

  test('keeps a sharing image filled with a path on this site', () => {
    expect(
      extractComponentMetaFromSections(
        placed('note-hero', { heading: 'h', blurb: 'b', img: '/images/kiln.avif' }),
        templates
      )?.image
    ).toBe('/images/kiln.avif')
  })

  test.each([
    ['a script address', 'javascript:alert(1)'],
    ['an inline document', 'data:text/html,<p>x</p>'],
    ['a protocol-relative address', '//elsewhere.example/x.avif'],
    ['a relative path', 'kiln.avif'],
  ])('leaves out a sharing image filled with %s', (_label, img) => {
    const meta = extractComponentMetaFromSections(
      placed('note-hero', { heading: 'Kiln log', blurb: 'b', img }),
      templates
    )
    expect(meta?.image).toBeUndefined()
    expect(meta?.title).toBe('Kiln log')
  })

  test('keeps a sharing image the author wrote whole, and one whose address the author begins', () => {
    expect(extractComponentMetaFromSections(placed('fixed-hero', {}), templates)).toEqual({
      title: 'Notes',
      image: 'https://cdn.example/cover.avif',
    })
    expect(
      extractComponentMetaFromSections(placed('cdn-hero', { slug: 'kiln' }), templates)?.image
    ).toBe('https://cdn.example/kiln/cover.avif')
  })

  test('leaves out a value still holding a record placeholder the page never filled', () => {
    expect(
      extractComponentMetaFromSections(
        placed('note-hero', {
          heading: '$record.title',
          blurb: 'About $record.summary',
          img: '$record.cover',
        }),
        templates
      )
    ).toBeUndefined()
  })

  test('fills a whole variable name, never a shorter one the longer name starts with, in either order', () => {
    expect(sharing({ image: '/cover.avif', imageAlt: '/alt.avif', title: 'Lamp' })).toBe(
      '/alt.avif'
    )
    expect(sharing({ imageAlt: '/alt.avif', image: '/cover.avif', title: 'Lamp' })).toBe(
      '/alt.avif'
    )
  })

  test('reads a dot in a variable name as a dot, never as any character', () => {
    expect(
      extractComponentMetaFromSections(placed('dotted-hero', { 'a.b': 'filled' }), templates)?.title
    ).toBe('$aXb')
  })

  test('inserts a value holding replacement characters exactly as written', () => {
    const title = "Lamp $& shade, the maker$'s pick $$ $1"
    expect(
      extractComponentMetaFromSections(
        placed('product-card', { title, image: '/c.avif', imageAlt: '/a.avif' }),
        templates
      )?.title
    ).toBe(title)
  })
})
