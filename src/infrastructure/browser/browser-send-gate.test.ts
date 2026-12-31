/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  decideSend,
  holdsTopDocumentSend,
  isExemptGesture,
  isSend,
  type SendRequest,
} from './browser-send-gate'

const post: SendRequest = { method: 'POST', resourceType: 'Fetch', continuesReleased: false }
const inGesture = { exempt: false }

describe('the submission gate', () => {
  test('GET, HEAD and the CORS preflight are never sends', () => {
    expect(isSend({ method: 'GET', resourceType: 'Document' })).toBe(false)
    expect(isSend({ method: 'head', resourceType: 'XHR' })).toBe(false)
    expect(isSend({ method: 'OPTIONS', resourceType: 'Preflight' })).toBe(false)
    expect(isSend({ method: 'OPTIONS', resourceType: 'Fetch' })).toBe(true)
    expect(isSend({ method: 'PUT', resourceType: 'XHR' })).toBe(true)
  })

  test('nothing is gated without approve or refuse', () => {
    expect(decideSend(post, { gate: undefined, gesture: undefined })).toEqual({ kind: 'flow' })
    expect(decideSend(post, { gate: 'allow', gesture: undefined })).toEqual({ kind: 'flow' })
  })

  test('a send outside a gesture is refused, never held', () => {
    expect(decideSend(post, { gate: 'approve', gesture: undefined })).toEqual({
      kind: 'refuse',
      reason: 'background',
    })
  })

  test('a beacon is refused even inside a gesture', () => {
    const beacon = { ...post, resourceType: 'Ping' }
    expect(decideSend(beacon, { gate: 'approve', gesture: inGesture })).toEqual({
      kind: 'refuse',
      reason: 'beacon',
    })
  })

  test('a gesture send is held under approve and refused under refuse', () => {
    expect(decideSend(post, { gate: 'approve', gesture: inGesture })).toEqual({ kind: 'hold' })
    expect(decideSend(post, { gate: 'refuse', gesture: inGesture })).toEqual({
      kind: 'refuse',
      reason: 'gesture',
    })
  })

  test('an exempt gesture flows under approve, never under refuse', () => {
    const exempt = { exempt: true }
    expect(decideSend(post, { gate: 'approve', gesture: exempt })).toEqual({ kind: 'flow' })
    expect(decideSend(post, { gate: 'refuse', gesture: exempt }).kind).toBe('refuse')
  })

  test('a redirect continuing a released request follows its release', () => {
    const redirected = { ...post, continuesReleased: true }
    expect(decideSend(redirected, { gate: 'approve', gesture: undefined })).toEqual({
      kind: 'flow',
    })
  })

  test('a gesture is exempt only when every typed value was a credential, and one was', () => {
    expect(isExemptGesture({ secret: 2, plain: 0 })).toBe(true)
    expect(isExemptGesture({ secret: 2, plain: 1 })).toBe(false)
    expect(isExemptGesture({ secret: 0, plain: 0 })).toBe(false)
  })

  test('only a held top-frame send leaves the page unable to run a script', () => {
    expect(holdsTopDocumentSend({ held: [] })).toBe(false)
    expect(holdsTopDocumentSend({ held: [{ topDocument: false }] })).toBe(false)
    expect(holdsTopDocumentSend({ held: [{ topDocument: false }, { topDocument: true }] })).toBe(
      true
    )
  })
})
