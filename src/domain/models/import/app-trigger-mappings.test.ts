/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationSchema } from '@/domain/models/app/automations/automation'
import { N8N_APP_TRIGGERS, POLL_SCHEDULE, ZAPIER_APP_TRIGGERS } from './app-trigger-mappings'
import { catalogueEntryOf } from './flow/app-catalogue-service'
import { isAutomationFlow, planAutomations, type LibraryConnection } from './flow/mapper-service'
import { lookupTrigger } from './flow/step-mappings'
import { adaptN8nExport } from './vendors/n8n-adapter-service'
import { adaptZapierExport } from './vendors/zapier-adapter-service'

const libraryFile = (slug: string): string =>
  join(process.cwd(), 'src', 'library', 'connection', `${slug}.ts`)

/** Whether the library, else the catalogue, declares `operation` on `slug`. */
const reachable = (slug: string, operation: string): boolean => {
  if (existsSync(libraryFile(slug))) {
    return readFileSync(libraryFile(slug), 'utf-8').includes(`name: '${operation}'`)
  }
  return catalogueEntryOf(slug)?.operations.some((one) => one.name === operation) ?? false
}

/** The TODO a Zapier trigger row gives. */
const zapierReason = (source: string, operation: string): string =>
  lookupTrigger('zapier', source, operation)?.todo ?? ''

describe('the app trigger rows', () => {
  const rows = [...ZAPIER_APP_TRIGGERS, ...N8N_APP_TRIGGERS]

  test('a push trigger is a webhook naming its registration, a poll a cron naming its list', () => {
    for (const row of rows) {
      if (row.target === 'webhook') expect(row.connection, row.source).toBeDefined()
      if (row.target === 'cron') expect(row.poll, row.source).toBeDefined()
      expect(row.todo, row.source).toBeDefined()
    }
  })

  test('every operation they name is declared by the library or the catalogue', () => {
    for (const row of rows) {
      const named = row.connection ?? row.poll
      if (named !== undefined)
        expect(reachable(named.connection, named.operation), row.source).toBe(true)
    }
  })

  test('the same app registers the same way from Zapier and from n8n', () => {
    expect(lookupTrigger('zapier', 'TrelloAPI', 'card_activity_list_to_hook')?.connection).toEqual(
      lookupTrigger('n8n', 'n8n-nodes-base.trelloTrigger', '')?.connection
    )
    expect(lookupTrigger('zapier', 'CalendlyCLIAPI@2.1.0', 'invitee_created')?.connection).toEqual(
      lookupTrigger('n8n', 'n8n-nodes-base.calendlyTrigger', 'invitee.created')?.connection
    )
    expect(lookupTrigger('zapier', 'FacebookLeadsCLIAPI', 'lead')?.connection).toEqual(
      lookupTrigger('n8n', 'n8n-nodes-base.facebookLeadAdsTrigger', 'newLead')?.connection
    )
    expect(lookupTrigger('zapier', 'GoogleSheetsV2API', 'new_row_notify_hook')?.poll).toEqual(
      lookupTrigger('n8n', 'n8n-nodes-base.googleSheetsTrigger', 'rowAdded')?.poll
    )
  })

  test('an n8n Sheets trigger on updated rows has no row: it is not a new row', () => {
    expect(lookupTrigger('n8n', 'n8n-nodes-base.googleSheetsTrigger', 'rowUpdate')).toBeUndefined()
  })

  test('the lead-form triggers say they need the vendor to approve the app', () => {
    expect(zapierReason('FacebookLeadsCLIAPI', 'lead')).toContain('reviewed')
    expect(zapierReason('LinkedInLeadGenFormsCLIAPI', 'sponsored_form_response')).toContain(
      'granted on application'
    )
  })
})

/** A fake library holding the six apps, with the operations their triggers name. */
const held = (slug: string, operations: Readonly<Record<string, readonly string[]>>) => ({
  env: [`${slug.toUpperCase()}_TOKEN`],
  operations,
  entry: (name: string) => ({
    name,
    type: 'bearer',
    props: { token: `$env.${slug.toUpperCase()}_TOKEN` },
    baseUrl: `https://${slug}.example`,
  }),
})
const LIBRARY: Readonly<Record<string, LibraryConnection>> = {
  trello: held('trello', { 'create-webhook': ['callbackURL', 'idModel'] }),
  meistertask: held('meistertask', { 'list-tasks': ['status', 'sort', 'items', 'page'] }),
  calendly: held('calendly', { 'create-webhook-subscription': ['url', 'events', 'scope'] }),
  facebook: held('facebook', { 'subscribe-page-app': ['page_id', 'subscribed_fields'] }),
  linkedin: held('linkedin', { 'create-lead-notification': ['webhook', 'owner', 'leadType'] }),
  'google-sheets': held('google-sheets', { 'get-sheet-values': ['spreadsheetId', 'range'] }),
}
const context = { connection: (slug: string) => LIBRARY[slug] }

/** The same library, as an older one whose calendly entry lacks the registration. */
const withoutCalendlyHook = {
  connection: (slug: string) =>
    slug === 'calendly' ? held('calendly', { 'list-event-invitees': ['uuid'] }) : LIBRARY[slug],
}

const decodes = (automation: unknown): boolean =>
  Schema.decodeUnknownResult(AutomationSchema)(automation)._tag === 'Success'

const zap = (id: number, title: string, selected_api: string, action: string) => ({
  id,
  title,
  steps: [
    { selected_api, action, type_of: 'read', auth_id: id },
    { selected_api: 'SlackCLIAPI@1.20.0', action: 'channel_message', type_of: 'write' },
  ],
})

/** A planned connection by name. */
const connectionNamed = (plan: ReturnType<typeof planAutomations>, name: string) =>
  plan.section.connections.find((one) => one.name === name)

describe('the six apps imported from Zapier', () => {
  const read = adaptZapierExport([
    {
      path: 'zaps.json',
      json: [
        zap(601, 'Trello card', 'TrelloAPI', 'card_activity_list_to_hook'),
        zap(602, 'Calendly invitee', 'CalendlyCLIAPI@2.1.0', 'invitee_created'),
        zap(603, 'Facebook lead', 'FacebookLeadsCLIAPI@1.4.0', 'lead'),
        zap(604, 'LinkedIn lead', 'LinkedInLeadGenFormsCLIAPI@1.0.2', 'sponsored_form_response'),
        zap(605, 'MeisterTask task', 'MeisterTaskCLIAPI@1.0.0', 'taskList'),
        zap(606, 'Sheets row', 'GoogleSheetsV2API', 'new_row_notify_hook'),
      ],
    },
  ])
  const plan = planAutomations(read.flows.filter(isAutomationFlow), context)
  const byName = (name: string) =>
    plan.automations.find((automation) => automation['name'] === name)

  test('every automation decodes, disabled, its trigger a TODO', () => {
    expect(plan.automations).toHaveLength(6)
    for (const automation of plan.automations) {
      expect(decodes(automation), String(automation['name'])).toBe(true)
      expect(automation['enabled']).toBe(false)
    }
    expect(plan.todo.filter((todo) => todo.target.endsWith('.trigger'))).toHaveLength(6)
  })

  test('the push triggers are webhooks', () => {
    for (const name of ['trello-card', 'calendly-invitee', 'facebook-lead', 'linked-in-lead'])
      expect(byName(name)?.['trigger']).toEqual({ type: 'webhook', method: 'POST' })
  })

  test('each library connection declares the operation that registers its webhook', () => {
    expect(connectionNamed(plan, 'trello')).toMatchObject({
      origin: 'library',
      operations: ['create-webhook'],
    })
    expect(connectionNamed(plan, 'calendly')).toMatchObject({
      origin: 'library',
      operations: ['create-webhook-subscription'],
    })
    expect(connectionNamed(plan, 'facebook')).toMatchObject({ operations: ['subscribe-page-app'] })
    expect(connectionNamed(plan, 'linkedin')).toMatchObject({
      operations: ['create-lead-notification'],
    })
  })

  test('a library connection lacking the registration is installed without it', () => {
    const older = planAutomations(read.flows.filter(isAutomationFlow), withoutCalendlyHook)
    expect(connectionNamed(older, 'calendly')).toMatchObject({ origin: 'library', operations: [] })
  })

  test('the polled triggers run on a schedule, listing the new items first', () => {
    for (const name of ['meister-task-task', 'sheets-row'])
      expect(byName(name)?.['trigger']).toEqual({ type: 'cron', expression: POLL_SCHEDULE })
  })
})

/** An n8n node on the credential `api` 9. */
const node = (name: string, type: string, parameters: Record<string, unknown>) => ({
  name,
  type,
  typeVersion: 1,
  parameters,
  credentials: { api: { id: '9', name: 'account' } },
})

describe('the same apps imported from n8n', () => {
  const workflow = (name: string, trigger: ReturnType<typeof node>) => ({
    name,
    active: true,
    nodes: [trigger, node('Wait', 'n8n-nodes-base.wait', {})],
    connections: { [trigger.name]: { main: [[{ node: 'Wait' }]] } },
  })
  const flows = adaptN8nExport([
    workflow('Trello', node('Card', 'n8n-nodes-base.trelloTrigger', { id: 'list1' })),
    workflow(
      'Calendly',
      node('Booked', 'n8n-nodes-base.calendlyTrigger', { events: ['invitee.created'] })
    ),
    workflow('Leads', node('Lead', 'n8n-nodes-base.facebookLeadAdsTrigger', { event: 'newLead' })),
    workflow('Rows', node('Row', 'n8n-nodes-base.googleSheetsTrigger', { event: 'rowAdded' })),
  ])

  test('each trigger node is read as the app event its row maps', () => {
    expect(flows.map((flow) => flow.trigger.kind)).toEqual([
      'app-event',
      'app-event',
      'app-event',
      'app-event',
    ])
    expect(flows[1]?.trigger).toMatchObject({ event: 'invitee.created', credential: 'n8n:api:9' })
  })

  test('and planned like its Zapier twin', () => {
    const plan = planAutomations(flows.filter(isAutomationFlow), context)
    const triggers = plan.automations.map((automation) => automation['trigger'])
    expect(triggers.slice(0, 3)).toEqual([
      { type: 'webhook', method: 'POST' },
      { type: 'webhook', method: 'POST' },
      { type: 'webhook', method: 'POST' },
    ])
    expect(triggers[3]).toEqual({ type: 'cron', expression: POLL_SCHEDULE })
    for (const automation of plan.automations) expect(decodes(automation)).toBe(true)
  })
})
