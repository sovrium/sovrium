/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  enteredBaseForm,
  groupLabel,
  placementMoves,
  renderMoves,
  type AttributionTables,
} from './css-budget'

const tables = (
  core: readonly string[],
  groups: AttributionTables['COMPONENT_CSS_GROUPS'] = [],
  consoleOnly: readonly string[] = []
): AttributionTables => ({
  CORE_CSS_CANDIDATES: core,
  CONSOLE_CSS_CANDIDATES: consoleOnly,
  COMPONENT_CSS_GROUPS: groups,
})

describe('placementMoves', () => {
  test('reports a class that changed placement, entered or left, and nothing else', () => {
    const base = tables(['shell', 'scale-step'], [{ types: ['kanban'], classes: ['card'] }])
    const current = tables(
      ['shell', 'new-core'],
      [
        { types: ['kanban'], classes: ['card'] },
        { types: ['page:forms'], classes: ['scale-step'] },
      ]
    )
    expect(placementMoves(base, current)).toEqual([
      { candidate: 'new-core', from: undefined, to: 'CORE' },
      { candidate: 'scale-step', from: 'CORE', to: 'page:forms', toTypes: ['page:forms'] },
    ])
  })

  test('a class leaving the stylesheet is listed last', () => {
    const moves = placementMoves(tables(['gone', 'kept']), tables(['kept', 'added']))
    expect(moves.map(({ candidate }) => candidate)).toEqual(['added', 'gone'])
  })
})

describe('groupLabel', () => {
  test('names a small group by its types and a large one by its features and a count', () => {
    expect(groupLabel(['form', 'page:forms'])).toBe('form+page:forms')
    expect(groupLabel(['a', 'b', 'c', 'page:forms', 'e'])).toBe('page:forms + 4 component types')
    expect(groupLabel(['a', 'b', 'form:scale', 'page:forms', 'e'])).toBe(
      'form:scale + page:forms + 3 component types'
    )
  })
})

describe('enteredBaseForm', () => {
  test('a class newly in a group naming page:forms entered the base form', () => {
    const into = { candidate: 'x', from: 'form:scale', to: 'form+page:forms' }
    expect(
      enteredBaseForm({ ...into, fromTypes: ['form:scale'], toTypes: ['form', 'page:forms'] })
    ).toBe(true)
    expect(enteredBaseForm({ ...into, from: undefined, toTypes: ['page:forms'] })).toBe(true)
  })

  test('a class already in the base form, or moving to a part or CORE, did not', () => {
    const move = { candidate: 'x', from: 'page:forms', to: 'form+page:forms' }
    expect(
      enteredBaseForm({ ...move, fromTypes: ['page:forms'], toTypes: ['form', 'page:forms'] })
    ).toBe(false)
    expect(enteredBaseForm({ ...move, to: 'form:scale', toTypes: ['form:scale'] })).toBe(false)
    expect(enteredBaseForm({ ...move, to: 'CORE' })).toBe(false)
  })
})

describe('renderMoves', () => {
  test('lists the classes entering CORE first, with the files holding them', () => {
    const lines = renderMoves(
      [
        { candidate: 'scale-step', from: 'CORE', to: 'page:forms' },
        { candidate: 'has-checked:bg-primary', from: undefined, to: 'CORE' },
      ],
      new Map([['has-checked:bg-primary', ['src/presentation/render/page/x.tsx']]])
    )
    expect(lines[0]).toBe('  Entered CORE, compiled by EVERY app (1):')
    expect(lines[1]).toContain(
      'has-checked:bg-primary  (was absent)  in src/presentation/render/page/x.tsx'
    )
    expect(lines).toContain('  Now page:forms (1):')
  })

  test('lists the classes entering the base form next, and prices each destination', () => {
    const lines = renderMoves(
      [
        { candidate: 'nps-row', from: undefined, to: 'page:forms', toTypes: ['page:forms'] },
        { candidate: 'grid-cols-11', from: undefined, to: 'form:scale', toTypes: ['form:scale'] },
      ],
      new Map([['nps-row', ['src/presentation/render/forms/form-body.tsx']]]),
      new Map([
        ['page:forms', 120],
        ['form:scale', 40],
      ])
    )
    expect(lines[0]).toContain('Entered the BASE form (page:forms)')
    expect(lines[0]).toContain('(1, +120 B)')
    expect(lines[1]).toContain('nps-row  (now page:forms, was absent)  in src/presentation/render/')
    expect(lines).toContain('  Now form:scale (1, +40 B):')
  })

  test('says so when nothing moved', () => {
    expect(renderMoves([])).toEqual(['  No class changed placement.'])
  })
})
