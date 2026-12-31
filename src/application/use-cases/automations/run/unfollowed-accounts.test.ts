/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { accountStepsOf, opensUnfollowedAccounts, pastRunsOf } from './unfollowed-accounts'
import type { App } from '@/domain/models/app'

const open = (password: string) => ({
  name: 'openAccount',
  type: 'auth',
  operator: 'createUser',
  props: { email: '{{trigger.data.email}}', name: 'Léa', password },
})
const script = (name: string, code: string, inputData: unknown = {}) => ({
  name,
  type: 'code',
  operator: 'runTypescript',
  props: { code, inputData },
})
const agent = (name: string) => ({
  name: 'ask',
  type: 'ai',
  operator: 'agent',
  props: { agent: name, prompt: '{{trigger.data.note}}' },
})
const call = (name: string, inputData: unknown) => ({
  name: 'hand',
  type: 'automation',
  operator: 'call',
  props: { name, inputData },
})

const TIDY = 'return { pw: inputData.first }'
const OPENS = 'await context.actions.auth.createUser({ email: inputData.email })'
const loop = (action: unknown) => ({
  name: 'each',
  type: 'loop',
  operator: 'each',
  props: { items: '{{trigger.data.people}}', actions: [action] },
})

const AUTOMATIONS: Readonly<Record<string, readonly unknown[]>> = {
  // Followed: the password is read where the run was sent it, or was never sent.
  sent: [open('{{trigger.data.password}}')],
  'made-up': [script('pick', 'return { pw: crypto.randomUUID() }'), open('{{steps.pick.pw}}')],
  literal: [open('Genet-Marine-47!')],
  server: [open('{{$env.FIRST_PASSWORD}}')],
  item: [loop(open('{{person.secret}}'))],
  'hands-on': [call('called', { first: '{{trigger.data.password}}' })],
  called: [open('{{trigger.input.first}}')],
  prefixed: [open('{{$env.PREFIX}}-spring')],
  // No account at all.
  'plain-template': [script('greet', "await context.actions.ref('greet', {})")],
  'coding-agent': [agent('coder')],
  'plain-script': [script('sum', TIDY, { first: '{{trigger.data.note}}' })],
  'plain-agent': [agent('clerk')],
  'plain-call': [call('plain-script', '{{trigger.data}}')],
  // Not followed.
  renamed: [script('tidy', TIDY, { first: '{{trigger.data.first}}' }), open('{{steps.tidy.pw}}')],
  'renamed-twice': [
    script('tidy', TIDY, { first: '{{trigger.data.first}}' }),
    script('trim', TIDY, { first: '{{steps.tidy.pw}}' }),
    open('{{trim.pw}}'),
  ],
  'by-script': [script('join', OPENS, { email: '{{trigger.data.email}}' })],
  joined: [open('{{trigger.data.city}}-{{trigger.data.year}}')],
  'joined-in-one': [open("{{concat trigger.data.city '-' trigger.data.year}}")],
  'fetched-by-script': [
    script('pick', 'return context.actions.http.get({ url: 1 })'),
    open('{{steps.pick.pw}}'),
  ],
  'by-a-name-worked-out': [script('join', 'await context.actions.ref(inputData.name, {})')],
  'by-script-calling-one': [
    script('join', "await context.actions.automation.call({ name: 'by-script' })"),
  ],
  'by-script-calling-any': [
    script('join', 'await context.actions.automation.call({ name: inputData.next })'),
  ],
  'by-call-of-a-call': [call('by-call', {})],
  'by-script-in-a-loop': [loop(script('join', OPENS))],
  'by-template': [script('join', "await context.actions.ref('newcomer', {})")],
  'by-agent': [agent('registrar')],
  'by-any-agent': [agent('{{trigger.data.agent}}')],
  'by-call': [call('by-script', { a: '{{trigger.data.a}}' })],
  'by-call-renaming': [
    script('tidy', TIDY, { first: '{{trigger.data.first}}' }),
    call('called', { first: '{{steps.tidy.pw}}' }),
  ],
  'by-call-of-everything': [call('called', '{{trigger.data}}')],
  'by-any-call': [call('{{trigger.data.next}}', {})],
  // Cycles end.
  ping: [call('pong', {})],
  pong: [call('ping', {})],
  'template-cycle': [script('again', "await context.actions.ref('again', {})")],
}

const app = {
  name: 'maison',
  agents: [
    { name: 'registrar', tools: { actions: ['auth.createUser'] } },
    { name: 'clerk', tools: { actions: ['record.list'] } },
    { name: 'coder', tools: { actions: ['code.runTypescript'] } },
  ],
  actions: [
    { name: 'newcomer', action: open('{{trigger.data.password}}') },
    { name: 'greet', action: script('greet', 'return { hello: true }') },
    { name: 'again', action: script('again', "await context.actions.ref('again', {})") },
  ],
  automations: Object.entries(AUTOMATIONS).map(([name, actions]) => ({
    name,
    triggers: [],
    actions,
  })),
} as unknown as App

describe('opensUnfollowedAccounts', () => {
  test.each(['sent', 'made-up', 'literal', 'server', 'item', 'hands-on', 'called', 'prefixed'])(
    'is false for an automation whose password is followed: %s',
    (name) => {
      expect(opensUnfollowedAccounts(app, name)).toBe(false)
    }
  )

  test.each([
    'plain-script',
    'plain-template',
    'plain-agent',
    'coding-agent',
    'plain-call',
    'ping',
    'template-cycle',
  ])('is false for an automation that opens no account: %s', (name) => {
    expect(opensUnfollowedAccounts(app, name)).toBe(false)
  })

  test.each([
    'renamed',
    'renamed-twice',
    'joined',
    'joined-in-one',
    'fetched-by-script',
    'by-a-name-worked-out',
    'by-script-calling-one',
    'by-script-calling-any',
    'by-call-of-a-call',
    'by-script',
    'by-script-in-a-loop',
    'by-template',
    'by-agent',
    'by-any-agent',
    'by-call',
    'by-call-renaming',
    'by-call-of-everything',
    'by-any-call',
  ])('is true when a step stands between the start and the account: %s', (name) => {
    expect(opensUnfollowedAccounts(app, name)).toBe(true)
  })
})

describe('pastRunsOf', () => {
  test('names the script, the agent or the call that may have made the password up', () => {
    expect(pastRunsOf(app, 'by-script')).toEqual({ concerned: true, answering: ['join'] })
    expect(pastRunsOf(app, 'by-call')).toEqual({ concerned: true, answering: ['hand'] })
    expect(pastRunsOf(app, 'renamed')).toEqual({ concerned: true, answering: [] })
  })

  test('counts an agent that wrote code, which could open an account before', () => {
    expect(pastRunsOf(app, 'coding-agent')).toEqual({ concerned: true, answering: ['ask'] })
  })

  test.each(['sent', 'plain-script', 'plain-agent', 'plain-call', 'gone'])(
    'leaves the runs of every other automation alone: %s',
    (name) => {
      expect(pastRunsOf(app, name)).toEqual({ concerned: false, answering: [] })
    }
  )
})

describe('accountStepsOf', () => {
  test('counts a loop that holds one, and says which it holds', () => {
    const steps = accountStepsOf(app, 'by-script-in-a-loop')
    expect([...steps.names]).toEqual(['each', 'join'])
    expect([...steps.within]).toEqual([['each', ['join']]])
  })

  test('is empty for an automation that opens none', () => {
    expect(accountStepsOf(app, 'plain-script').names.size).toBe(0)
  })
})
