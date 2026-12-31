/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { StorageService } from '@/application/ports/services/storage-service'
import { NAMES_NO_FILE } from '@/application/use-cases/buckets/files-named-by'
import { DatabaseError } from '@/domain/errors'
import { APPROVAL_LOCK_REFUSAL } from '@/domain/errors/approval-lock-error'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  versionChangeOf,
  versionValuesBefore,
  type VersionEntry,
} from '@/domain/models/app/tables/record-version-service'
import { keepOfferedLinkTargets } from './link-selection-copy'
import { offeredConditionsFor } from './link-selection-offer'
import { refuseUnreadableLinkTargets, type LinkTargetWrite } from './link-target-check'
import { listFilterForReader } from './list-filter-for-reader'
import { keepOfferedChildLinks } from './record-duplicate-programs'
import { updateRecordProgram } from './write-record-programs'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { LinkSelection } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'

type Row = Readonly<Record<string, unknown>>
type Node = { field?: string; operator?: string; value?: unknown; and?: Node[]; or?: Node[] }

/** The few operators these tests filter by, evaluated on a stored row. */
const matches = (row: Row, node: Node): boolean => {
  if (node.and !== undefined) return node.and.every((child) => matches(row, child))
  if (node.or !== undefined) return node.or.some((child) => matches(row, child))
  const stored = row[node.field ?? '']
  if (node.operator === 'in') return (node.value as unknown[]).map(String).includes(String(stored))
  return node.value !== null && String(stored) === String(node.value)
}

/** A database of `tables`, counting the reads and keeping the filters it is asked. */
const database = (tables: Readonly<Record<string, readonly Row[]>>) => {
  const reads: Node[] = []
  const layer = Layer.mergeAll(
    Layer.succeed(TableRepository, {
      listRecords: (config: { tableName: string; filter?: Node }) => {
        reads.push(config.filter ?? {})
        const rows = tables[config.tableName] ?? []
        return Effect.succeed(rows.filter((row) => matches(row, config.filter ?? {})))
      },
      getRecord: (_: unknown, tableName: string, id: string) =>
        Effect.succeed((tables[tableName] ?? []).find((row) => String(row['id']) === id) ?? null),
    } as unknown as TableRepository['Service']),
    Layer.succeed(DataSourceRepository, {} as unknown as DataSourceRepository['Service']),
    Layer.succeed(
      SignatureRequestRepository,
      {} as unknown as SignatureRequestRepository['Service']
    ),
    Layer.succeed(AuthRepository, {} as unknown as AuthRepository['Service'])
  )
  return { reads, layer }
}

/** The deals app: a company link limited to the active companies view. */
const appOf = (companyRead: unknown, selection: unknown = { view: 'active' }): App =>
  ({
    name: 'pipeline',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'companies',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
        ],
        permissions: { read: companyRead },
        views: [
          {
            id: 'active',
            name: 'Active',
            filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
          },
        ],
      },
      {
        id: 2,
        name: 'deals',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            relationType: 'many-to-one',
            ...(selection === null ? {} : { selection }),
          },
        ],
      },
    ],
  }) as unknown as App

const session = { userId: 'u1' } as unknown as UserSession
const member: LinkReader = { session, role: 'member', groups: [] }

const companies = [
  { id: 1, name: 'Acme', status: 'active' },
  { id: 2, name: 'Cobalt', status: 'churned' },
]

/** The check's answer: `'ok'`, or the refusal's tag and message. */
const judge = (
  app: App,
  writes: readonly LinkTargetWrite[],
  /** `null`: a write no person makes. */
  reader: LinkReader | null = member,
  tables: Readonly<Record<string, readonly Row[]>> = { companies }
) => {
  const db = database(tables)
  const answer = Effect.runPromise(
    refuseUnreadableLinkTargets({
      app,
      session,
      tableName: 'deals',
      writes,
      reader: reader ?? undefined,
    }).pipe(
      Effect.as('ok' as const),
      Effect.catch((error: { _tag: string; message: string }) =>
        Effect.succeed(`${error._tag}: ${error.message}`)
      ),
      Effect.provide(db.layer),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { answer, reads: db.reads }
}

const MISSING = 'ForeignKeyViolationError: referenced company does not exist'
const UNOFFERED = 'ValidationError: company: the linked record is not one this field offers'

describe('the order of the checks: read first, then the selection', () => {
  test('readable and offered: accepted', async () => {
    expect(await judge(appOf('authenticated'), [{ fields: { company: '1' } }]).answer).toBe('ok')
  })

  test('readable and not offered: refused 400, naming the field', async () => {
    expect(await judge(appOf('authenticated'), [{ fields: { company: '2' } }]).answer).toBe(
      UNOFFERED
    )
  })

  test('unreadable, offered or not: answered exactly as a record that does not exist', async () => {
    const hidden = appOf(['admin'])
    expect(await judge(hidden, [{ fields: { company: '1' } }]).answer).toBe(MISSING)
    expect(await judge(hidden, [{ fields: { company: '2' } }]).answer).toBe(MISSING)
    expect(await judge(hidden, [{ fields: { company: '99' } }]).answer).toBe(MISSING)
  })

  test('a key that does not exist is answered as missing, never as not offered', async () => {
    expect(await judge(appOf('authenticated'), [{ fields: { company: '99' } }]).answer).toBe(
      MISSING
    )
  })
})

describe('only what a write adds is judged', () => {
  test('a key the record holds already is kept, though it has left the view', async () => {
    const deals = [{ id: 5, name: 'Pilot', company: 2 }]
    const write = { fields: { company: '2', name: 'Pilot 2' }, recordId: '5' }
    const result = judge(appOf('authenticated'), [write], member, { companies, deals })
    expect(await result.answer).toBe('ok')
  })

  test('a batch is refused whole when one of its rows adds an unoffered key', async () => {
    const writes = [{ fields: { company: '1' } }, { fields: { company: '2' } }]
    expect(await judge(appOf('authenticated'), writes).answer).toBe(UNOFFERED)
  })
})

describe('whose writes are judged', () => {
  test('a write no person makes, and a run writing as the app, are not', async () => {
    const app = appOf('authenticated')
    expect(await judge(app, [{ fields: { company: '2' } }], null).answer).toBe('ok')
    const run: LinkReader = { ...member, writesAsApp: true }
    expect(await judge(app, [{ fields: { company: '2' } }], run).answer).toBe('ok')
  })

  test('an admin is judged too: the selection is not a read rule', async () => {
    const admin: LinkReader = { session, role: 'admin', groups: [] }
    expect(await judge(appOf('authenticated'), [{ fields: { company: '2' } }], admin).answer).toBe(
      UNOFFERED
    )
  })
})

describe('cost', () => {
  test('a link with no selection reads nothing more', async () => {
    const result = judge(appOf('authenticated', null), [{ fields: { company: '2' } }])
    expect(await result.answer).toBe('ok')
    expect(result.reads).toHaveLength(0)
  })

  test('many rows adding many keys are judged in one read', async () => {
    const many = Array.from({ length: 300 }, (_, index) => ({ id: index + 1, status: 'active' }))
    const writes = many.map((row) => ({ fields: { company: String(row.id) } }))
    const result = judge(appOf('authenticated'), writes, member, { companies: many })
    expect(await result.answer).toBe('ok')
    expect(result.reads).toHaveLength(1)
  })
})

/**
 * A restore writes, as ONE update of the record, the version's value of every
 * field it may write that differs today (`versionChangeOf`); the update judges
 * that change as a `PATCH` with the same values. These cases build the change
 * the restore route builds and hand it to the update's base write, through the
 * check the update runs on it.
 */
const restoreOf = (
  app: App,
  entries: readonly VersionEntry[],
  current: Row,
  tables: Readonly<Record<string, readonly Row[]>>
) => {
  // The first entry's version, rebuilt backwards from the record as it stands.
  const version = versionValuesBefore(current, entries, entries[0]!.id)
  const change = versionChangeOf({
    ...{ app, tableName: 'deals', readsWhole: () => true, version, current },
  })
  return judge(app, [{ fields: change.candidates, recordId: String(current['id']) }], member, {
    ...tables,
    deals: [current],
  })
}

/** Deal 5 created, then changed once: the change found `before` and left `after`. */
const changedOnce = (before: Row, after: Row): readonly VersionEntry[] => [
  { id: 'e1', action: 'create', changes: {} },
  { id: 'e2', action: 'update', changes: { before, after } },
]

describe('a restore is judged as the update it is', () => {
  test('a link the restore adds that the selection no longer offers refuses it whole', async () => {
    // The version linked Cobalt, active then; Cobalt has since churned.
    const entries = changedOnce({ company: 2 }, { company: 1 })
    const current = { id: 5, name: 'Pilot', company: 1 }
    const answer = restoreOf(appOf('authenticated'), entries, current, { companies }).answer
    expect(await answer).toBe(UNOFFERED)
  })

  test('the link the record holds today is not judged: restoring other fields keeps it', async () => {
    const entries = changedOnce({ name: 'Pilot' }, { name: 'Pilot 3' })
    const current = { id: 5, name: 'Pilot 3', company: 2 }
    expect(await restoreOf(appOf('authenticated'), entries, current, { companies }).answer).toBe(
      'ok'
    )
  })

  test('a link the restore adds to a record she may not read is answered as missing', async () => {
    const entries = changedOnce({ company: 2 }, { company: 1 })
    const current = { id: 5, name: 'Pilot', company: 1 }
    const answer = restoreOf(appOf(['admin']), entries, current, { companies }).answer
    expect(await answer).toBe(MISSING)
  })

  test('$record is read on the record as the restore leaves it', async () => {
    // The company must carry the deal's name. Today the deal is "Acme" and links
    // Acme; the version restored both renames it "Cobalt" and links Cobalt.
    const byName = { filter: { field: 'name', operator: 'equals', value: '$record.name' } }
    const named = [
      { id: 1, name: 'Acme', status: 'active' },
      { id: 2, name: 'Cobalt', status: 'active' },
    ]
    const app = appOf('authenticated', byName)
    const both = changedOnce({ name: 'Cobalt', company: 2 }, { name: 'Acme', company: 1 })
    const current = { id: 5, name: 'Acme', company: 1 }
    expect(await restoreOf(app, both, current, { companies: named }).answer).toBe('ok')
    // The version linked Cobalt under the name "Acme": restoring only the link
    // judges it on the name the record keeps, and refuses it.
    const linkOnly = changedOnce({ company: 2 }, { company: 1 })
    expect(await restoreOf(app, linkOnly, current, { companies: named }).answer).toBe(UNOFFERED)
  })
})

/** The update's base write, its own statement refusing as an approval lock does. */
const frozenUpdate = (company: string) => {
  const deals = [{ id: 5, name: 'Pilot', company: 1 }]
  const writes: string[] = []
  const layer = Layer.mergeAll(
    Layer.succeed(TableRepository, {
      listRecords: (config: { tableName: string; filter?: Node }) =>
        Effect.succeed(
          ((config.tableName === 'deals' ? deals : companies) as readonly Row[]).filter((row) =>
            matches(row, config.filter ?? {})
          )
        ),
      getRecord: (_: unknown, tableName: string, id: string) =>
        Effect.succeed(
          tableName === 'deals' ? (deals.find((row) => String(row.id) === id) ?? null) : null
        ),
      updateRecord: () => {
        writes.push('update')
        return Effect.fail(new DatabaseError(APPROVAL_LOCK_REFUSAL))
      },
    } as unknown as TableRepository['Service']),
    Layer.succeed(DataSourceRepository, {} as unknown as DataSourceRepository['Service']),
    Layer.succeed(AutomationApprovalRepository, {} as AutomationApprovalRepository['Service']),
    Layer.succeed(AutomationRunRepository, {} as AutomationRunRepository['Service']),
    Layer.succeed(
      SignatureRequestRepository,
      {} as unknown as SignatureRequestRepository['Service']
    ),
    Layer.succeed(AuthRepository, {} as unknown as AuthRepository['Service']),
    Layer.succeed(StorageService, {} as unknown as StorageService['Service'])
  )
  const answer = Effect.runPromise(
    updateRecordProgram(session, 'deals', '5', {
      ...{ fields: { company }, app: appOf('authenticated'), linkReader: member },
      filesNamedBy: NAMES_NO_FILE,
    }).pipe(
      Effect.as('ok' as const),
      Effect.catch((error: { _tag: string; message: string }) =>
        Effect.succeed(`${error._tag}: ${error.message}`)
      ),
      Effect.provide(layer),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { answer, writes }
}

describe('the order of the answers on a frozen record', () => {
  test('a link the selection does not offer is refused before the write meets the lock', async () => {
    const result = frozenUpdate('2')
    expect(await result.answer).toBe(UNOFFERED)
    expect(result.writes).toHaveLength(0)
  })

  test('an offered link reaches the write, which the lock refuses', async () => {
    const result = frozenUpdate('1')
    expect(await result.answer).toBe(`DatabaseError: ${APPROVAL_LOCK_REFUSAL}`)
    expect(result.writes).toHaveLength(1)
  })
})

describe('$record values', () => {
  const byName = { filter: { field: 'name', operator: 'equals', value: '$record.name' } }

  test('are read on the record as the write leaves it, and bound as values', async () => {
    const shaped = "Acme' OR '1'='1"
    const result = judge(appOf('authenticated', byName), [
      { fields: { name: shaped, company: '1' } },
    ])
    expect(await result.answer).toBe(UNOFFERED)
    expect(JSON.stringify(result.reads[0])).toContain(JSON.stringify(shaped))
    expect(
      await judge(appOf('authenticated', byName), [{ fields: { name: 'Acme', company: '1' } }])
        .answer
    ).toBe('ok')
  })
})

describe('a $record value the writer reads masked', () => {
  test('is read as blank, so the condition reading it matches no record', async () => {
    const byName = { filter: { field: 'name', operator: 'equals', value: '$record.name' } }
    const base = appOf('authenticated', byName) as unknown as {
      readonly tables: readonly Record<string, unknown>[]
    }
    const [related, deals] = base.tables
    const app = {
      ...base,
      tables: [
        related,
        { ...deals, dataProtection: [{ detect: 'iban', fields: ['name'], action: 'mask' }] },
      ],
    } as unknown as App
    // The same write is offered to a writer reading the name whole.
    const whole = appOf('authenticated', byName)
    expect(await judge(whole, [{ fields: { name: 'Acme', company: '1' } }]).answer).toBe('ok')
    const masked = judge(app, [{ fields: { name: 'Acme', company: '1' } }])
    expect(await masked.answer).toBe(UNOFFERED)
    expect(masked.reads.some((read) => JSON.stringify(read).includes('"Acme"'))).toBe(false)
  })
})

describe('the check and the records list decide alike', () => {
  test('a condition on a translatable field is compared as the list compares it', async () => {
    const base = appOf('authenticated', {
      filter: { field: 'name', operator: 'equals', value: 'Acme' },
    }) as unknown as {
      readonly tables: readonly { readonly name: string; readonly fields: readonly unknown[] }[]
    }
    const app = {
      ...base,
      languages: { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] },
      tables: base.tables.map((table) =>
        table.name === 'companies'
          ? {
              ...table,
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', translatable: true },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
            }
          : table
      ),
    } as unknown as App
    const result = judge(app, [{ fields: { company: '1' } }])
    await result.answer
    const asked = {
      and: [
        { field: 'name', operator: 'equals', value: 'Acme' },
        { field: 'id', operator: 'in', value: ['1'] },
      ],
    }
    const listed = await Effect.runPromise(
      listFilterForReader({ app, tableName: 'companies', filter: asked }, member).pipe(
        Effect.provide(database({ companies }).layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(JSON.stringify(listed)).not.toBe(JSON.stringify(asked))
    expect(result.reads).toContainEqual(listed as Node)
  })
})

describe('the masked rewrite, whatever the config', () => {
  test('a field the writer reads masked is never compared with its stored text', async () => {
    const base = appOf('authenticated', {
      filter: { field: 'name', operator: 'equals', value: 'Acme' },
    }) as unknown as { readonly tables: readonly Record<string, unknown>[] }
    const [related, deals] = base.tables
    const app = {
      ...base,
      tables: [
        { ...related, dataProtection: [{ detect: 'iban', fields: ['name'], action: 'mask' }] },
        deals,
      ],
    } as unknown as App
    const result = judge(app, [{ fields: { company: '1' } }])
    expect(await result.answer).toBe(UNOFFERED)
    const raw = JSON.stringify({ field: 'name', operator: 'equals', value: 'Acme' })
    expect(result.reads.some((read) => JSON.stringify(read).includes(raw))).toBe(false)
  })
})

describe('a blank $record value', () => {
  const eitherBranch = {
    filter: {
      or: [
        { field: 'name', operator: 'equals', value: '$record.name' },
        { field: 'status', operator: 'equals', value: 'active' },
      ],
    },
  }

  test('matches no record, while the other branch of an or still offers its own', async () => {
    const app = appOf('authenticated', eitherBranch)
    expect(await judge(app, [{ fields: { company: '1' } }]).answer).toBe('ok')
    expect(await judge(app, [{ fields: { company: '2' } }]).answer).toBe(UNOFFERED)
  })
})

describe('the picker and the write ask one function', () => {
  test('the conditions the write reads by are the offered conditions, the keys added', async () => {
    const app = appOf('authenticated', {
      view: 'active',
      filter: { field: 'name', operator: 'equals', value: '$record.name' },
    })
    const related = app.tables!.find((table) => table.name === 'companies')!
    const selection = (app.tables![1]!.fields[1] as unknown as { selection: LinkSelection })
      .selection
    const offered = offeredConditionsFor({
      app,
      tableName: 'deals',
      link: { related, selection },
      reader: member,
      facts: {
        reader: { userId: 'u1', role: 'member' },
        clock: { today: '2026-10-09', now: '2026-10-09T15:30:00.000Z', zone: 'UTC' },
      },
      record: { name: 'Acme' },
    })
    const result = judge(app, [{ fields: { name: 'Acme', company: '1' } }])
    expect(await result.answer).toBe('ok')
    expect(result.reads).toContainEqual({
      and: [...(offered ?? []), { field: 'id', operator: 'in', value: ['1'] }],
    } as Node)
  })
})

describe('a duplicate', () => {
  test('carries no link the selection no longer offers, and every other value', async () => {
    const rows = await Effect.runPromise(
      keepOfferedLinkTargets({
        app: appOf('authenticated'),
        session,
        tableName: 'deals',
        rows: [
          { name: 'Kept', company: 1 },
          { name: 'Dropped', company: 2 },
        ],
        reader: member,
      }).pipe(Effect.provide(database({ companies }).layer), withinReach(NEUTRAL_REACH))
    )
    expect(rows).toEqual([{ name: 'Kept', company: 1 }, { name: 'Dropped' }])
  })
})

/** Projects whose tasks pick one of their own project's milestones. */
const plannerApp = {
  name: 'planner',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'projects', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    {
      id: 2,
      name: 'milestones',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      id: 3,
      name: 'tasks',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'milestone',
          type: 'relationship',
          relatedTable: 'milestones',
          relationType: 'many-to-one',
          selection: {
            filter: { field: 'project', operator: 'equals', value: '$record.project' },
          },
        },
      ],
    },
  ],
} as unknown as App

describe('a child copied with its parent', () => {
  test("reads $record.<link to the parent> as the parent's copy, keeping what it offers", async () => {
    // Project 99 is the copy; milestone 1 belongs to it, milestone 2 to another project.
    const milestones = [
      { id: 1, name: 'Copy kickoff', project: 99 },
      { id: 2, name: 'Other kickoff', project: 5 },
    ]
    const caller = {
      ...{ app: plannerApp, session, userRole: 'member', userGroups: [] },
      linkReader: member,
    }
    const rows = await Effect.runPromise(
      keepOfferedChildLinks(
        caller,
        {
          table: 'tasks',
          field: 'project',
          payloads: [
            { name: 'Kept', milestone: 1 },
            { name: 'Dropped', milestone: 2 },
          ],
        },
        99
      ).pipe(Effect.provide(database({ milestones }).layer), withinReach(NEUTRAL_REACH))
    )
    expect(rows).toEqual([
      { name: 'Kept', milestone: 1, project: 99 },
      { name: 'Dropped', project: 99 },
    ])
  })
})

describe('a relative date in the selection view', () => {
  test('reaches the records query as the day of the write, not as text', async () => {
    const app = appOf('authenticated')
    const companiesTable = app.tables![0] as unknown as {
      views: { filters: unknown }[]
      fields: unknown[]
    }
    const dated = {
      ...app,
      tables: [
        {
          ...companiesTable,
          fields: [...companiesTable.fields, { id: 3, name: 'since', type: 'date' }],
          views: [
            {
              id: 'active',
              name: 'Active',
              filters: { field: 'since', operator: 'lessThanOrEqual', value: '$today' },
            },
          ],
        },
        app.tables![1],
      ],
    } as unknown as App
    const db = database({ companies })
    await Effect.runPromise(
      refuseUnreadableLinkTargets({
        app: dated,
        session,
        tableName: 'deals',
        writes: [{ fields: { company: '1' } }],
        reader: member,
      }).pipe(
        Effect.ignore,
        Effect.provide(db.layer),
        Effect.provideService(ProcessEnv, { SOVRIUM_DEV_CLOCK: '2026-10-09T15:30:00Z' }),
        withinReach(NEUTRAL_REACH)
      )
    )
    const asked = JSON.stringify(db.reads)
    expect(asked).toContain('"value":"2026-10-09"')
    expect(asked).not.toContain('$today')
  })
})
