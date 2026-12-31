/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  conversationsWithheldFrom,
  factsShownTo,
  isConversationWithheld,
} from './withheld-conversation-service'

const agents = [
  { name: 'contract-filer', tools: { actions: ['computer.read' as const] } },
  { name: 'front-desk', tools: { actions: ['record.read' as const] } },
  { name: 'greeter' },
]
const guarded = { auth: { passkeys: { requireForAdmin: true } }, agents }
const admin = (signInMethod: string | undefined) => ({ role: 'admin', signInMethod })

describe('conversationsWithheldFrom', () => {
  test('names the agents that reach the files of the server, for an administrator without her passkey', () => {
    expect(conversationsWithheldFrom(admin('email'), guarded)).toEqual({
      agents: ['contract-filer'],
    })
    // An API key says no sign-in method.
    expect(conversationsWithheldFrom(admin(undefined), guarded)).toEqual({
      agents: ['contract-filer'],
    })
  })

  test('withholds nothing from her passkey session, a member, or an app without the requirement', () => {
    expect(conversationsWithheldFrom(admin('passkey'), guarded)).toBeUndefined()
    expect(
      conversationsWithheldFrom({ role: 'member', signInMethod: 'email' }, guarded)
    ).toBeUndefined()
    const offered = { auth: { passkeys: true }, agents }
    expect(conversationsWithheldFrom(admin('email'), offered)).toBeUndefined()
    expect(conversationsWithheldFrom(admin('email'), undefined)).toBeUndefined()
  })
})

describe('isConversationWithheld', () => {
  const withheld = { agents: ['contract-filer'] }
  const read = { name: 'computer.read' }

  test('withholds a talk with such an agent, whatever was called in it', () => {
    expect(isConversationWithheld(withheld, { agentName: 'contract-filer', calls: [] })).toBe(true)
  })

  test('withholds a talk where a file tool ran, once its agent lost the tool or left the app', () => {
    expect(isConversationWithheld(withheld, { agentName: 'greeter', calls: [read] })).toBe(true)
    expect(isConversationWithheld({ agents: [] }, { agentName: null, calls: [read] })).toBe(true)
  })

  test('leaves every other talk, and every talk when nothing is withheld', () => {
    const calls = [{ name: 'record.read' }]
    expect(isConversationWithheld(withheld, { agentName: 'front-desk', calls })).toBe(false)
    expect(isConversationWithheld(withheld, { agentName: null, calls: [] })).toBe(false)
    expect(isConversationWithheld(undefined, { agentName: 'contract-filer', calls: [read] })).toBe(
      false
    )
  })
})

describe('factsShownTo', () => {
  const facts = [
    { agentName: 'contract-filer', fact: 'She looks after Maison Lefèvre.' },
    { agentName: 'archivist', fact: 'She asked for the 2024 accounts.' },
    { agentName: 'assistant', fact: 'She has lunch with her team on Fridays.' },
  ]
  const [, , lunch] = facts

  test('leaves out what an agent learned that reads files, or read one in a talk of hers', () => {
    expect(factsShownTo({ agents: ['contract-filer'] }, ['archivist'], facts)).toEqual([lunch!])
  })

  test('shows every fact when nothing is withheld', () => {
    expect(factsShownTo(undefined, ['archivist'], facts)).toBe(facts)
  })
})
