/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findRunSteps, test } from '@/specs/fixtures'
import { findAutomationRunsByName, latestRunIdOf } from '@/specs/fixtures/automations'
import { defaultDialect } from '@/specs/fixtures/default-database'
import type { DatabaseDialect, ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Record Trigger — which fields the trigger data carries
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-RECORD-DATA-PERMISSIONS
 * Source: docs/user-stories/as-developer/automations/triggers/record-data-permissions.md
 *
 * A record trigger hands its run the row that changed — and, for a single many-to-one
 * relationship, the related row, with that row's first reverse one-to-many row one level deeper.
 * That data reaches every step's props, and is stored in the run's `trigger_data` and in each
 * step's recorded input.
 *
 * The rule pinned here: a field whose declared read permission names no role
 * below the admin tier never enters trigger data — on the triggering row, on
 * the row before an update, on the expanded related row, and on its reverse
 * row — whoever made the write. Every other field still does.
 *
 * And, in the same family, the trigger's own `condition` reads the expanded
 * related row as its steps do, and a checkbox of that row reads `true` or
 * `false` on SQLite as on PostgreSQL.
 */

/** Values only an admin may read. None of them may appear in a run. */
const ATELIER_AUTH_SECRET = 'as_7Qk2Zr9mXw4Lp1Vd'
const ATELIER_INGEST_KEY = 'ik_live_Hb3Ve8Nq5Ty0Gs'
const ATELIER_DRAIN_TOKEN = 'dt_9Fh2Kc6Ws1RzMb'
const TRIAGE_NOTE = 'Customer on legacy invoicing, waive the SLA credit'

/**
 * A hosting control plane: apps with their secrets, the log drains of each
 * app, the issues reported against an app, and a `trail` table every
 * automation writes what it read into — the only window on trigger data from
 * outside the run.
 */
const MONITORING_APP = {
  name: 'hosting-console',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'apps',
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        fields: [
          { field: 'auth_secret', read: ['admin'], write: ['admin'] },
          { field: 'ingest_key', read: ['admin'], write: ['admin'] },
          { field: 'region', read: ['admin', 'member'], write: ['admin'] },
        ],
      },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'tier', type: 'single-line-text' as const },
        { id: 3, name: 'region', type: 'single-line-text' as const },
        { id: 4, name: 'demo', type: 'checkbox' as const },
        { id: 5, name: 'auth_secret', type: 'single-line-text' as const },
        { id: 6, name: 'ingest_key', type: 'single-line-text' as const },
        {
          id: 7,
          name: 'drains',
          type: 'relationship' as const,
          relatedTable: 'drains',
          relationType: 'one-to-many' as const,
          reciprocalField: 'app',
        },
      ],
    },
    {
      id: 2,
      name: 'drains',
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        fields: [{ field: 'token', read: ['admin'], write: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'endpoint', type: 'single-line-text' as const },
        { id: 2, name: 'token', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'app',
          type: 'relationship' as const,
          relatedTable: 'apps',
          relationType: 'many-to-one' as const,
          reciprocalField: 'drains',
        },
      ],
    },
    {
      id: 3,
      name: 'issues',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        fields: [{ field: 'triage_note', read: ['admin'], write: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'app_ref',
          type: 'relationship' as const,
          relatedTable: 'apps',
          relationType: 'many-to-one' as const,
        },
        { id: 3, name: 'severity', type: 'single-line-text' as const },
        { id: 4, name: 'triage_note', type: 'single-line-text' as const },
      ],
    },
    {
      id: 4,
      name: 'trail',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        { id: 3, name: 'severity', type: 'single-line-text' as const },
        { id: 4, name: 'note', type: 'single-line-text' as const },
        { id: 5, name: 'app_name', type: 'single-line-text' as const },
        { id: 6, name: 'region', type: 'single-line-text' as const },
        { id: 7, name: 'demo', type: 'single-line-text' as const },
        { id: 8, name: 'secret', type: 'single-line-text' as const },
        { id: 9, name: 'ingest', type: 'single-line-text' as const },
        { id: 10, name: 'drain', type: 'single-line-text' as const },
        { id: 11, name: 'drain_token', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      // Copies everything a create run reads into the trail, including the
      // admin-only values — which must read empty.
      name: 'trail-new-issue',
      trigger: { type: 'record' as const, table: 'issues', events: ['create' as const] },
      actions: [
        {
          name: 'copy',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'trail',
            data: {
              source: 'trail-new-issue',
              title: '{{trigger.data.record.title}}',
              severity: '{{trigger.data.record.severity}}',
              note: '{{trigger.data.record.triage_note}}',
              app_name: '{{trigger.data.record.app_ref.name}}',
              region: '{{trigger.data.record.app_ref.region}}',
              demo: '{{trigger.data.record.app_ref.demo}}',
              secret: '{{trigger.data.record.app_ref.auth_secret}}',
              ingest: '{{trigger.data.record.app_ref.ingest_key}}',
              drain: '{{trigger.data.record.app_ref.drains.endpoint}}',
              drain_token: '{{trigger.data.record.app_ref.drains.token}}',
            },
          },
        },
      ],
    },
    {
      // Copies the row before a severity change into the trail.
      name: 'trail-retriage',
      trigger: {
        type: 'record' as const,
        table: 'issues',
        events: ['update' as const],
        watchFields: ['severity'],
      },
      actions: [
        {
          name: 'copyBefore',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'trail',
            data: {
              source: 'trail-retriage',
              title: '{{trigger.data.previousRecord.title}}',
              severity: '{{trigger.data.previousRecord.severity}}',
              note: '{{trigger.data.previousRecord.triage_note}}',
              app_name: '{{trigger.data.previousRecord.app_ref.name}}',
              secret: '{{trigger.data.previousRecord.app_ref.auth_secret}}',
            },
          },
        },
      ],
    },
    {
      // Pages only for an issue of a production app: the condition reads a
      // column of the related row.
      name: 'page-production',
      trigger: {
        type: 'record' as const,
        table: 'issues',
        events: ['create' as const],
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.app_ref.tier}}',
              operator: 'equals' as const,
              value: 'production',
            },
          ],
        },
      },
      actions: [
        {
          name: 'page',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'trail',
            data: { source: 'page-production', title: '{{trigger.data.record.title}}' },
          },
        },
      ],
    },
    {
      // Alerts only for an issue of an app that is not a demo: the condition
      // reads a checkbox of the related row.
      name: 'alert-live-apps',
      trigger: {
        type: 'record' as const,
        table: 'issues',
        events: ['create' as const],
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.app_ref.demo}}',
              operator: 'equals' as const,
              value: 'false',
            },
          ],
        },
      },
      actions: [
        {
          name: 'alert',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'trail',
            data: { source: 'alert-live-apps', title: '{{trigger.data.record.title}}' },
          },
        },
      ],
    },
    {
      // Watches one app by the id its relationship field stores.
      name: 'watch-first-app',
      trigger: {
        type: 'record' as const,
        table: 'issues',
        events: ['create' as const],
        condition: { conditions: [{ field: 'app_ref', operator: 'equals' as const, value: '1' }] },
      },
      actions: [
        {
          name: 'watch',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'trail',
            data: { source: 'watch-first-app', title: '{{trigger.data.record.title}}' },
          },
        },
      ],
    },
  ],
} as const

interface TrailRow {
  readonly source: string | null
  readonly title: string | null
  readonly severity: string | null
  readonly note: string | null
  readonly app_name: string | null
  readonly region: string | null
  readonly demo: string | null
  readonly secret: string | null
  readonly ingest: string | null
  readonly drain: string | null
  readonly drain_token: string | null
}

/** Every trail row one automation wrote, read by the signed-in admin. */
const trailOf = async (
  request: APIRequestContext,
  source: string
): Promise<readonly TrailRow[]> => {
  const response = await request.get('/api/tables/trail/records?limit=100')
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly { readonly fields: TrailRow }[]
  }
  return body.records.map((row) => row.fields).filter((row) => row.source === source)
}

/**
 * The control plane's two apps and the drain of the first, created by the
 * admin: `atelier-crm` (id 1, production, live) and `maison-vidal` (id 2,
 * staging, a demo). Only the admin may write the secrets.
 */
const seedApps = async (request: APIRequestContext): Promise<void> => {
  const atelier = await request.post('/api/tables/apps/records', {
    data: {
      fields: {
        name: 'atelier-crm',
        tier: 'production',
        region: 'fr-par',
        demo: false,
        auth_secret: ATELIER_AUTH_SECRET,
        ingest_key: ATELIER_INGEST_KEY,
      },
    },
  })
  expect(atelier.status(), await atelier.text()).toBe(201)
  const maison = await request.post('/api/tables/apps/records', {
    data: {
      fields: {
        name: 'maison-vidal',
        tier: 'staging',
        region: 'nl-ams',
        demo: true,
        auth_secret: 'as_Mv4Tq8Lc2Px6Ew',
        ingest_key: 'ik_live_Mv1Ra7Yu3Zo9',
      },
    },
  })
  expect(maison.status(), await maison.text()).toBe(201)
  const drain = await request.post('/api/tables/drains/records', {
    data: {
      fields: {
        endpoint: 'https://logs.atelier-crm.example/ingest',
        token: ATELIER_DRAIN_TOKEN,
        app: String(((await atelier.json()) as { id: string | number }).id),
      },
    },
  })
  expect(drain.status(), await drain.text()).toBe(201)
}

/** Report an issue against an app, as whoever is signed in. */
const reportIssue = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, string>>
): Promise<string> => {
  const created = await request.post('/api/tables/issues/records', { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/**
 * Everything one run of `automationName` keeps: the run as the runs API
 * answers an admin, and the run row and step rows as they are stored.
 */
const storedRunText = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automationName: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<string> => {
  const runId = await latestRunIdOf(request, automationName)
  const detail = await request.get(`/api/automations/runs/${runId}`)
  expect(detail.status()).toBe(200)
  const [row] = await findAutomationRunsByName(executeQuery, automationName, dialect)
  const steps = row === undefined ? [] : await findRunSteps(executeQuery, String(row.id), dialect)
  return [await detail.text(), JSON.stringify(row), JSON.stringify(steps)].join('\n')
}

/**
 * An incident desk (DATA-PERMISSIONS-008): incidents link the teams they
 * affect, which members may read, and the engineers on call, which only admins
 * may read — both many-to-many — and a record automation copies what its
 * trigger reads of them into `incident_log`.
 */
const INCIDENT_DESK_APP = {
  name: 'incident-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'engineers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 3,
      name: 'incidents',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        fields: [
          { field: 'teams', read: ['admin', 'member'], write: ['admin', 'member'] },
          { field: 'on_call', read: ['admin'], write: ['admin'] },
        ],
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'teams',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-many' as const,
        },
        {
          id: 3,
          name: 'on_call',
          type: 'relationship' as const,
          relatedTable: 'engineers',
          relationType: 'many-to-many' as const,
        },
      ],
    },
    {
      id: 4,
      name: 'incident_log',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'teams', type: 'single-line-text' as const },
        { id: 3, name: 'on_call', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'log-incident',
      trigger: { type: 'record' as const, table: 'incidents', events: ['create' as const] },
      actions: [
        {
          name: 'note',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'incident_log',
            data: {
              title: '{{trigger.data.record.title}}',
              teams: '{{trigger.data.record.teams}}',
              on_call: '{{trigger.data.record.on_call}}',
            },
          },
        },
      ],
    },
  ],
} as const

/** Create a named row of `table` as the signed-in admin, returning its id. */
const createNamed = async (
  request: APIRequestContext,
  table: string,
  name: string
): Promise<string> => {
  const created = await request.post(`/api/tables/${table}/records`, {
    data: { fields: { name } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Every `incident_log` row, read by the signed-in admin. */
const loggedIncidents = async (
  request: APIRequestContext
): Promise<readonly { readonly teams: string | null; readonly on_call: string | null }[]> => {
  const response = await request.get('/api/tables/incident_log/records')
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly {
      readonly fields: { readonly teams: string | null; readonly on_call: string | null }
    }[]
  }
  return body.records.map((row) => row.fields)
}

/**
 * A harbour's site visits (DATA-PERMISSIONS-009): the table declares a
 * created-by field under the engine's own column name, `created_by`, that only
 * an admin reads; every signed-in person may log a visit, and the harbour
 * master corrects them. A record automation copies what its trigger reads of
 * each corrected visit, before and after, its author included, into
 * `visit_log`.
 */
const HARBOUR_VISITS_APP = {
  name: 'harbour-visits',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'site_visits',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: ['admin'],
        fields: [{ field: 'created_by', read: ['admin'], write: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'place', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
    },
    {
      id: 2,
      name: 'visit_log',
      fields: [
        { id: 1, name: 'place', type: 'single-line-text' as const },
        { id: 2, name: 'author', type: 'single-line-text' as const },
        { id: 3, name: 'author_before', type: 'single-line-text' as const },
        { id: 4, name: 'visit_id', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'log-site-visit',
      trigger: { type: 'record' as const, table: 'site_visits', events: ['update' as const] },
      actions: [
        {
          name: 'note',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'visit_log',
            data: {
              place: '{{trigger.data.record.place}}',
              author: '{{trigger.data.record.created_by}}',
              author_before: '{{trigger.data.previousRecord.created_by}}',
              visit_id: '{{trigger.data.record.id}}',
            },
          },
        },
      ],
    },
  ],
} as const

/** The incident desk and the harbour's site visits on one boot, for the regression. */
const INCIDENT_DESK_AND_HARBOUR_APP = {
  ...INCIDENT_DESK_APP,
  tables: [
    ...INCIDENT_DESK_APP.tables,
    ...HARBOUR_VISITS_APP.tables.map((table, index) => ({ ...table, id: 5 + index })),
  ],
  automations: [...INCIDENT_DESK_APP.automations, ...HARBOUR_VISITS_APP.automations],
}

/** Every `visit_log` row, read by the signed-in admin. */
const loggedVisits = async (
  request: APIRequestContext
): Promise<
  readonly {
    readonly place: string | null
    readonly author: string | null
    readonly author_before: string | null
    readonly visit_id: string | null
  }[]
> => {
  const response = await request.get('/api/tables/visit_log/records')
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly {
      readonly fields: {
        readonly place: string | null
        readonly author: string | null
        readonly author_before: string | null
        readonly visit_id: string | null
      }
    }[]
  }
  return body.records.map((row) => row.fields)
}

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD-DATA-PERMISSIONS: which fields a record trigger hands its run', () => {
  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-001: an admin-only field of the triggering row never reaches the trigger data or the stored run, even when an admin made the write',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the hosting console, Ines signed in as its admin, and its two apps
      await startServerWithSchema(MONITORING_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await seedApps(request)

      // WHEN: she reports an issue with a triage note only admins may read
      await reportIssue(request, {
        title: 'Checkout returns 500',
        app_ref: '1',
        severity: 'P1',
        triage_note: TRIAGE_NOTE,
      })

      // THEN: the run read the issue's other fields, and its triage note as empty
      await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(1)
      const [entry] = await trailOf(request, 'trail-new-issue')
      expect(entry?.title).toBe('Checkout returns 500')
      expect(entry?.severity).toBe('P1')
      expect(entry?.note ?? '').toBe('')

      // AND: neither the run row, its trigger data nor any step keeps the note
      const stored = await storedRunText(request, executeQuery, 'trail-new-issue')
      expect(stored).toContain('Checkout returns 500')
      expect(stored).not.toContain(TRIAGE_NOTE)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-002: an admin-only field of the expanded related row and of its reverse row never reaches the trigger data or the stored run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the hosting console, its admin, and atelier-crm with its secrets and its drain
      await startServerWithSchema(MONITORING_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await seedApps(request)

      // WHEN: an issue is reported against atelier-crm
      await reportIssue(request, { title: 'Login loop on Safari', app_ref: '1', severity: 'P2' })

      // THEN: the run read the app and its drain, without one of their secrets
      await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(1)
      const [entry] = await trailOf(request, 'trail-new-issue')
      expect(entry?.app_name).toBe('atelier-crm')
      expect(entry?.drain).toBe('https://logs.atelier-crm.example/ingest')
      expect(entry?.secret ?? '').toBe('')
      expect(entry?.ingest ?? '').toBe('')
      expect(entry?.drain_token ?? '').toBe('')

      // AND: the stored run keeps the app and the drain, and none of the three secrets
      const stored = await storedRunText(request, executeQuery, 'trail-new-issue')
      expect(stored).toContain('atelier-crm')
      expect(stored).toContain('https://logs.atelier-crm.example/ingest')
      expect(stored).not.toContain(ATELIER_AUTH_SECRET)
      expect(stored).not.toContain(ATELIER_INGEST_KEY)
      expect(stored).not.toContain(ATELIER_DRAIN_TOKEN)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-003: a field the table opens to members still reaches the trigger data, on the triggering row and on the expanded related row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the hosting console and its apps, seeded by the admin
      await startServerWithSchema(MONITORING_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await seedApps(request)

      // WHEN: Kofi, a member, reports an issue against atelier-crm
      await createAuthenticatedMember({ email: 'kofi.mensah@example.com', name: 'Kofi Mensah' })
      await reportIssue(request, { title: 'Invoices PDF is blank', app_ref: '1', severity: 'P3' })

      // THEN: the run read the issue's severity and the app's region, which members may read
      await createAuthenticatedAdmin({ email: 'amara.diallo@example.com' })
      await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(1)
      const [entry] = await trailOf(request, 'trail-new-issue')
      expect(entry?.severity).toBe('P3')
      expect(entry?.region).toBe('fr-par')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-004: the row before an update carries no admin-only field either, of its own or of its expanded related row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an issue of atelier-crm with an admin-only triage note
      await startServerWithSchema(MONITORING_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await seedApps(request)
      const issueId = await reportIssue(request, {
        title: 'Search times out',
        app_ref: '1',
        severity: 'P3',
        triage_note: TRIAGE_NOTE,
      })

      // WHEN: the admin raises its severity
      const raised = await request.patch(`/api/tables/issues/records/${issueId}`, {
        data: { fields: { severity: 'P1' } },
      })
      expect(raised.status(), await raised.text()).toBe(200)

      // THEN: the update run read the row before the change, without its note or the app secret
      await expect.poll(async () => (await trailOf(request, 'trail-retriage')).length).toBe(1)
      const [entry] = await trailOf(request, 'trail-retriage')
      expect(entry?.severity).toBe('P3')
      expect(entry?.app_name).toBe('atelier-crm')
      expect(entry?.note ?? '').toBe('')
      expect(entry?.secret ?? '').toBe('')

      // AND: the stored update run keeps neither
      const stored = await storedRunText(request, executeQuery, 'trail-retriage')
      expect(stored).toContain('Search times out')
      expect(stored).not.toContain(TRIAGE_NOTE)
      expect(stored).not.toContain(ATELIER_AUTH_SECRET)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-005: a trigger condition reads a column of the expanded related row as a step does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that pages only for issues of a production app
      await startServerWithSchema(MONITORING_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await seedApps(request)

      // WHEN: one issue is reported on atelier-crm (production) and one on maison-vidal (staging)
      await reportIssue(request, { title: 'Payments webhook rejected', app_ref: '1' })
      await reportIssue(request, { title: 'Staging cron drift', app_ref: '2' })

      // THEN: exactly one page went out, for the production issue
      await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(2)
      await expect
        .poll(async () => (await trailOf(request, 'page-production')).map((page) => page.title))
        .toEqual(['Payments webhook rejected'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-006: a checkbox of the expanded related row reads true or false in a condition and in a step, on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the hosting console on this engine, with a live app and a demo app
        await startServerWithSchema(MONITORING_APP, { databaseEngine: dialect })
        await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
        await seedApps(request)

        // WHEN: an issue is reported on each app
        await reportIssue(request, { title: 'Live app queue stuck', app_ref: '1' })
        await reportIssue(request, { title: 'Demo app reset failed', app_ref: '2' })

        // THEN: a step reads the demo flag of each app as false and true
        await expect
          .poll(async () => (await trailOf(request, 'trail-new-issue')).length, {
            message: dialect,
          })
          .toBe(2)
        const trail = await trailOf(request, 'trail-new-issue')
        const demoOf = (title: string) => trail.find((row) => row.title === title)?.demo
        expect(demoOf('Live app queue stuck'), dialect).toBe('false')
        expect(demoOf('Demo app reset failed'), dialect).toBe('true')

        // AND: the condition on the flag alerted for the live app only
        await expect
          .poll(
            async () => (await trailOf(request, 'alert-live-apps')).map((alert) => alert.title),
            {
              message: dialect,
            }
          )
          .toEqual(['Live app queue stuck'])
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-007: a trigger condition naming the relationship field itself still compares the id it stores',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that watches the first app by its id
      await startServerWithSchema(MONITORING_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await seedApps(request)

      // WHEN: one issue is reported on the first app and one on the second
      await reportIssue(request, { title: 'Export stalls at 99 percent', app_ref: '1' })
      await reportIssue(request, { title: 'Theme preview flickers', app_ref: '2' })

      // THEN: only the issue of the first app was watched
      await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(2)
      await expect
        .poll(async () => (await trailOf(request, 'watch-first-app')).map((row) => row.title))
        .toEqual(['Export stalls at 99 percent'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-008: a many-to-many field only admins may read never reaches the trigger data or the stored run, while one the table opens to members does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an incident desk whose incidents link the teams they affect,
      // which members may read, and the engineers on call, which only admins may
      await startServerWithSchema(INCIDENT_DESK_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      const payments = await createNamed(request, 'teams', 'Payments')
      const checkout = await createNamed(request, 'teams', 'Checkout')
      const amara = await createNamed(request, 'engineers', 'Amara Diallo')

      // WHEN: the admin opens an incident affecting both teams, with Amara on call
      const opened = await request.post('/api/tables/incidents/records', {
        data: {
          fields: {
            title: 'Card payments declined',
            teams: [payments, checkout],
            on_call: [amara],
          },
        },
      })
      expect(opened.status(), await opened.text()).toBe(201)

      // THEN: the run read the teams the incident affects, and its on-call list as empty
      await expect.poll(async () => (await loggedIncidents(request)).length).toBe(1)
      const [entry] = await loggedIncidents(request)
      expect(entry?.teams).toBe(`${payments},${checkout}`)
      expect(entry?.on_call ?? '').toBe('')

      // AND: the stored trigger data carries the teams and no on-call field at all
      const [run] = await findAutomationRunsByName(executeQuery, 'log-incident')
      const triggerData = (
        typeof run?.triggerData === 'string' ? JSON.parse(run.triggerData) : run?.triggerData
      ) as { readonly record?: Readonly<Record<string, unknown>> } | undefined
      expect(triggerData?.record?.['teams']).toEqual([payments, checkout])
      expect(triggerData?.record).not.toHaveProperty('on_call')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-009: a field the table declares under an engine column name with a read rule naming admins only is left out of the trigger data and the stored run, its author included, while an engine column the table does not declare is still handed to the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the harbour's site visits, whose created-by field `created_by`
      // only an admin reads, and an automation that logs each corrected visit
      await startServerWithSchema(HARBOUR_VISITS_APP)

      // GIVEN: Nina, a member, has logged a visit of the south quay
      const { user: nina } = await createAuthenticatedMember({
        email: 'nina.berg@harbour.example',
        name: 'Nina Berg',
      })
      const logged = await request.post('/api/tables/site_visits/records', {
        data: { fields: { place: 'South quay' } },
      })
      expect(logged.status(), await logged.text()).toBe(201)
      const visitId = String(((await logged.json()) as { id: string | number }).id)

      // AND (control): the harbour master, an admin, reads Nina as the visit's
      // author, so there is an author the run could be handed
      await createAuthenticatedAdmin({ email: 'harbour.master@harbour.example' })
      const asAdmin = await (await request.get(`/api/tables/site_visits/records/${visitId}`)).json()
      expect(asAdmin).toHaveProperty('createdBy', nina.id)

      // WHEN: the harbour master corrects the place of Nina's visit
      const corrected = await request.patch(`/api/tables/site_visits/records/${visitId}`, {
        data: { fields: { place: 'South quay, berth 4' } },
      })
      expect(corrected.status(), await corrected.text()).toBe(200)

      // THEN: the run read the visit's place and its id, and its author, before
      // and after, as empty
      await expect.poll(async () => (await loggedVisits(request)).length).toBe(1)
      const [entry] = await loggedVisits(request)
      expect(entry?.place).toBe('South quay, berth 4')
      expect(entry?.visit_id).toBe(visitId)
      expect(entry?.author ?? '').toBe('')
      expect(entry?.author_before ?? '').toBe('')

      // AND: the stored trigger data carries the place and the engine's own id,
      // and neither the declared field nor an author at the record's root, on
      // the row after the change or the row before it
      const [run] = await findAutomationRunsByName(executeQuery, 'log-site-visit')
      const triggerData = (
        typeof run?.triggerData === 'string' ? JSON.parse(run.triggerData) : run?.triggerData
      ) as
        | {
            readonly record?: Readonly<Record<string, unknown>>
            readonly previousRecord?: Readonly<Record<string, unknown>>
          }
        | undefined
      expect(triggerData?.record?.['place']).toBe('South quay, berth 4')
      expect(String(triggerData?.record?.['id'])).toBe(visitId)
      for (const row of [triggerData?.record, triggerData?.previousRecord]) {
        expect(row).not.toHaveProperty('created_by')
        expect(row).not.toHaveProperty('createdBy')
      }
      expect(JSON.stringify(triggerData)).not.toContain(nina.id)

      // AND: no step of the run keeps Nina as the author either
      const steps = await findRunSteps(executeQuery, String(run?.id))
      expect(steps.length).toBeGreaterThan(0)
      expect(JSON.stringify(steps)).not.toContain(nina.id)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-REGRESSION: a record trigger hands its run every field but the admin-only ones, and its condition reads what its steps read',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-001: an admin-only field of the triggering row never reaches the trigger data or the stored run, even when an admin made the write', async () => {
        await startServerWithSchema(MONITORING_APP)
        await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
        await seedApps(request)
        await reportIssue(request, {
          title: 'Checkout returns 500',
          app_ref: '1',
          severity: 'P1',
          triage_note: TRIAGE_NOTE,
        })
        await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(1)
        const [entry] = await trailOf(request, 'trail-new-issue')
        expect(entry?.severity).toBe('P1')
        expect(entry?.note ?? '').toBe('')
        const stored = await storedRunText(request, executeQuery, 'trail-new-issue')
        expect(stored).toContain('Checkout returns 500')
        expect(stored).not.toContain(TRIAGE_NOTE)
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-002: an admin-only field of the expanded related row and of its reverse row never reaches the trigger data or the stored run', async () => {
        const [entry] = await trailOf(request, 'trail-new-issue')
        expect(entry?.app_name).toBe('atelier-crm')
        expect(entry?.drain).toBe('https://logs.atelier-crm.example/ingest')
        expect(entry?.secret ?? '').toBe('')
        expect(entry?.ingest ?? '').toBe('')
        expect(entry?.drain_token ?? '').toBe('')
        const stored = await storedRunText(request, executeQuery, 'trail-new-issue')
        expect(stored).toContain('https://logs.atelier-crm.example/ingest')
        expect(stored).not.toContain(ATELIER_AUTH_SECRET)
        expect(stored).not.toContain(ATELIER_INGEST_KEY)
        expect(stored).not.toContain(ATELIER_DRAIN_TOKEN)
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-004: the row before an update carries no admin-only field either, of its own or of its expanded related row', async () => {
        const [issue] = (
          (await (await request.get('/api/tables/issues/records')).json()) as {
            readonly records: readonly { readonly id: string | number }[]
          }
        ).records
        const raised = await request.patch(`/api/tables/issues/records/${String(issue?.id)}`, {
          data: { fields: { severity: 'P0' } },
        })
        expect(raised.status(), await raised.text()).toBe(200)
        await expect.poll(async () => (await trailOf(request, 'trail-retriage')).length).toBe(1)
        const [entry] = await trailOf(request, 'trail-retriage')
        expect(entry?.severity).toBe('P1')
        expect(entry?.note ?? '').toBe('')
        expect(entry?.secret ?? '').toBe('')
        const stored = await storedRunText(request, executeQuery, 'trail-retriage')
        expect(stored).not.toContain(TRIAGE_NOTE)
        expect(stored).not.toContain(ATELIER_AUTH_SECRET)
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-005: a trigger condition reads a column of the expanded related row as a step does', async () => {
        await reportIssue(request, { title: 'Staging cron drift', app_ref: '2' })
        await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(2)
        await expect
          .poll(async () => (await trailOf(request, 'page-production')).map((page) => page.title))
          .toEqual(['Checkout returns 500'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-007: a trigger condition naming the relationship field itself still compares the id it stores', async () => {
        await expect
          .poll(async () => (await trailOf(request, 'watch-first-app')).map((row) => row.title))
          .toEqual(['Checkout returns 500'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-003: a field the table opens to members still reaches the trigger data, on the triggering row and on the expanded related row', async () => {
        await createAuthenticatedMember({ email: 'kofi.mensah@example.com', name: 'Kofi Mensah' })
        await reportIssue(request, { title: 'Invoices PDF is blank', app_ref: '1', severity: 'P3' })
        await createAuthenticatedAdmin({ email: 'amara.diallo@example.com' })
        await expect.poll(async () => (await trailOf(request, 'trail-new-issue')).length).toBe(3)
        const entry = (await trailOf(request, 'trail-new-issue')).find(
          (row) => row.title === 'Invoices PDF is blank'
        )
        expect(entry?.severity).toBe('P3')
        expect(entry?.region).toBe('fr-par')
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-006: a checkbox of the expanded related row reads true or false in a condition and in a step, on SQLite and on PostgreSQL', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(MONITORING_APP, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
          await seedApps(request)
          await reportIssue(request, { title: 'Live app queue stuck', app_ref: '1' })
          await reportIssue(request, { title: 'Demo app reset failed', app_ref: '2' })
          await expect
            .poll(async () => (await trailOf(request, 'trail-new-issue')).length, {
              message: dialect,
            })
            .toBe(2)
          const trail = await trailOf(request, 'trail-new-issue')
          const demoOf = (title: string) => trail.find((row) => row.title === title)?.demo
          expect(demoOf('Live app queue stuck'), dialect).toBe('false')
          expect(demoOf('Demo app reset failed'), dialect).toBe('true')
          await expect
            .poll(
              async () => (await trailOf(request, 'alert-live-apps')).map((alert) => alert.title),
              {
                message: dialect,
              }
            )
            .toEqual(['Live app queue stuck'])
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-008: a many-to-many field only admins may read never reaches the trigger data or the stored run, while one the table opens to members does', async () => {
        await startServerWithSchema(INCIDENT_DESK_AND_HARBOUR_APP, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
        const payments = await createNamed(request, 'teams', 'Payments')
        const checkout = await createNamed(request, 'teams', 'Checkout')
        const amara = await createNamed(request, 'engineers', 'Amara Diallo')
        const opened = await request.post('/api/tables/incidents/records', {
          data: {
            fields: {
              title: 'Card payments declined',
              teams: [payments, checkout],
              on_call: [amara],
            },
          },
        })
        expect(opened.status(), await opened.text()).toBe(201)
        await expect.poll(async () => (await loggedIncidents(request)).length).toBe(1)
        const [entry] = await loggedIncidents(request)
        expect(entry?.teams).toBe(`${payments},${checkout}`)
        expect(entry?.on_call ?? '').toBe('')
        const [run] = await findAutomationRunsByName(executeQuery, 'log-incident')
        const triggerData = (
          typeof run?.triggerData === 'string' ? JSON.parse(run.triggerData) : run?.triggerData
        ) as { readonly record?: Readonly<Record<string, unknown>> } | undefined
        expect(triggerData?.record?.['teams']).toEqual([payments, checkout])
        expect(triggerData?.record).not.toHaveProperty('on_call')
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-009: a field the table declares under an engine column name with a read rule naming admins only is left out of the trigger data and the stored run, while an undeclared engine column is still handed to the run', async () => {
        const { user: nina } = await createAuthenticatedMember({
          email: 'nina.berg@harbour.example',
          name: 'Nina Berg',
        })
        const logged = await request.post('/api/tables/site_visits/records', {
          data: { fields: { place: 'South quay' } },
        })
        expect(logged.status(), await logged.text()).toBe(201)
        const visitId = String(((await logged.json()) as { id: string | number }).id)
        await createAuthenticatedAdmin({ email: 'harbour.master@harbour.example' })
        const corrected = await request.patch(`/api/tables/site_visits/records/${visitId}`, {
          data: { fields: { place: 'South quay, berth 4' } },
        })
        expect(corrected.status(), await corrected.text()).toBe(200)
        await expect.poll(async () => (await loggedVisits(request)).length).toBe(1)
        const [entry] = await loggedVisits(request)
        expect(entry?.visit_id).toBe(visitId)
        expect(entry?.author ?? '').toBe('')
        expect(entry?.author_before ?? '').toBe('')
        const [run] = await findAutomationRunsByName(executeQuery, 'log-site-visit')
        const triggerData = (
          typeof run?.triggerData === 'string' ? JSON.parse(run.triggerData) : run?.triggerData
        ) as
          | {
              readonly record?: Readonly<Record<string, unknown>>
              readonly previousRecord?: Readonly<Record<string, unknown>>
            }
          | undefined
        expect(String(triggerData?.record?.['id'])).toBe(visitId)
        for (const row of [triggerData?.record, triggerData?.previousRecord]) {
          expect(row).not.toHaveProperty('created_by')
          expect(row).not.toHaveProperty('createdBy')
        }
        expect(JSON.stringify(triggerData)).not.toContain(nina.id)
        const steps = await findRunSteps(executeQuery, String(run?.id))
        expect(JSON.stringify(steps)).not.toContain(nina.id)
      })
    }
  )
})
