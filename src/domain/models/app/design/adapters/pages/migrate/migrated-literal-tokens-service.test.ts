/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  protectLiteralTokens,
  releaseLiteralTokens,
} from '@/domain/models/app/pages/literal-token-service'
import {
  migratedLiteral,
  migratedPageLiteralTokens,
  neutraliseLiteralTokens,
} from './migrated-literal-tokens-service'

/** What a served page prints for a migrated text: the renderer's escape, end to end. */
const servedAs = (text: string): string =>
  releaseLiteralTokens(protectLiteralTokens(migratedLiteral(text)))

describe('neutraliseLiteralTokens', () => {
  test('puts one backslash before every token run, and reports each run as written', () => {
    expect(neutraliseLiteralTokens('Welcome $currentUser.email to $app.name')).toEqual({
      text: 'Welcome \\$currentUser.email to \\$app.name',
      tokens: ['$currentUser.email', '$app.name'],
    })
  })

  test('a translation key and a bare name are runs too', () => {
    expect(neutraliseLiteralTokens('$t:hero.title $berth').tokens).toEqual([
      '$t:hero.title',
      '$berth',
    ])
  })

  test('a dollar that starts no name is left alone and not reported', () => {
    expect(neutraliseLiteralTokens('5$ a night, $5 a week, $ 3')).toEqual({
      text: '5$ a night, $5 a week, $ 3',
      tokens: [],
    })
  })

  test('keeps a backslash the source already had, and adds one', () => {
    expect(neutraliseLiteralTokens('Type \\$app.name').text).toBe('Type \\\\$app.name')
  })

  test('changes nothing else in the text', () => {
    const text = 'C:\\Harbour, {{ getOrders.data }}, <b>bold</b>'
    expect(neutraliseLiteralTokens(text).text).toBe(text)
  })

  test('a repeated run is reported each time it occurs', () => {
    expect(neutraliseLiteralTokens('$app.name and $app.name').tokens).toEqual([
      '$app.name',
      '$app.name',
    ])
  })
})

describe('migratedLiteral: what the page then prints is the source text', () => {
  test.each([
    'Welcome $currentUser.email to $app.name',
    'Search for $query.q',
    'See $t:greeting',
    'Type \\$app.name to escape it',
    'Two \\\\$app.name',
    'C:\\Harbour costs 5$, \\$5 a week',
  ])('%s', (source) => {
    expect(servedAs(source)).toBe(source)
  })
})

describe('migratedPageLiteralTokens', () => {
  test('reports each run on the node that holds it, by the node pointer', () => {
    const components = [
      {
        type: 'container',
        key: 'container-1',
        children: [
          { type: 'text', key: 'text-1', content: 'Hi \\$app.name' },
          { type: 'image', key: 'image-1', props: { src: '/a.avif', alt: 'At \\$query.q' } },
        ],
      },
    ]
    expect(migratedPageLiteralTokens('home', components)).toEqual([
      { page: 'home', node: 'home:/components/0/children/0', token: '$app.name' },
      { page: 'home', node: 'home:/components/0/children/1', token: '$query.q' },
    ])
  })

  test('adds the runs held outside the tree, at the pointer given for them', () => {
    expect(
      migratedPageLiteralTokens(
        'contact',
        [],
        [
          { pointer: '/meta', value: { title: 'Ask \\$app.name' } },
          { pointer: '/components/1', value: { fields: [{ label: '\\$t:email' }] } },
        ]
      )
    ).toEqual([
      { page: 'contact', node: 'contact:/meta', token: '$app.name' },
      { page: 'contact', node: 'contact:/components/1', token: '$t:email' },
    ])
  })

  test('reports nothing for a page whose text holds no run', () => {
    expect(migratedPageLiteralTokens('home', [{ type: 'text', content: 'Plain 5$' }])).toEqual([])
  })
})
