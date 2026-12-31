/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  designTreeOf,
  migrateDiffOf,
  parseSourceSelectors,
  sourceTreeOf,
  structuralSideOf,
} from './round-trip-migrate'
import { MIGRATE_FIXTURE } from './round-trip-plan'

const SELECTORS = parseSourceSelectors(
  { section: '[data-t]', name: 'data-t', vocabulary: { Section: 'container', Heading: 'text' } },
  'test'
)

describe('parseSourceSelectors', () => {
  test('names the key that is wrong', () => {
    expect(() => parseSourceSelectors([], 'f.json')).toThrow('f.json: expected an object')
    expect(() => parseSourceSelectors({ name: 'x' }, 'f.json')).toThrow('`section`')
    expect(() => parseSourceSelectors({ section: 'x' }, 'f.json')).toThrow('`name`')
    expect(() =>
      parseSourceSelectors({ section: 'x', name: 'y', vocabulary: { A: 1 } }, 'f.json')
    ).toThrow('`vocabulary.A`')
  })

  test('the vocabulary is optional', () => {
    expect(parseSourceSelectors({ section: 'x', name: 'y' }, 'f').vocabulary).toEqual({})
  })
})

describe('sourceTreeOf', () => {
  test('nests matched elements and maps their types; an unmapped type keeps its name', () => {
    const html =
      '<section data-t="Section"><div><h1 data-t="Heading">A</h1></div><i data-t="Slider"></i></section>' +
      '<section data-t="Section"></section>'
    expect(sourceTreeOf(html, SELECTORS)).toEqual([
      {
        type: 'container',
        children: [
          { type: 'text', children: [] },
          { type: 'Slider', children: [] },
        ],
      },
      { type: 'container', children: [] },
    ])
  })
})

describe('migrate G3', () => {
  test('rows count what is nested and join by type and rank', () => {
    const side = structuralSideOf('home', 'board', [
      { type: 'container', children: [{ type: 'text', children: [] }] },
    ])
    expect(side.sections.map((s) => `${s.title}:${String(s.drawings)}`)).toEqual([
      'container:1',
      'text:0',
    ])
  })

  test('the same tree on both sides is structural 0', () => {
    const tree = designTreeOf([
      { id: 'a', type: 'container', children: [{ id: 'b', type: 'text' }] },
    ])
    expect(migrateDiffOf('home', tree, tree).structural).toBe(0)
  })

  test('a component the migration dropped is a row only the source has', () => {
    const source = [
      {
        type: 'container',
        children: [
          { type: 'text', children: [] },
          { type: 'Image', children: [] },
        ],
      },
    ]
    const migrated = [{ type: 'container', children: [{ type: 'text', children: [] }] }]
    const diff = migrateDiffOf('about', migrated, source)
    expect(diff.structural).toBe(2)
    expect(diff.rows.find((r) => r.section === 'Image')).toMatchObject({
      consoleDrawings: null,
      boardDrawings: 0,
    })
  })

  test('the committed fixture pair agrees page by page', () => {
    const selectors = parseSourceSelectors(
      JSON.parse(readFileSync(join(MIGRATE_FIXTURE, 'source-selectors.json'), 'utf8')) as unknown,
      'fixture'
    )
    const home = sourceTreeOf(
      readFileSync(join(MIGRATE_FIXTURE, 'source', 'home.html'), 'utf8'),
      selectors
    )
    expect(home.map((n) => n.type)).toEqual(['container', 'container'])
    expect(home[0]?.children.map((n) => n.type)).toEqual(['text', 'text', 'button'])
  })
})
