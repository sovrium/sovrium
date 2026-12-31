/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  INVITATION_FIELDS,
  INVITATION_PRESS_ATTRIBUTE,
  INVITATION_REFUSAL_ID,
  ORGANIZATION_INVITATION_SCRIPT,
  refusalIdOf,
} from './organization-invitation-script'

describe('ORGANIZATION_INVITATION_SCRIPT', () => {
  test('is one expression a browser parses, and closes no element', () => {
    expect(() =>
      new Bun.Transpiler({ loader: 'js' }).transformSync(ORGANIZATION_INVITATION_SCRIPT)
    ).not.toThrow()
    expect(ORGANIZATION_INVITATION_SCRIPT).not.toContain('</')
  })

  test('finds what the page draws, by the same names', () => {
    const named = [
      INVITATION_PRESS_ATTRIBUTE,
      INVITATION_REFUSAL_ID,
      ...Object.values(INVITATION_FIELDS),
      refusalIdOf(''),
    ]
    expect(named.filter((name) => !ORGANIZATION_INVITATION_SCRIPT.includes(name))).toEqual([])
  })
})

/** Just enough of an element for the script and the pending state it draws. */
const element = (attributes: Readonly<Record<string, string>> = {}) => {
  const held = new Map(Object.entries(attributes))
  const listeners = new Map<string, (event: unknown) => unknown>()
  return {
    childNodes: [],
    textContent: '',
    disabled: true,
    tagName: 'BUTTON',
    ownerDocument: { createElementNS: () => element() },
    getAttribute: (name: string) => held.get(name) ?? null,
    setAttribute: (name: string, value: string) => void held.set(name, value),
    removeAttribute: (name: string) => void held.delete(name),
    append: () => undefined,
    prepend: () => undefined,
    replaceChildren: () => undefined,
    addEventListener: (type: string, listener: (event: unknown) => unknown) =>
      void listeners.set(type, listener),
    fire: (type: string) => listeners.get(type)?.({ preventDefault: () => undefined }),
  }
}

/** Where a press on "Join" leads when the server answers `status` with `body`. */
const pressAnswered = async (status: number, body: object): Promise<string> => {
  const press = { url: '/accept', body: { token: 't' }, goesTo: '/start', failed: 'Not reached' }
  const button = element()
  const refusal = element()
  const form = {
    ...element({ [INVITATION_PRESS_ATTRIBUTE]: JSON.stringify(press) }),
    querySelector: () => button,
  }
  const left: string[] = []
  const run = new Function('document', 'window', 'fetch', ORGANIZATION_INVITATION_SCRIPT)
  run(
    {
      querySelector: () => form,
      getElementById: (id: string) => (id === INVITATION_REFUSAL_ID ? refusal : null),
    },
    {
      location: {
        assign: (address: string) => left.push(address),
        reload: () => left.push('the same page'),
      },
    },
    async () => Response.json(body, { status })
  )
  await form.fire('submit')
  return left[0] ?? refusal.textContent
}

describe('a press on the page of an invitation', () => {
  test('leads where a joining does, for somebody who belongs already too', async () => {
    expect(await pressAnswered(200, { organization: {} })).toBe('/start')
    expect(await pressAnswered(409, { code: 'CONFLICT', reason: 'already-member' })).toBe('/start')
  })

  test('asks the page again when somebody signed out meanwhile, or the invitation ended', async () => {
    expect(await pressAnswered(409, { code: 'CONFLICT' })).toBe('the same page')
    expect(await pressAnswered(401, {})).toBe('the same page')
    expect(await pressAnswered(404, {})).toBe('the same page')
  })

  test('says that it did nothing when the server fails', async () => {
    expect(await pressAnswered(500, {})).toBe('Not reached')
  })
})
