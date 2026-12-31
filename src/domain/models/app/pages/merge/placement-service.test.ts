/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { insideVariableEdits } from './placement-service'

const SHELL = {
  name: 'desk-shell',
  inputs: { bodyClass: { kind: 'text' }, notes: { kind: 'json' } },
  props: { className: '$bodyClass' },
  children: [{ type: 'text', content: 'Signed in as $user' }],
}
const PLACEMENT = { component: 'desk-shell', vars: { bodyClass: 'flex p-4 max-w-5xl' } }

const digests = (before: string, after: string) => ({
  baseline: JSON.stringify({ attributes: { class: before }, children: ['Signed in as Ada'] }),
  drawn: JSON.stringify({ attributes: { class: after }, children: ['Signed in as Ada'] }),
})

describe('insideVariableEdits', () => {
  test('a drawn value that is exactly one text input is that variable', () => {
    expect(
      insideVariableEdits(digests('flex p-4 max-w-5xl', 'flex p-4'), PLACEMENT, SHELL)
    ).toEqual([{ name: 'bodyClass', before: 'flex p-4 max-w-5xl', after: 'flex p-4' }])
  })

  test('an untouched inside rewrites nothing', () => {
    expect(insideVariableEdits(digests('a', 'a'), PLACEMENT, SHELL)).toEqual([])
  })

  test('a value no single text input explains is not a variable', () => {
    const changed = {
      baseline: JSON.stringify({ attributes: {}, children: ['Signed in as Ada'] }),
      drawn: JSON.stringify({ attributes: {}, children: ['Signed in as Grace'] }),
    }
    expect(insideVariableEdits(changed, PLACEMENT, SHELL)).toBeUndefined()
  })

  test('without the template, nothing inside it is read as a variable', () => {
    expect(insideVariableEdits(digests('flex p-4 max-w-5xl', 'flex'), PLACEMENT, undefined)).toBe(
      undefined
    )
  })
})
