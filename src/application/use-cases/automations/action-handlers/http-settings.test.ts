/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { decodeDispatchedAction } from './decoded-handler'
import { HttpGetSettings, HttpPostSettings, HttpRequestSettings } from './http-settings'

const decodeGet = decodeDispatchedAction(HttpGetSettings)
const decodePost = decodeDispatchedAction(HttpPostSettings)
const decodeRequest = decodeDispatchedAction(HttpRequestSettings)

/** What a code step's `context.actions.http.<operator>(props)` dispatches. */
const scripted = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `inline:http.${operator}`,
  type: 'http',
  operator,
  props,
})

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

describe('http/* settings decoded where the action is dispatched', () => {
  test('an out-of-range timeout is refused, naming the setting and its window', () => {
    const error = refusalOf(decodeGet(scripted('get', { url: 'https://x.test', timeout: 200 })))
    expect(error).toStartWith('http.get refused: `timeout`')
    expect(error).toContain('between 1000 and 120000')
  })

  test('a timeout given as text is refused rather than read as a number', () => {
    const error = refusalOf(decodeGet(scripted('get', { url: 'https://x.test', timeout: '5000' })))
    expect(error).toStartWith('http.get refused: `timeout`')
  })

  test('a refusal is never retried and never echoes the value given', () => {
    const result = decodePost(scripted('post', { url: 'https://x.test', timeout: 'sk-live-123' }))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.retryable).toBe(false)
      expect(result.failure.error).not.toContain('sk-live-123')
    }
  })

  test('a missing url and a GET body are refused', () => {
    expect(refusalOf(decodeGet(scripted('get', { timeout: 5000 })))).toContain('`url`')
    expect(refusalOf(decodeGet(scripted('get', { url: 'https://x.test', body: 'x' })))).toContain(
      '`body`'
    )
  })

  test('the window itself, a filled-in numeric header and a whole query object are accepted', () => {
    const result = decodeGet(
      scripted('get', {
        url: 'https://x.test',
        timeout: 120_000,
        headers: { 'X-Record': 7 },
        query: { page: 2, filter: { nested: true } },
      })
    )
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isSuccess(result)) {
      expect(result.success.name).toBe('inline:http.get')
      expect(result.success.props.timeout).toBe(120_000)
      expect(result.success.props.headers).toEqual({ 'X-Record': 7 })
    }
  })

  test('http/request takes any method a template filled in, and a list body', () => {
    const result = decodeRequest(
      scripted('request', { url: 'https://x.test', method: 'purge', body: [1, 2] })
    )
    expect(Result.isSuccess(result)).toBe(true)
  })

  test('an undeclared contentType shorthand is refused', () => {
    expect(
      refusalOf(decodePost(scripted('post', { url: 'https://x.test', contentType: 'yaml' })))
    ).toContain('`contentType`')
  })
})
