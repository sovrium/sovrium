/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Record Trigger — condition field resolution
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-RECORD-CONDITION-FIELDS
 * Source: docs/user-stories/as-developer/automations/triggers/record-condition-fields.md
 *
 * ── What is being pinned ─────────────────────────────────────────────────────
 *
 * A record trigger has TWO field-name surfaces, and both are cross-validated against the target
 * table's `fields[]` during schema decode (`src/domain/models/app/index.ts`), so a typo is
 * refused before the app starts: `trigger.watchFields` and `trigger.condition[].field`.
 *
 * At run time `evaluateRecordTriggerCondition` resolves a condition field in memory against the
 * event's record, where an absent VALUE and an absent FIELD are indistinguishable: a name that
 * resolves to `undefined` reads as "empty", so `isEmpty` / `isNull` would answer TRUE on every
 * event and `isNotEmpty` / `isNotNull` would answer FALSE on every event. The two are perfectly
 * distinguishable at CONFIG level, which is where the app refuses the typo.
 *
 * ── Why the refusals below are boot-time and not dialect-parameterized ───────
 *
 * The verdict is reached during schema decode, before a database engine is
 * chosen — the same reason
 * `APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-005` is not parameterized. The
 * RUNTIME half (-003, -004) IS parameterized, because those are the controls
 * that prove this file can observe firing and non-firing at all, and the
 * engine that ships by default is the one worth proving it on.
 */

const projectsTable = {
  id: 1,
  name: 'projects',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
    { id: 3, name: 'archived', type: 'checkbox' as const },
  ],
}

/**
 * One automation that flips `archived` when its trigger condition matches.
 *
 * `watchFields: ['status']` narrows the trigger to status changes so the
 * action's own write to `archived` cannot re-enter the trigger.
 */
type EmptinessOperator = 'isEmpty' | 'isNotEmpty'

const archiveAutomation = (field: string, operator: EmptinessOperator) =>
  ({
    name: 'archive-projects',
    trigger: {
      type: 'record',
      table: 'projects',
      events: ['update'],
      watchFields: ['status'],
      condition: { conditions: [{ field, operator }] },
    },
    actions: [
      {
        name: 'setArchived',
        type: 'record',
        operator: 'update',
        props: {
          table: 'projects',
          data: { archived: true },
          filter: {
            conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' }],
          },
        },
      },
    ],
  }) as const

const appWith = (field: string, operator: EmptinessOperator) =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [projectsTable],
    automations: [archiveAutomation(field, operator)],
  }) as const

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD-CONDITION-FIELDS: boot-time refusal', () => {
  test(
    'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-001: a condition field naming no column is refused at boot (over-firing direction)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: `staus` is a typo of `status` and names no column, paired
      // with `isEmpty` — the operator family that answers TRUE on `undefined`.
      //
      // THEN: the app refuses to start, naming the field, exactly as the sibling `watchFields`
      // rule does.
      await expect(startServerWithSchema(appWith('staus', 'isEmpty'))).rejects.toThrow(
        /'staus'.*does not exist in table 'projects'/
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-002: a condition field naming no column is refused at boot (never-firing direction)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the same typo paired with `isNotEmpty`, whose degraded
      // answer is permanently FALSE.
      //
      // THEN: the app refuses to start. An automation that never runs leaves no failed run, no
      // error and nothing to alert on, so boot is the place to say it.
      await expect(startServerWithSchema(appWith('staus', 'isNotEmpty'))).rejects.toThrow(
        /'staus'.*does not exist in table 'projects'/
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-005: template and system-column condition fields still boot',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN/WHEN: a condition field written as a `{{...}}` template — the
      // shape used throughout the existing record-trigger specs — and one
      // naming a SYSTEM column that exists without appearing in `fields[]`.
      //
      // THEN: both boot AND SERVE. Asserting only that the promise settles would be worthless —
      // `startServerWithSchema` resolves to `undefined`, so any non-rejection satisfies it;
      // hitting the records API proves the app really came up. The refusal keeps the
      // record-action rule's two exemptions rather than comparing against `fields[]` alone:
      // refusing every unrecognised string here would refuse configs that work.
      await startServerWithSchema(appWith('{{record.status}}', 'isNotEmpty'))
      await createAuthenticatedAdmin()
      expect((await request.get('/api/tables/projects/records')).status()).toBe(200)

      await startServerWithSchema(appWith('id', 'isNotEmpty'))
      await createAuthenticatedAdmin()
      expect((await request.get('/api/tables/projects/records')).status()).toBe(200)
    }
  )
})

eachDialect('US-AUTOMATIONS-TRIGGERS-RECORD-CONDITION-FIELDS', (dialect: DatabaseDialect) => {
  test(
    'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-003: a correct condition field fires the automation when it matches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the condition names the REAL column and the record's `status`
      // is non-empty, so `isNotEmpty` is TRUE
      await startServerWithSchema(appWith('status', 'isNotEmpty'), { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Website Redesign', status: 'draft', archived: false } },
      })
      const project = await created.json()

      // WHEN: the watched field changes
      await request.patch(`/api/tables/projects/records/${project.id}`, {
        data: { fields: { status: 'active' } },
      })

      // THEN: the automation fires. This is the positive control the
      // never-firing case (-002) depends on: "no run happened" is worthless
      // evidence unless this file can demonstrate that a run happens at all
      // through exactly this wiring — the same table, trigger, watchFields,
      // operator and action, differing only in the spelling of the field.
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/tables/projects/records/${project.id}`)).json()).fields
              .archived
        )
        .toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-004: a correct condition field does not fire the automation when it does not match',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same real column with `isEmpty`, against a record whose
      // `status` is always non-empty — so the condition is legitimately FALSE
      await startServerWithSchema(appWith('status', 'isEmpty'), { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Website Redesign', status: 'draft', archived: false } },
      })
      const project = await created.json()

      // WHEN: the watched field changes to another non-empty value
      await request.patch(`/api/tables/projects/records/${project.id}`, {
        data: { fields: { status: 'active' } },
      })

      // THEN: the automation does NOT fire. Paired with -003 this proves the
      // harness distinguishes fired from not-fired, which is what makes the
      // never-firing failure mode falsifiable rather than merely asserted.
      const after = await request.get(`/api/tables/projects/records/${project.id}`)
      expect((await after.json()).fields.archived).toBe(false)
    }
  )
})

eachDialect(
  'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-REGRESSION',
  (dialect: DatabaseDialect) => {
    test(
      'APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-REGRESSION: a trigger condition field naming no column never reaches run time',
      { tag: ['@regression', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-001: a condition field naming no column is refused at boot (over-firing direction)', async () => {
          await expect(
            startServerWithSchema(appWith('staus', 'isEmpty'), { databaseEngine: dialect })
          ).rejects.toThrow(/'staus'.*does not exist in table 'projects'/)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-002: a condition field naming no column is refused at boot (never-firing direction)', async () => {
          await expect(
            startServerWithSchema(appWith('staus', 'isNotEmpty'), { databaseEngine: dialect })
          ).rejects.toThrow(/'staus'.*does not exist in table 'projects'/)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-005: template and system-column condition fields still boot', async () => {
          await startServerWithSchema(appWith('{{record.status}}', 'isNotEmpty'), {
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
          expect((await request.get('/api/tables/projects/records')).status()).toBe(200)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-003: a correct condition field fires the automation when it matches', async () => {
          await startServerWithSchema(appWith('status', 'isNotEmpty'), {
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
          const created = await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Website Redesign', status: 'draft', archived: false } },
          })
          const project = await created.json()
          await request.patch(`/api/tables/projects/records/${project.id}`, {
            data: { fields: { status: 'active' } },
          })
          await expect
            .poll(
              async () =>
                (await (await request.get(`/api/tables/projects/records/${project.id}`)).json())
                  .fields.archived
            )
            .toBe(true)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-004: a correct condition field does not fire the automation when it does not match', async () => {
          await startServerWithSchema(appWith('status', 'isEmpty'), { databaseEngine: dialect })
          await createAuthenticatedAdmin()
          const created = await request.post('/api/tables/projects/records', {
            data: { fields: { name: 'Docs Refresh', status: 'draft', archived: false } },
          })
          const project = await created.json()
          await request.patch(`/api/tables/projects/records/${project.id}`, {
            data: { fields: { status: 'active' } },
          })
          const after = await request.get(`/api/tables/projects/records/${project.id}`)
          expect((await after.json()).fields.archived).toBe(false)
        })
      }
    )
  }
)
