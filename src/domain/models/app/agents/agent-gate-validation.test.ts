/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  agentToolRefusal,
  isActionRefusedToCaller,
  isCallerDeniedAgentAction,
  isHeldAlone,
  isPersonHeldSideEffect,
  isRecordAction,
  mayApproveOwnRequest,
  mayReadHeldCall,
  requiresApproval,
  requiresApprovalAnsweringPerson,
  waitsForHuman,
  resolveAgentLimits,
  roleActionCeiling,
  ungrantedComputerFolder,
} from './agent-gate-validation'
import { toolCallTable } from './agent-turn-service'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'

const inChat = (action: string) => ({ action, originKind: 'chat' })

const agent = (overrides: Partial<Agent> = {}): Agent =>
  ({
    name: 'followup-agent',
    role: 'member',
    systemPrompt: 'You follow up.',
    tools: { tables: ['tasks'], actions: ['record.create', 'email.send'] },
    ...overrides,
  }) as Agent

const app = {
  name: 'crm',
  tables: [{ id: 1, name: 'tasks', fields: [], permissions: { create: ['admin'] } }],
} as unknown as App

describe('requiresApproval', () => {
  test('holds every action under mode all, the listed ones under selective, none by default', () => {
    expect(requiresApproval(agent({ approval: { mode: 'all' } } as Partial<Agent>), 'x')).toBe(true)
    const selective = agent({
      approval: { mode: 'selective', required: ['email.send'] },
    } as Partial<Agent>)
    expect(requiresApproval(selective, 'email.send')).toBe(true)
    expect(requiresApproval(selective, 'record.create')).toBe(false)
    expect(requiresApproval(agent(), 'email.send')).toBe(false)
  })

  test('always holds a change to the computer, alone, whatever the mode', () => {
    const none = agent({ approval: { mode: 'none' } } as Partial<Agent>)
    for (const action of [
      'computer.write',
      'computer.move',
      'computer.copy',
      'computer.open',
      'computer.clipboard',
    ]) {
      expect(requiresApproval(none, action), action).toBe(true)
      expect(isHeldAlone(action), action).toBe(true)
    }
    for (const action of [
      'computer.list',
      'computer.read',
      'computer.search',
      'computer.notify',
      'email.send',
    ]) {
      expect(requiresApproval(none, action), action).toBe(false)
      expect(isHeldAlone(action), action).toBe(false)
    }
  })
})

describe('ungrantedComputerFolder', () => {
  const filer = agent({
    tools: { actions: ['computer.move'], computer: { folders: ['contracts', 'contracts-filed'] } },
  } as Partial<Agent>)

  test('names the first folder or destination folder outside the grant', () => {
    expect(ungrantedComputerFolder(filer, 'computer.read', { folder: 'bank' })).toBe('bank')
    expect(
      ungrantedComputerFolder(filer, 'computer.move', { folder: 'contracts', toFolder: 'payroll' })
    ).toBe('payroll')
  })

  test('names nothing for granted folders, or a call that is not a computer tool', () => {
    expect(
      ungrantedComputerFolder(filer, 'computer.move', {
        folder: 'contracts',
        toFolder: 'contracts-filed',
      })
    ).toBeUndefined()
    expect(ungrantedComputerFolder(filer, 'record.read', { folder: 'bank' })).toBeUndefined()
  })

  test('refuses a folder written as anything but text, which the step would read as its text', () => {
    expect(ungrantedComputerFolder(filer, 'computer.read', { folder: ['payroll'] })).toBe(
      '["payroll"]'
    )
    expect(
      ungrantedComputerFolder(filer, 'computer.move', { folder: 'contracts', toFolder: ['bank'] })
    ).toBe('["bank"]')
    expect(ungrantedComputerFolder(filer, 'computer.list', { folder: 7 })).toBe('7')
  })
})

describe('agentToolRefusal', () => {
  test('refuses an action or a table outside the allowlist', () => {
    expect(agentToolRefusal(agent(), { action: 'record.delete', table: 'tasks' }, app)).toBe(
      'action-not-allowed'
    )
    expect(agentToolRefusal(agent(), { action: 'email.send', table: 'leads' }, app)).toBe(
      'table-not-allowed'
    )
    expect(
      agentToolRefusal(agent({ tools: undefined }), { action: 'email.send', table: undefined }, app)
    ).toBe('action-not-allowed')
  })

  test('refuses an allowlisted action its role may not take, and admits one it may', () => {
    expect(agentToolRefusal(agent(), { action: 'record.create', table: 'tasks' }, app)).toBe(
      'role-denied'
    )
    expect(
      agentToolRefusal(agent({ role: 'admin' }), { action: 'record.create', table: 'tasks' }, app)
    ).toBeUndefined()
    expect(
      agentToolRefusal(agent(), { action: 'email.send', table: undefined }, app)
    ).toBeUndefined()
  })

  test('refuses a table named as anything but text, on its own and answering a person', () => {
    const reader = agent({ role: 'admin', tools: { tables: ['tasks'], actions: ['record.read'] } })
    const withLedger = {
      ...app,
      tables: [...(app.tables ?? []), { id: 2, name: 'ledger', fields: [] }],
    } as unknown as App
    for (const table of [['ledger'], 7, { name: 'ledger' }, true]) {
      const named = toolCallTable({ table, id: '1' })
      expect(agentToolRefusal(reader, { action: 'record.read', table: named }, withLedger)).toBe(
        'table-not-allowed'
      )
      expect(
        isCallerDeniedAgentAction(
          {
            action: 'record.read',
            table: named,
            caller: {
              role: 'admin',
              effectiveRoles: ['admin'],
              signedOut: false,
              signInMethod: undefined,
            },
          },
          withLedger
        )
      ).toBe(true)
    }
    expect(
      agentToolRefusal(reader, { action: 'record.read', table: toolCallTable({}) }, withLedger)
    ).toBeUndefined()
  })
})

describe('limits', () => {
  test('fills undeclared limits with the defaults', () => {
    expect(resolveAgentLimits({ maxActionsPerMinute: 2 })).toEqual({
      maxActionsPerMinute: 2,
      maxTokensPerDay: 200_000,
      maxConcurrentTasks: 5,
    })
  })

  test('scales the action ceiling with the role', () => {
    expect(roleActionCeiling('admin')).toBe(60)
    expect(roleActionCeiling('member')).toBe(30)
    expect(roleActionCeiling('auditor')).toBe(10)
  })
})

const member = (effectiveRoles: readonly string[]) => ({
  role: 'member',
  effectiveRoles,
  signedOut: false,
  signInMethod: undefined,
})

describe('isCallerDeniedAgentAction', () => {
  const ledger = {
    name: 'ledger',
    auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'finance' }] },
    tables: [
      {
        id: 1,
        name: 'payroll',
        fields: [],
        permissions: { read: 'all', update: ['admin'] },
      },
      {
        id: 2,
        name: 'invoices',
        fields: [],
        permissions: { read: 'all', update: ['group:finance'] },
      },
    ],
  } as unknown as App
  const denied = (action: string, table: string | undefined, caller = member(['member'])) =>
    isCallerDeniedAgentAction({ action, table, caller }, ledger)

  test('a record write passes only where the records API lets the caller make it herself', () => {
    expect(denied('record.update', 'payroll')).toBe(true)
    expect(denied('record.update', 'invoices')).toBe(true)
    expect(denied('record.update', 'invoices', member(['member', 'group:finance']))).toBe(false)
    expect(denied('record.read', 'payroll')).toBe(false)
  })

  test('an auth action needs an admin-equivalent caller', () => {
    expect(denied('auth.assignRole', undefined)).toBe(true)
    expect(
      denied('auth.assignRole', undefined, {
        role: 'admin',
        effectiveRoles: ['admin'],
        signedOut: false,
        signInMethod: undefined,
      })
    ).toBe(false)
  })

  test('a visitor signed in to nothing makes no record or auth action through an agent', () => {
    const visitor = { role: '', effectiveRoles: [''], signedOut: true, signInMethod: undefined }
    expect(denied('record.read', 'payroll', visitor)).toBe(true)
    expect(denied('auth.banUser', undefined, visitor)).toBe(true)
    expect(denied('email.send', undefined, visitor)).toBe(false)
  })
})

describe('answering a person', () => {
  const admin = {
    role: 'admin',
    effectiveRoles: ['admin'],
    signedOut: false,
    signInMethod: undefined,
  }

  test('code never runs for anyone who chats, admins included', () => {
    expect(isActionRefusedToCaller('code.runTypescript')).toBe(true)
    expect(isActionRefusedToCaller('record.read')).toBe(false)
    expect(
      isCallerDeniedAgentAction(
        { action: 'code.runTypescript', table: undefined, caller: admin },
        app
      )
    ).toBe(true)
  })

  test('mail, web requests and file writes always wait for a human', () => {
    const open = agent({ approval: { mode: 'none' } } as Partial<Agent>)
    for (const action of ['email.send', 'http.request', 'file.upload', 'file.delete']) {
      expect(isPersonHeldSideEffect(action)).toBe(true)
      expect(requiresApprovalAnsweringPerson(open, action)).toBe(true)
    }
    expect(requiresApprovalAnsweringPerson(open, 'file.download')).toBe(false)
    expect(requiresApprovalAnsweringPerson(open, 'state.set')).toBe(false)
  })

  test('record writes ask for confirmation unless approval mode none is declared', () => {
    expect(requiresApprovalAnsweringPerson(agent(), 'record.update')).toBe(true)
    expect(requiresApprovalAnsweringPerson(agent(), 'record.delete')).toBe(true)
    expect(requiresApprovalAnsweringPerson(agent(), 'record.read')).toBe(false)
    const optedOut = agent({ approval: { mode: 'none' } } as Partial<Agent>)
    expect(requiresApprovalAnsweringPerson(optedOut, 'record.create')).toBe(false)
    const timeoutOnly = agent({ approval: { timeout: 60 } } as Partial<Agent>)
    expect(requiresApprovalAnsweringPerson(timeoutOnly, 'record.create')).toBe(true)
  })

  test('away from a person, only the approval rule holds a call', () => {
    expect(waitsForHuman(agent(), 'email.send', false)).toBe(false)
    expect(waitsForHuman(agent(), 'email.send', true)).toBe(true)
    expect(waitsForHuman(agent(), 'record.create', false)).toBe(false)
    expect(waitsForHuman(agent(), 'record.create', true)).toBe(true)
  })

  test('the asker approves her own held side effect only when admin-equivalent', () => {
    expect(mayApproveOwnRequest(inChat('email.send'), false)).toBe(false)
    expect(mayApproveOwnRequest(inChat('email.send'), true)).toBe(true)
    expect(mayApproveOwnRequest(inChat('record.update'), false)).toBe(true)
  })

  test('the asker of an execute request approves it herself only when admin-equivalent', () => {
    const executed = { action: 'record.update', originKind: 'execute' }
    expect(mayApproveOwnRequest(executed, false)).toBe(false)
    expect(mayApproveOwnRequest(executed, true)).toBe(true)
  })

  test('a call held in a chat is read by its asker and by admins only', () => {
    const held = { originKind: 'chat', requestedById: 'nadia' }
    expect(mayReadHeldCall(held, { userId: 'nadia', adminEquivalent: false })).toBe(true)
    expect(mayReadHeldCall(held, { userId: 'owner', adminEquivalent: true })).toBe(true)
    expect(mayReadHeldCall(held, { userId: 'bruno', adminEquivalent: false })).toBe(false)
    expect(mayReadHeldCall(held, { userId: undefined, adminEquivalent: false })).toBe(false)
  })

  test('a call held outside a chat is read by whoever reaches the approvals', () => {
    const executed = { originKind: 'execute', requestedById: 'nadia' }
    expect(mayReadHeldCall(executed, { userId: 'bruno', adminEquivalent: false })).toBe(true)
    expect(
      mayReadHeldCall(
        { originKind: undefined, requestedById: undefined },
        {
          userId: undefined,
          adminEquivalent: false,
        }
      )
    ).toBe(true)
  })
})

describe('agentToolRefusal answering a person', () => {
  const narrow = agent({
    role: 'viewer',
    tools: { tables: ['tasks'], actions: ['email.send'] },
  } as Partial<Agent>)

  test('passes a record action whatever the agent lists or its role allows', () => {
    expect(agentToolRefusal(narrow, { action: 'record.create', table: 'deals' }, app, true)).toBe(
      undefined
    )
    expect(agentToolRefusal(narrow, { action: 'record.create', table: 'deals' }, app)).toBe(
      'action-not-allowed'
    )
  })

  test('still refuses another action the agent does not list', () => {
    expect(agentToolRefusal(narrow, { action: 'http.request', table: undefined }, app, true)).toBe(
      'action-not-allowed'
    )
    expect(agentToolRefusal(narrow, { action: 'email.send', table: undefined }, app, true)).toBe(
      undefined
    )
  })

  test('tells the record actions apart from the others', () => {
    expect(isRecordAction('record.list')).toBe(true)
    expect(isRecordAction('email.send')).toBe(false)
  })
})

describe('isCallerDeniedAgentAction on a table the app does not declare', () => {
  test('refuses the record action, as the records API answers the table unknown', () => {
    const caller = {
      role: 'admin',
      effectiveRoles: ['admin'],
      signedOut: false,
      signInMethod: undefined,
    }
    expect(
      isCallerDeniedAgentAction({ action: 'record.list', table: 'bonuses', caller }, app)
    ).toBe(true)
    expect(isCallerDeniedAgentAction({ action: 'record.list', table: 'tasks', caller }, app)).toBe(
      false
    )
  })
})
