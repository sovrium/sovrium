/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isAdministratorAct,
  isAdministratorActRefused,
  isAgentClosedTo,
  isApprovalForSomeoneElse,
  NOBODY_BEHIND,
} from './administrator-act-validation'
import type { Agent } from './agent'

const GUARDED = { auth: { passkeys: { requireForAdmin: true } } }
const OFFERED = { auth: { passkeys: true } }

const person = (role: string, signInMethod?: string) => ({ role, signInMethod })
const asking = (role: string, signInMethod?: string) => ({
  caller: { role, signInMethod, signedOut: false },
  setGoingBy: undefined,
})
const lettingOn = (role: string, signInMethod?: string) => ({
  caller: undefined,
  setGoingBy: person(role, signInMethod),
})

const agentWith = (...actions: string[]) => ({ tools: { actions } }) as unknown as Agent
const FILER = agentWith('record.read', 'computer.read')
const CLERK = agentWith('record.create', 'auth.createUser')

const held = (action: string, agent: Agent | undefined, signInMethod?: string, role = 'admin') =>
  isApprovalForSomeoneElse({ action, agent }, person(role, signInMethod), GUARDED)

describe('isAdministratorAct', () => {
  test('is every action on an account and every action on the computer, and no other', () => {
    expect(isAdministratorAct('auth.assignRole')).toBe(true)
    expect(isAdministratorAct('computer.read')).toBe(true)
    expect(isAdministratorAct('record.delete')).toBe(false)
    expect(isAdministratorAct('email.send')).toBe(false)
  })
})

describe('isAdministratorActRefused', () => {
  for (const act of ['auth.createUser', 'computer.read']) {
    test(`${act} is refused to whoever does not administer the app here`, () => {
      expect(isAdministratorActRefused(act, asking('member', 'passkey'), GUARDED)).toBe(true)
      expect(isAdministratorActRefused(act, asking('admin'), GUARDED)).toBe(true)
      expect(isAdministratorActRefused(act, asking('admin', 'passkey'), GUARDED)).toBe(false)
      expect(isAdministratorActRefused(act, asking('admin', 'desktop'), GUARDED)).toBe(false)
      expect(isAdministratorActRefused(act, asking('admin'), OFFERED)).toBe(false)
    })

    test(`${act} is refused when an administrator lets it go on without her passkey`, () => {
      expect(isAdministratorActRefused(act, lettingOn('admin'), GUARDED)).toBe(true)
      expect(isAdministratorActRefused(act, lettingOn('admin', 'passkey'), GUARDED)).toBe(false)
      expect(isAdministratorActRefused(act, lettingOn('admin'), OFFERED)).toBe(false)
      expect(isAdministratorActRefused(act, lettingOn('member'), GUARDED)).toBe(false)
    })
  }

  test('both people behind a call are judged', () => {
    const both = { ...asking('admin', 'passkey'), setGoingBy: person('admin') }
    expect(isAdministratorActRefused('auth.banUser', both, GUARDED)).toBe(true)
  })

  test('a visitor is refused, and a call nobody stands behind is its author’s', () => {
    const visitor = { caller: { ...person(''), signedOut: true }, setGoingBy: undefined }
    expect(isAdministratorActRefused('auth.banUser', visitor, undefined)).toBe(true)
    expect(isAdministratorActRefused('auth.banUser', NOBODY_BEHIND, GUARDED)).toBe(false)
  })

  test('any other action is left to the other gates', () => {
    expect(isAdministratorActRefused('record.create', asking('member'), GUARDED)).toBe(false)
    expect(isAdministratorActRefused('email.send', lettingOn('admin'), GUARDED)).toBe(false)
  })
})

describe('isAgentClosedTo', () => {
  test('an agent reaching the computer is closed to an administrator without her passkey', () => {
    expect(isAgentClosedTo(FILER, person('admin'), GUARDED)).toBe(true)
    expect(isAgentClosedTo(FILER, person('admin', 'passkey'), GUARDED)).toBe(false)
    expect(isAgentClosedTo(FILER, person('admin'), OFFERED)).toBe(false)
  })

  test('any other agent is not', () => {
    expect(isAgentClosedTo(CLERK, person('admin'), GUARDED)).toBe(false)
    expect(isAgentClosedTo({ tools: undefined }, person('member'), GUARDED)).toBe(false)
    expect(isAgentClosedTo(undefined, person('member'), GUARDED)).toBe(false)
  })
})

/** Whether approving `action`, asked of the clerk's agent, is for somebody else than `role`. */
const offered = (action: string, role: string, signInMethod?: string) =>
  isApprovalForSomeoneElse({ action, agent: CLERK }, person(role, signInMethod), OFFERED)

describe('isApprovalForSomeoneElse', () => {
  test('keeps a call on an account for an administrator, whichever agent raised it', () => {
    for (const act of ['auth.createUser', 'auth.assignRole', 'auth.banUser', 'auth.unbanUser']) {
      expect(offered(act, 'member')).toBe(true)
      expect(offered(act, 'admin')).toBe(false)
    }
    expect(
      isApprovalForSomeoneElse(
        { action: 'auth.banUser', agent: undefined },
        person('member'),
        undefined
      )
    ).toBe(true)
  })

  test('keeps an action of the family nobody declared yet for an administrator too', () => {
    expect(offered('auth.somethingNew', 'member')).toBe(true)
  })

  test('takes the highest role of the app for an administrator, and no role under it', () => {
    const roles = {
      auth: {
        roles: [
          { name: 'owner', level: 100 },
          { name: 'lead', level: 60 },
        ],
      },
    }
    const approves = (role: string) =>
      !isApprovalForSomeoneElse({ action: 'auth.banUser', agent: CLERK }, person(role), roles)
    expect(approves('owner')).toBe(true)
    expect(approves('lead')).toBe(false)
  })

  test('asks her passkey too where the app requires one', () => {
    expect(held('auth.createUser', CLERK)).toBe(true)
    expect(held('auth.createUser', undefined)).toBe(true)
    expect(held('auth.createUser', CLERK, 'passkey')).toBe(false)
    expect(held('auth.createUser', CLERK, 'passkey', 'member')).toBe(true)
  })

  test('holds every call of an agent reaching the computer for her passkey, and no other call', () => {
    expect(held('record.create', FILER)).toBe(true)
    expect(held('record.create', CLERK)).toBe(false)
    expect(held('record.create', FILER, undefined, 'member')).toBe(false)
    expect(offered('record.create', 'member')).toBe(false)
  })
})
