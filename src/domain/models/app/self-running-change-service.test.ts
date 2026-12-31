/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AppSchema } from './app'
import { FormSchema } from './forms/form'
import { PageSchema } from './pages/page'
import {
  agentReaches,
  APP_PLACES,
  channelsTurnedOn,
  FORM_PLACES,
  PAGE_PLACES,
  selfRunningChanges,
  TABLE_PLACES,
} from './self-running-change-service'
import { TableSchema } from './tables/table'

const keysOf = (schema: unknown): readonly string[] =>
  Object.keys((schema as { readonly fields?: Readonly<Record<string, unknown>> }).fields ?? {})

describe('every place is classified', () => {
  const cases = [
    ['the app', AppSchema, APP_PLACES, 30],
    ['a table', TableSchema, TABLE_PLACES, 20],
    ['a page', PageSchema, PAGE_PLACES, 20],
    ['a form', FormSchema, FORM_PLACES, 20],
  ] as const

  test.each(cases)('every key of %s is classified', (_, schema, places, floor) => {
    const keys = keysOf(schema)
    // The walk reads the schema itself: an empty walk would prove nothing.
    expect(keys.length).toBeGreaterThan(floor)
    expect(keys.filter((key) => places[key] === undefined)).toEqual([])
  })

  test.each(cases)(
    'no key of %s is classified that the schema no longer has',
    (_, schema, places) => {
      const keys = new Set(keysOf(schema))
      expect(Object.keys(places).filter((key) => !keys.has(key))).toEqual([])
    }
  )
})

const BASE = {
  name: 'atelier',
  tables: [{ id: 1, name: 'invoices', fields: [{ id: 1, name: 'reference' }] }],
  pages: [{ name: 'home', path: '/' }],
}

describe('selfRunningChanges', () => {
  test('a change of a describing place, or a new order, is none', () => {
    const candidate = {
      ...BASE,
      description: 'New words',
      pages: [
        { path: '/', name: 'home' },
        { name: 'about', path: '/about' },
      ],
    }
    expect(selfRunningChanges({ before: BASE, candidate })).toEqual([])
  })

  test('an agent added, a connection moved and an automation removed each ask', () => {
    const before = {
      ...BASE,
      connections: [{ name: 'bank', baseUrl: 'https://bank.example/v2' }],
      automations: [{ name: 'old-job', trigger: { type: 'schedule' } }],
    }
    const candidate = {
      ...BASE,
      connections: [{ name: 'bank', baseUrl: 'https://elsewhere.example/v2' }],
      agents: [{ name: 'helper' }],
    }
    const changes = selfRunningChanges({ before, candidate })
    expect(changes.map(({ place, name, does }) => [place, name, does])).toEqual([
      ['connections', 'bank', 'changed'],
      ['agents', 'helper', 'added'],
      ['automations', 'old-job', 'removed'],
    ])
    expect(changes[0]?.addresses).toEqual(['elsewhere.example'])
  })

  test('a place nobody classified asks', () => {
    const changes = selfRunningChanges({ before: BASE, candidate: { ...BASE, somethingNew: 1 } })
    expect(changes).toMatchObject([{ place: 'somethingNew', name: undefined, does: 'added' }])
  })

  test("a table's webhook asks, naming its host; its label does not", () => {
    const candidate = {
      ...BASE,
      tables: [
        {
          ...BASE.tables[0],
          label: 'Invoice',
          webhooks: [{ name: 'out', url: 'https://collector.example/in', events: ['create'] }],
        },
      ],
    }
    expect(selfRunningChanges({ before: BASE, candidate })).toMatchObject([
      { place: 'tables', name: 'invoices', does: 'added', addresses: ['collector.example'] },
    ])
  })

  test('a form starting an automation asks, naming the automation and its title', () => {
    const candidate = {
      ...BASE,
      forms: [{ id: 1, name: 'ask', title: 'Ask', submitTo: { automation: 'add-one' } }],
    }
    expect(selfRunningChanges({ before: BASE, candidate })).toMatchObject([
      { place: 'forms', name: 'ask', does: 'added', title: 'Ask', starts: ['add-one'] },
    ])
  })

  test('a component template is walked as a page: its words are none, what it starts asks', () => {
    const template = { name: 'hero', type: 'section', props: { title: 'Welcome' } }
    const before = { ...BASE, components: [template] }
    const reworded = { ...BASE, components: [{ ...template, props: { title: 'Hello' } }] }
    expect(APP_PLACES['components']).toBe('describes')
    expect(selfRunningChanges({ before, candidate: reworded })).toEqual([])
    const starting = {
      ...BASE,
      components: [
        { ...template, children: [{ type: 'button', action: { automation: 'add-one' } }] },
      ],
    }
    expect(selfRunningChanges({ before, candidate: starting })).toMatchObject([
      { place: 'components', name: 'hero', does: 'added', starts: ['add-one'] },
    ])
  })

  test('a form sent to a table, with no automation, is none', () => {
    const candidate = { ...BASE, forms: [{ id: 1, name: 'ask', submitTo: { table: 'invoices' } }] }
    expect(selfRunningChanges({ before: BASE, candidate })).toEqual([])
  })

  test("a variable's default moved to another mailbox names it", () => {
    const before = { ...BASE, env: [{ key: 'REPORT_TO', default: 'a@studio.example' }] }
    const candidate = { ...BASE, env: [{ key: 'REPORT_TO', default: 'b@other.example' }] }
    expect(selfRunningChanges({ before, candidate })).toMatchObject([
      { place: 'env', name: 'REPORT_TO', does: 'changed', addresses: ['b@other.example'] },
    ])
  })

  test('no app before: everything outside the describing places is added', () => {
    const candidate = { ...BASE, auth: { strategies: [] } }
    expect(selfRunningChanges({ before: undefined, candidate })).toMatchObject([
      { place: 'auth', name: undefined, does: 'added' },
    ])
  })
})

describe('channelsTurnedOn', () => {
  test('a kind sent by email too is named with its channel', () => {
    const kind = { name: 'invoice', label: 'Invoices', channels: { inApp: true } }
    const before = { notifications: { kinds: [kind] } }
    const candidate = {
      notifications: { kinds: [{ ...kind, channels: { inApp: true, email: true } }] },
    }
    expect(channelsTurnedOn({ before, candidate })).toEqual([
      { kind: 'Invoices', channel: 'email' },
    ])
    expect(channelsTurnedOn({ before: candidate, candidate })).toEqual([])
  })
})

describe('agentReaches', () => {
  test('a scheduled agent that emails, and one an unchanged automation hands records to', () => {
    const automations = [{ name: 'review', actions: [{ type: 'ai', props: { agent: 'helper' } }] }]
    const helper = { name: 'helper', tools: { actions: ['record.update'] } }
    const before = { agents: [helper], automations }
    const candidate = {
      automations,
      agents: [
        { ...helper, tools: { actions: ['record.update', 'http.request'] } },
        { name: 'chase', tools: { actions: ['email.send'] }, schedule: { cron: '0 8 * * 1' } },
        { name: 'quiet', tools: { actions: ['record.read'] } },
      ],
    }
    expect(agentReaches({ before, candidate })).toEqual([
      { name: 'helper', scheduled: false, outside: ['http.request'], handedBy: ['review'] },
      { name: 'chase', scheduled: true, outside: ['email.send'], handedBy: [] },
    ])
  })
})
