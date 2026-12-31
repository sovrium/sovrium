/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { conditionOf, isMakeModule, modulesOf, splitModule } from './make-piece-service'

const scope = { trigger: '1' }

describe('splitModule', () => {
  test('splits app:action, and keeps a bare name whole', () => {
    expect(splitModule('slack:CreateMessage')).toEqual({ app: 'slack', action: 'CreateMessage' })
    expect(splitModule('odd')).toEqual({ app: 'odd', action: 'odd' })
  })
})

describe('modulesOf', () => {
  test('keeps only modules: a numeric id and a module name', () => {
    expect(isMakeModule({ id: 1, module: 'a:b' })).toBe(true)
    expect(modulesOf([{ id: '1', module: 'a:b' }, { id: 2 }, { id: 3, module: 'c:d' }])).toEqual([
      { id: 3, module: 'c:d' },
    ])
  })
})

describe('conditionOf', () => {
  test('no group, or empty groups, tests nothing', () => {
    expect(conditionOf([], scope)).toBeUndefined()
    expect(conditionOf([[]], scope)).toBeUndefined()
  })

  test('one AND group, OR-ed single rules, and a mix', () => {
    expect(
      conditionOf(
        [
          [
            { a: '{{1.a}}', o: 'exist' },
            { a: '{{2.b}}', o: 'text:equal', b: 'x' },
          ],
        ],
        scope
      )
    ).toMatchObject({
      combinator: 'and',
      rules: [
        { operator: 'exist', left: { tokens: [{ kind: 'ref', root: 'trigger', path: ['a'] }] } },
        { operator: 'text:equal', right: 'x', left: { tokens: [{ kind: 'ref', step: '2' }] } },
      ],
    })
    expect(conditionOf([[{ a: 'x', o: 'exist' }], [{ a: 'y', o: 'exist' }]], scope)).toMatchObject({
      combinator: 'or',
    })
    expect(
      conditionOf(
        [
          [
            { a: 'x', o: 'exist' },
            { a: 'y', o: 'exist' },
          ],
          [{ a: 'z', o: 'exist' }],
        ],
        scope
      )
    ).toBe('mixed')
  })
})
