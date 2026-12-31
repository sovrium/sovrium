/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { dialectOf } from './drizzle/layer'
import { endRecordLinks, linkTablesOf, type LinkingTables } from './record-link-tables-sql'

const link = (name: string, relatedTable: string, onDelete?: string) => ({
  name,
  type: 'relationship',
  relatedTable,
  relationType: 'many-to-many',
  ...(onDelete !== undefined && { onDelete }),
})

/**
 * Menus made of recipes, recipes made of ingredients (one in use stays), and
 * recipes going well with other recipes.
 */
const TABLES: LinkingTables = [
  { name: 'menus', fields: [link('recipes', 'recipes')] },
  {
    name: 'recipes',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'author', type: 'relationship', relatedTable: 'cooks', relationType: 'many-to-one' },
      link('ingredients', 'ingredients', 'restrict'),
      link('goes_with', 'recipes'),
    ],
  },
  { name: 'ingredients', fields: [] },
  { name: 'cooks' },
]

describe('linkTablesOf', () => {
  test('names each link table a record stands in, at either end, and the column naming it', () => {
    expect(linkTablesOf(TABLES, 'recipes')).toEqual([
      { relation: 'menus_recipes', column: 'recipe_id', keeps: false },
      { relation: 'recipes_ingredients', column: 'recipe_id', keeps: false },
      { relation: 'recipes_recipes', column: 'recipe_id', keeps: false },
      { relation: 'recipes_recipes', column: 'related_recipe_id', keeps: false },
    ])
    expect(linkTablesOf(TABLES, 'ingredients')).toEqual([
      { relation: 'recipes_ingredients', column: 'ingredient_id', keeps: true },
    ])
  })

  test('names none for a table linked by a column of its own, nor without tables', () => {
    expect(linkTablesOf(TABLES, 'cooks')).toEqual([])
    expect(linkTablesOf(undefined, 'recipes')).toEqual([])
  })
})

/** What the link tables hold once the links of `ids`, and of `cascaded`, were ended. */
const ended = async (tableName: string, ids: readonly unknown[], cascaded = new Map()) => {
  const client = new SqliteDatabase(':memory:')
  client.run('CREATE TABLE menus_recipes (menu_id INTEGER, recipe_id INTEGER)')
  client.run('CREATE TABLE recipes_ingredients (recipe_id INTEGER, ingredient_id INTEGER)')
  client.run('CREATE TABLE recipes_recipes (recipe_id INTEGER, related_recipe_id INTEGER)')
  client.run('INSERT INTO menus_recipes VALUES (1, 10), (1, 11), (2, 10)')
  client.run('INSERT INTO recipes_ingredients VALUES (10, 5), (11, 5)')
  client.run('INSERT INTO recipes_recipes VALUES (10, 11), (11, 12), (12, 13)')
  const on = { tx: drizzle({ client }), dialect: dialectOf('sqlite') }
  await endRecordLinks(on as unknown as Parameters<typeof endRecordLinks>[0], TABLES, {
    tableName,
    ids,
    cascaded,
  })
  return {
    menus: client.query('SELECT * FROM menus_recipes').values(),
    ingredients: client.query('SELECT * FROM recipes_ingredients').values(),
    pairs: client.query('SELECT * FROM recipes_recipes').values(),
  }
}

describe('endRecordLinks', () => {
  test('ends the links of the records named, at both ends, and no other', async () => {
    const left = await ended('recipes', ['11'])
    expect(left.menus).toEqual([
      [1, 10],
      [2, 10],
    ])
    expect(left.ingredients).toEqual([[10, 5]])
    expect(left.pairs).toEqual([[12, 13]])
  })

  test('ends the links of the records going with them, and leaves a restricted one in place', async () => {
    const left = await ended('ingredients', [5], new Map([['menus', new Set(['2'])]]))
    expect(left.menus).toEqual([
      [1, 10],
      [1, 11],
    ])
    expect(left.ingredients).toHaveLength(2)
  })
})
