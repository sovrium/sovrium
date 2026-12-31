/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { componentWithRecipe, dataSourceWithRecipe, propsWithRecipe } from './recipe-application'
import type { CategoryState } from '@/domain/models/app/design/state-vocabulary'

const recipe = (partial: Partial<CategoryState>): CategoryState => ({
  state: 'x',
  source: 'rendered',
  scope: 'component',
  ...partial,
})

const BOUND = { system: { endpoint: '/api/fixture', rowsKey: 'items' } }

describe('propsWithRecipe', () => {
  test('merges a rendered recipe’s attributes onto the declared props', () => {
    expect(propsWithRecipe({ id: 'grid' }, recipe({ props: { disabled: true } }))).toEqual({
      id: 'grid',
      disabled: true,
    })
  })

  test('merges a COMPONENT-scoped paint, layered over any declared style', () => {
    const merged = propsWithRecipe(
      { style: { color: 'red' } },
      recipe({ source: 'depicted', style: { backgroundColor: 'blue' } })
    )
    expect(merged['style']).toEqual({ color: 'red', backgroundColor: 'blue' })
  })

  test('REFUSES a row-scoped paint, which would fill the whole specimen', () => {
    // What the `scope` axis is for. Everything here lands on the COMPONENT, so
    // a row's fill applied at this scope paints the entire table — and a reader
    // would take it for the table being in that state, which is precisely the
    // misreading `scope` prevents.
    const merged = propsWithRecipe(
      {},
      recipe({ source: 'depicted', scope: 'row', style: { backgroundColor: 'blue' } })
    )
    expect(merged['style']).toBeUndefined()
  })

  test('leaves the props untouched when there is no recipe at all', () => {
    expect(propsWithRecipe({ id: 'grid' }, undefined)).toEqual({ id: 'grid' })
  })
})

describe('dataSourceWithRecipe', () => {
  test('merges the query INTO the system arm, preserving the rest of the binding', () => {
    // Assignment rather than merge would drop the endpoint and `rowsKey`, and
    // the specimen would bind to nothing. The vocabulary names `{ rows: '0' }`
    // and stays ignorant of which endpoint the catalogue points at.
    expect(dataSourceWithRecipe(BOUND, recipe({ sourceQuery: { rows: '0' } }))).toEqual({
      dataSource: {
        system: { endpoint: '/api/fixture', rowsKey: 'items', query: { rows: '0' } },
      },
    })
  })

  test('layers over a query the specimen already declared', () => {
    const declared = { system: { endpoint: '/api/fixture', query: { scope: 'all' } } }
    const patched = dataSourceWithRecipe(declared, recipe({ sourceQuery: { rows: '0' } })) as {
      dataSource: { system: { query: Record<string, string> } }
    }
    expect(patched.dataSource.system.query).toEqual({ scope: 'all', rows: '0' })
  })

  test('patches NOTHING when the recipe names no query', () => {
    // An empty patch spreads to nothing, so the declared binding survives
    // exactly as the catalogue wrote it.
    expect(dataSourceWithRecipe(BOUND, recipe({}))).toEqual({})
    expect(dataSourceWithRecipe(BOUND, undefined)).toEqual({})
  })

  test('patches nothing when the specimen has no system-bound source to reach', () => {
    expect(dataSourceWithRecipe(undefined, recipe({ sourceQuery: { rows: '0' } }))).toEqual({})
    expect(dataSourceWithRecipe([{ id: 1 }], recipe({ sourceQuery: { rows: '0' } }))).toEqual({})
  })
})

describe('componentWithRecipe', () => {
  test('applies all three reaches at once, each where its kind of state lives', () => {
    const applied = componentWithRecipe(
      { props: { id: 'grid' }, dataSource: BOUND },
      recipe({
        props: { 'aria-busy': 'true' },
        fields: { selection: { mode: 'multiple' } },
        sourceQuery: { rows: '0' },
      })
    )
    // A declared OPTION lands beside props, never inside it: written into
    // `props` it would emit `selection="[object Object]"` and be read by
    // nothing.
    expect(applied['selection']).toEqual({ mode: 'multiple' })
    expect(applied['props']).toEqual({ id: 'grid', 'aria-busy': 'true' })
    expect(applied['dataSource']).toEqual({
      system: { endpoint: '/api/fixture', rowsKey: 'items', query: { rows: '0' } },
    })
  })

  test('still produces props for a node that declared none, and patches nothing else', () => {
    expect(componentWithRecipe({}, undefined)).toEqual({ props: {} })
  })
})
