/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { holdPressGroup, sendInGroup } from './press-group'
import type { FetchActionResult } from './fetch-action-effects'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/** Just enough of a button and of the element around it: no DOM library ships with the runner. */
class FakeButton {
  readonly attributes = new Map<string, string>()
  setAttribute = (name: string, value: string) => this.attributes.set(name, value)
  removeAttribute = (name: string) => this.attributes.delete(name)
  get disabled() {
    return this.attributes.get('aria-disabled') === 'true'
  }
}

/** A group of three, the first pressed: pending, so it says already that it takes no press. */
const pressed = () => {
  const buttons = [new FakeButton(), new FakeButton(), new FakeButton()] as const
  buttons[0].setAttribute('aria-disabled', 'true')
  const group = {
    querySelectorAll: () => buttons.filter(({ attributes }) => !attributes.has('aria-disabled')),
  } as unknown as Element
  return { group, others: () => buttons.slice(1).map(({ disabled }) => disabled), buttons }
}

const shown: Array<() => void> = []
const place = { text: '', replaceChildren: (text: string) => void (place.text = text) }
const before = (['window', 'document'] as const).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { addEventListener: (_event: string, run: () => void) => shown.push(run) },
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { getElementById: (id: string) => (id === 'said' ? place : null) },
  })
})

afterAll(() => {
  before.forEach(([name, descriptor]) => {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, descriptor)
  })
})

beforeEach(() => void (place.text = 'Try again.'))

describe('holdPressGroup', () => {
  test('says of the others that they take no press, and gives them back', () => {
    const { group, others, buttons } = pressed()
    const giveBack = holdPressGroup(group)
    expect(others()).toEqual([true, true])
    giveBack()
    expect(others()).toEqual([false, false])
    expect(buttons[0].disabled).toBe(true)
  })

  test('leaves a button that already took no press as it was', () => {
    const { group, others, buttons } = pressed()
    buttons[1].setAttribute('aria-disabled', 'true')
    holdPressGroup(group)()
    expect(others()).toEqual([true, false])
  })

  test('gives them back when the page is shown again', () => {
    const { group, others } = pressed()
    holdPressGroup(group)
    shown.at(-1)?.()
    expect(others()).toEqual([false, false])
  })
})

const GONE = 'A$response.message is no longer open to you.'

const configOf = (words: object) =>
  ({
    type: 'fetch',
    url: '/api/x',
    onError: { status: { target: 'said', message: 'Try again.', ...words } },
  }) as unknown as FetchAction

const answer = (status: number): FetchActionResult => ({
  ok: status === 200,
  status,
  body: { message: 'no' },
})

const send = (group: Element, status: number, words: object = { gone: GONE }) =>
  sendInGroup(
    group,
    configOf(words),
    (sent) => sent?.ok === true,
    async () => answer(status)
  )

describe('sendInGroup', () => {
  test('holds the others while the request is open, and gives them back when it is refused', async () => {
    const { group, others } = pressed()
    const refused = send(group, 500)
    expect(others()).toEqual([true, true])
    expect(await refused).toEqual(answer(500))
    expect(others()).toEqual([false, false])
  })

  test('gives them back when the request fails', async () => {
    const { group, others } = pressed()
    const failing = sendInGroup(
      group,
      configOf({}),
      () => true,
      () => Promise.reject(new Error('offline'))
    )
    await expect(failing).rejects.toThrow('offline')
    expect(others()).toEqual([false, false])
  })

  test('keeps them held while the page is being left', async () => {
    const { group, others } = pressed()
    await send(group, 200)
    expect(others()).toEqual([true, true])
  })

  test('says the words an engine page set for a 404, written as they are', async () => {
    await send(pressed().group, 404)
    expect(place.text).toBe(GONE)
  })

  test('leaves the message of every other failure, and of a 404 no words were set for', async () => {
    await send(pressed().group, 500)
    await send(pressed().group, 0)
    await send(pressed().group, 404, {})
    expect(place.text).toBe('Try again.')
  })
})
