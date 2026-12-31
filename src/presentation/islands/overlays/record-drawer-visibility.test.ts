/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { visibleForRecord } from './record-drawer-visibility'

const escalate = {
  label: 'Escalate',
  visibleWhen: { field: 'priority', eq: 'urgent' as const },
  _controlId: 'tickets:0:0',
}
const reopen = { label: 'Reopen', visibleWhen: { field: 'status', eq: 'closed' as const } }

describe('visibleForRecord — a footer action the server judges', () => {
  test('follows the server verdict when the record read carries one', () => {
    const offered = { id: 1, priority: 'urgent', _hidden: [] }
    const hidden = { id: 2, priority: 'normal', _hidden: ['tickets:0:0'] }
    expect(visibleForRecord([escalate] as never, offered, true)).toHaveLength(1)
    expect(visibleForRecord([escalate] as never, hidden, true)).toHaveLength(0)
  })

  test('with no verdict block, never offers an action whose field the record does not carry', () => {
    expect(visibleForRecord([escalate] as never, { id: 1, status: 'open' }, true)).toHaveLength(0)
    expect(visibleForRecord([escalate] as never, { id: 1, priority: 'urgent' }, true)).toHaveLength(
      1
    )
  })

  test('a condition holding on no value is not offered on a field the record does not carry', () => {
    for (const visibleWhen of [
      { field: 'priority', isEmpty: true },
      { field: 'priority', neq: 'urgent' },
      { field: 'priority', notIn: ['urgent'] },
    ]) {
      expect(
        visibleForRecord([{ label: 'X', visibleWhen }] as never, { id: 1 }, true)
      ).toHaveLength(0)
    }
  })

  test('an action the server does not judge is read against the record, as before', () => {
    expect(visibleForRecord([reopen] as never, { id: 1, status: 'closed' }, true)).toHaveLength(1)
    expect(visibleForRecord([reopen] as never, { id: 1, status: 'open' }, true)).toHaveLength(0)
  })

  test('nothing conditioned is offered before the record has loaded', () => {
    expect(visibleForRecord([escalate, reopen] as never, {}, false)).toHaveLength(0)
  })
})
