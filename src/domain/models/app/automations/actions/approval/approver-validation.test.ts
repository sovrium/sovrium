/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GroupNameSchema } from '@/domain/models/app/auth/groups'
import { RoleNameSchema } from '@/domain/models/app/auth/roles'
import {
  approverAddresses,
  ERASED_APPROVER,
  isNamedApprover,
  isPersistedApprover,
  releasesAnyApproval,
  requestAsks,
  pinApprovers,
  toApproverAccounts,
  toApproverList,
  withErasedApprovers,
} from './approver-validation'

const noCustomRoles = {}
const withTopRole = {
  auth: {
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'intern', level: 10 },
    ],
  },
}

describe('toApproverList', () => {
  test('keeps an array of strings', () => {
    expect(toApproverList(['alice@x.test', 'finance'])).toEqual(['alice@x.test', 'finance'])
  })

  test('reads null, undefined and the literal as all-admins', () => {
    expect(toApproverList(null)).toBe('all-admins')
    expect(toApproverList(undefined)).toBe('all-admins')
    expect(toApproverList('all-admins')).toBe('all-admins')
  })

  test('drops non-string members, and an array with none left reads as all-admins', () => {
    expect(toApproverList(['a@x.test', 3, null])).toEqual(['a@x.test'])
    expect(toApproverList([1, 2])).toBe('all-admins')
    expect(toApproverList([])).toBe('all-admins')
  })
})

describe('isNamedApprover', () => {
  test('all-admins admits the built-in admin and refuses a member', () => {
    expect(isNamedApprover('all-admins', { role: 'admin' }, noCustomRoles)).toBe(true)
    expect(isNamedApprover('all-admins', { role: 'member' }, noCustomRoles)).toBe(false)
  })

  test('all-admins admits a custom top role', () => {
    expect(isNamedApprover('all-admins', { role: 'engineer' }, withTopRole)).toBe(true)
    expect(isNamedApprover('all-admins', { role: 'intern' }, withTopRole)).toBe(false)
  })

  test('omitted approvers mean all-admins', () => {
    expect(isNamedApprover(undefined, { role: 'admin' }, noCustomRoles)).toBe(true)
    expect(isNamedApprover(null, { role: 'member' }, noCustomRoles)).toBe(false)
  })

  test('an address a request never pinned names nobody, not even the account holding it now', () => {
    expect(
      isNamedApprover(['ALICE@Expenses.test'], { userId: 'u-alice', role: 'member' }, noCustomRoles)
    ).toBe(false)
    expect(
      isNamedApprover(['ALICE@Expenses.test', 'admin'], { role: 'admin' }, noCustomRoles)
    ).toBe(true)
  })

  test('a list entry matches the role exactly', () => {
    expect(isNamedApprover(['finance'], { role: 'finance' }, noCustomRoles)).toBe(true)
    expect(isNamedApprover(['finance'], { role: 'member' }, noCustomRoles)).toBe(false)
  })

  test('a list does not admit an admin it does not name', () => {
    expect(isNamedApprover(['alice@x.test'], { role: 'admin' }, noCustomRoles)).toBe(false)
  })

  test('an empty entry names nobody', () => {
    expect(isNamedApprover([''], { role: 'member' }, noCustomRoles)).toBe(false)
  })
})

describe('pinned approvers', () => {
  const pinned = pinApprovers(
    ['Alice@Example.test', 'finance', 'ghost@example.test'],
    new Map([['alice@example.test', 'u-alice']])
  )

  test('pins each address the lookup found, lowercased, and drops the rest', () => {
    expect(pinned.accounts).toEqual({ 'alice@example.test': 'u-alice' })
    expect(approverAddresses(['A@x.test', 'finance'])).toEqual(['a@x.test'])
  })

  test('a pinned request reads back its list and its accounts', () => {
    expect(toApproverList(pinned)).toEqual(['Alice@Example.test', 'finance', 'ghost@example.test'])
    expect(toApproverAccounts(pinned)).toEqual({ 'alice@example.test': 'u-alice' })
    expect(toApproverAccounts(['a@x.test'])).toBeUndefined()
  })

  test('an address names the account that held it, not a later one with the same email', () => {
    const list = toApproverList(pinned)
    const accounts = toApproverAccounts(pinned)
    const holder = { userId: 'u-alice', role: 'member' }
    const newcomer = { userId: 'u-new', role: 'member' }
    expect(isNamedApprover(list, holder, noCustomRoles, accounts)).toBe(true)
    expect(isNamedApprover(list, newcomer, noCustomRoles, accounts)).toBe(false)
  })

  test('an address nobody held names nobody; roles still match', () => {
    const list = toApproverList(pinned)
    const accounts = toApproverAccounts(pinned)
    const ghost = { userId: 'u-ghost', role: 'member' }
    const financier = { userId: 'u-f', role: 'finance' }
    expect(isNamedApprover(list, ghost, noCustomRoles, accounts)).toBe(false)
    expect(isNamedApprover(list, financier, noCustomRoles, accounts)).toBe(true)
  })
})

describe('requestAsks', () => {
  const admin = { userId: 'u-a', role: 'admin' }

  test('asks an admin named by her role, by her account or among all admins', () => {
    expect(requestAsks('all-admins', admin, noCustomRoles)).toBe(true)
    expect(requestAsks(['admin'], admin, noCustomRoles)).toBe(true)
    const pinned = pinApprovers(['ada@x.test'], new Map([['ada@x.test', 'u-a']]))
    expect(requestAsks(pinned, admin, noCustomRoles)).toBe(true)
  })

  test('does not ask an admin a request naming somebody else', () => {
    expect(requestAsks(['alice@x.test'], admin, noCustomRoles)).toBe(false)
    expect(requestAsks(['member'], admin, noCustomRoles)).toBe(false)
  })
})

describe('isPersistedApprover', () => {
  test('an admin-tier caller resolves a request that names nobody who can still answer it', () => {
    const legacy = ['alice@x.test']
    expect(isPersistedApprover(legacy, { userId: 'u-carol', role: 'admin' }, noCustomRoles)).toBe(
      true
    )
    expect(isPersistedApprover(legacy, { userId: 'u-eng', role: 'engineer' }, withTopRole)).toBe(
      true
    )
  })

  test('a read-only operator role is not an admin, with all-admins or a list', () => {
    for (const role of ['admin-viewer', 'admin-editor', 'operator']) {
      const caller = { userId: 'u-op', role }
      expect(isPersistedApprover('all-admins', caller, noCustomRoles)).toBe(false)
      expect(isPersistedApprover(['alice@x.test'], caller, noCustomRoles)).toBe(false)
    }
  })

  test('a custom role mapped to a read-only dashboard tier is not an admin', () => {
    const tiered = {
      auth: {
        roles: [
          { name: 'auditor', level: 40, dashboardTier: 'admin-viewer' as const },
          { name: 'steward', level: 60, dashboardTier: 'admin-editor' as const },
        ],
      },
    }
    for (const role of ['auditor', 'steward']) {
      expect(isPersistedApprover('all-admins', { userId: 'u-op', role }, tiered)).toBe(false)
    }
    // The built-in admin still resolves in the same app.
    expect(isPersistedApprover('all-admins', { userId: 'u-a', role: 'admin' }, tiered)).toBe(true)
  })

  test('an admin held for a passkey answers the requests that ask her, and no other', () => {
    const held = { userId: 'u-adele', role: 'admin', heldForPasskey: true }
    const naming = { list: ['adele@x.test'], accounts: { 'adele@x.test': 'u-adele' } }
    expect(isPersistedApprover('all-admins', held, noCustomRoles)).toBe(true)
    expect(isPersistedApprover(['admin'], held, noCustomRoles)).toBe(true)
    expect(isPersistedApprover(naming, held, noCustomRoles)).toBe(true)
    expect(isPersistedApprover(['alice@x.test'], held, noCustomRoles)).toBe(false)
    expect(releasesAnyApproval(held, noCustomRoles)).toBe(false)
    expect(releasesAnyApproval({ ...held, heldForPasskey: false }, noCustomRoles)).toBe(true)
  })

  test('an operator role the list names by role still approves', () => {
    expect(
      isPersistedApprover(['admin-viewer'], { userId: 'u-op', role: 'admin-viewer' }, noCustomRoles)
    ).toBe(true)
  })

  test('a member the request does not name stays refused', () => {
    expect(
      isPersistedApprover(['alice@x.test'], { userId: 'u-bob', role: 'member' }, noCustomRoles)
    ).toBe(false)
  })
})

describe('withErasedApprovers', () => {
  const MIA = 'mia@desk.example'
  const isMia = (address: string, account: string | undefined) =>
    account === undefined ? address === MIA : account === 'mia'

  test('puts the words in place of her address, and drops the account it was pinned to', () => {
    expect(
      withErasedApprovers(
        {
          list: ['Mia@Desk.example', 'finance', 'noah@desk.example'],
          accounts: { [MIA]: 'mia', 'noah@desk.example': 'noah' },
        },
        isMia
      )
    ).toEqual({
      list: [ERASED_APPROVER, 'finance', 'noah@desk.example'],
      accounts: { 'noah@desk.example': 'noah' },
    })
  })

  test('finds her under an address she has left, by the account it was pinned to', () => {
    expect(
      withErasedApprovers(
        { list: ['old@desk.example'], accounts: { 'old@desk.example': 'mia' } },
        isMia
      )
    ).toEqual({ list: [ERASED_APPROVER], accounts: {} })
  })

  test('leaves an address of hers that somebody else held when the request was raised', () => {
    const others = { list: [MIA], accounts: { [MIA]: 'ines' } }
    expect(withErasedApprovers(others, isMia)).toBe(others)
  })

  test('never empties a list, so it never opens the request to every admin', () => {
    for (const persisted of [
      [MIA],
      [MIA, ` ${MIA} `],
      { list: [MIA], accounts: { [MIA]: 'mia' } },
      { list: [MIA], accounts: {} },
    ]) {
      const kept = toApproverList(withErasedApprovers(persisted, isMia))
      expect(kept).not.toBe('all-admins')
      expect(kept).toHaveLength(toApproverList(persisted).length)
      expect(new Set(kept)).toEqual(new Set([ERASED_APPROVER]))
    }
  })

  test('leaves what holds no list as it is', () => {
    for (const persisted of [null, undefined, 'all-admins', ['finance'], { list: 'x' }])
      expect(withErasedApprovers(persisted, () => true)).toBe(persisted)
  })
})

describe('the words that stand for an erased approver', () => {
  test('can be spelt by no role, no group and no address', () => {
    expect(() => Schema.decodeSync(RoleNameSchema)(ERASED_APPROVER)).toThrow()
    expect(() => Schema.decodeSync(GroupNameSchema)(ERASED_APPROVER)).toThrow()
    expect(approverAddresses([ERASED_APPROVER])).toEqual([])
  })

  test('name nobody, whatever role or pin an account were given', () => {
    const caller = { userId: 'mia', role: ERASED_APPROVER }
    expect(isNamedApprover([ERASED_APPROVER], caller, {}, { [ERASED_APPROVER]: 'mia' })).toBe(false)
    expect(isPersistedApprover([ERASED_APPROVER], { role: 'member' }, {})).toBe(false)
    expect(isPersistedApprover([ERASED_APPROVER], { role: 'admin' }, {})).toBe(true)
  })
})
