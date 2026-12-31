/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerActionSchema } from './computer-action'

describe('ComputerActionSchema', () => {
  test('should decode the notify and keep-awake operators', () => {
    const decode = Schema.decodeUnknownSync(ComputerActionSchema)
    expect(
      decode({
        name: 'tellOwner',
        type: 'computer',
        operator: 'notify',
        props: { title: 'New order' },
      }).operator
    ).toBe('notify')
    expect(decode({ name: 'stayAwake', type: 'computer', operator: 'keepAwake' }).operator).toBe(
      'keepAwake'
    )
  })

  test('should decode the file and open operators', () => {
    const decode = Schema.decodeUnknownSync(ComputerActionSchema)
    const operators = [
      { operator: 'list', props: { folder: 'bank' } },
      { operator: 'read', props: { folder: 'bank', path: 'nov.csv' } },
      { operator: 'write', props: { folder: 'bank', path: 'nov.csv', content: 'a,b' } },
      { operator: 'move', props: { folder: 'bank', path: 'nov.csv', to: 'done/nov.csv' } },
      { operator: 'copy', props: { folder: 'bank', path: 'nov.csv', to: 'nov-copy.csv' } },
      { operator: 'import', props: { folder: 'bank', path: 'nov.csv', bucket: 'statements' } },
      {
        operator: 'export',
        props: { bucket: 'quotes', key: 'q.pdf', folder: 'quotes', path: 'q.pdf' },
      },
      { operator: 'open', props: { url: 'https://portal.example.com' } },
    ]
    for (const { operator, props } of operators) {
      const decoded: { readonly operator: string } = decode({
        name: 'step',
        type: 'computer',
        operator,
        props,
      })
      expect(decoded.operator).toBe(operator)
    }
  })

  test('should decode the search, print, clipboard and status operators', () => {
    const decode = Schema.decodeUnknownSync(ComputerActionSchema)
    const operators = [
      { operator: 'search', props: { folder: 'bank', query: 'statement november' } },
      { operator: 'print', props: { bucket: 'packing-slips', key: 'slip.pdf', copies: 2 } },
      { operator: 'clipboard', props: { text: 'FR76 3000 6000 0112 3456 7890 189' } },
      { operator: 'status', props: {} },
    ]
    for (const { operator, props } of operators) {
      const decoded: { readonly operator: string } = decode({
        name: 'step',
        type: 'computer',
        operator,
        props,
      })
      expect(decoded.operator).toBe(operator)
    }
  })

  test('should have no files operator: computer.files is only a ban group', () => {
    expect(() =>
      Schema.decodeUnknownSync(ComputerActionSchema)({
        name: 'readIt',
        type: 'computer',
        operator: 'files',
        props: { do: 'read', folder: 'bank', path: 'nov.csv' },
      })
    ).toThrow()
  })

  test('should refuse an operator the family does not have', () => {
    expect(() =>
      Schema.decodeUnknownSync(ComputerActionSchema)({
        name: 'runScript',
        type: 'computer',
        operator: 'shell',
        props: { command: 'rm -rf ~' },
      })
    ).toThrow()
  })
})
