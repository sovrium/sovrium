/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AUTOSAVE_QUEUE_SCRIPT } from './form-runtime-autosave'

type Queue = { readonly request: () => void; readonly stop: () => void }
type QueueFactory = (send: (body: string) => Promise<unknown>, read: () => string) => Queue

/** The queue exactly as the page runs it: the shipped source, evaluated. */
const autosaveQueue = new Function(
  `${AUTOSAVE_QUEUE_SCRIPT}; return autosaveQueue`
)() as QueueFactory

/** A server whose answers the test settles by hand, one request at a time. */
const deferredServer = () => {
  const bodies: string[] = []
  const pending: Array<() => void> = []
  const send = (body: string): Promise<unknown> => {
    bodies.push(body)
    return new Promise((resolve) => pending.push(() => resolve(undefined)))
  }
  const settle = async (): Promise<void> => {
    pending.shift()?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { bodies, send, settle }
}

describe('autosaveQueue', () => {
  test('a change made while a save is in flight is sent once it settles', async () => {
    const server = deferredServer()
    let answers = 'first move'
    const queue = autosaveQueue(server.send, () => answers)
    queue.request()
    await new Promise((resolve) => setTimeout(resolve, 0))
    answers = 'second move'
    queue.request()
    expect(server.bodies).toEqual(['first move'])
    await server.settle()
    expect(server.bodies).toEqual(['first move', 'second move'])
    await server.settle()
    expect(server.bodies).toEqual(['first move', 'second move'])
  })

  test('a change that fires no event during the flight is still sent', async () => {
    const server = deferredServer()
    let answers = 'a'
    const queue = autosaveQueue(server.send, () => answers)
    queue.request()
    await new Promise((resolve) => setTimeout(resolve, 0))
    answers = 'b'
    await server.settle()
    expect(server.bodies).toEqual(['a', 'b'])
  })

  test('nothing changed: nothing is sent again; stopped: nothing is sent at all', async () => {
    const server = deferredServer()
    const queue = autosaveQueue(server.send, () => 'same')
    queue.request()
    await new Promise((resolve) => setTimeout(resolve, 0))
    queue.request()
    await server.settle()
    expect(server.bodies).toEqual(['same'])
    queue.stop()
    queue.request()
    expect(server.bodies).toEqual(['same'])
  })
})
