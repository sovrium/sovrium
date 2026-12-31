/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { decodeDispatchedAction } from '../decoded-handler'
import { ConnectionCallSettings } from './connection'

const decodeCall = decodeDispatchedAction(ConnectionCallSettings)

const call = (props: Readonly<Record<string, unknown>>) => ({
  name: 'inline:connection.call',
  type: 'connection',
  operator: 'call',
  props,
})

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

describe('connection/call settings decoded where the action is dispatched', () => {
  test('a page count outside 1-1000 is refused rather than pulled into range', () => {
    const error = refusalOf(
      decodeCall(call({ connection: 'crm', operation: 'list', paginate: 5000 }))
    )
    expect(error).toStartWith('connection.call refused: `paginate`')
  })

  test('a timeout outside 1000-120000 ms is refused rather than pulled into range', () => {
    expect(
      refusalOf(decodeCall(call({ connection: 'crm', operation: 'list', timeout: 10 })))
    ).toStartWith('connection.call refused: `timeout`')
  })

  test('a call naming no operation is refused', () => {
    expect(refusalOf(decodeCall(call({ connection: 'crm' })))).toStartWith(
      'connection.call refused: `operation` — Required'
    )
  })

  test('every page, a page count and any parameter values are accepted', () => {
    const result = decodeCall(
      call({ connection: 'crm', operation: 'list', paginate: 'all', params: { page: { n: 1 } } })
    )
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isSuccess(result)) expect(result.success.props.paginate).toBe('all')
  })
})
