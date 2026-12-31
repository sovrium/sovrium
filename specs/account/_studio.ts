/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tableReference } from '@/specs/fixtures/organizations-core'
import { readJson } from '@/specs/helpers/two-organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'

/**
 * What the two specs of an organisation's end share: the app of a design studio
 * and the steps of a scene each criterion is told with.
 *
 * `specs/account/organization-lifecycle.spec.ts` exports, closes and erases its
 * organisations; `specs/account/organization-closing.spec.ts` follows what was
 * under way in one as it closes. A step used by one of them alone stays there.
 */

export type Organization = TenantScene['organizations']['a']

export type Automation = NonNullable<AppEncoded['automations']>[number]

export const MEMBERS = {
  read: ['admin', 'member'],
  create: ['admin', 'member'],
  update: ['admin', 'member'],
  delete: ['admin', 'member'],
  comment: ['admin', 'member'],
} as const

export const LEGAL_KEEP = { years: 10, field: 'issued_on' } as const

/** The studio's app: the projects of each customer, and the invoices the law keeps. */
export const studio = (change: Partial<AppEncoded> = {}): AppEncoded => ({
  name: 'design-studio',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    apiKeys: true,
    deviceAuthorization: true,
    organizations: { creation: 'members' },
  },
  buckets: [
    {
      name: 'documents',
      permissions: {
        upload: 'authenticated',
        download: 'authenticated',
        sign: 'authenticated',
        delete: 'authenticated',
      },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-line-text' },
        { id: 3, name: 'starts_at', type: 'datetime' },
        { id: 4, name: 'brief', type: 'single-attachment', bucket: 'documents' },
      ],
      calendarFeed: { start: 'starts_at', title: 'name' },
      permissions: MEMBERS,
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'issued_on', type: 'date' },
        { id: 3, name: 'document', type: 'single-attachment', bucket: 'documents' },
        {
          id: 4,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      legalKeep: LEGAL_KEEP,
      permissions: MEMBERS,
    },
  ],
  automations: [
    {
      name: 'order-print',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { ordered: '{{trigger.data.title}}' } },
        },
      ],
    },
  ],
  ...change,
})

export const recordsPath = (table: string, id?: string) =>
  `/api/tables/${table}/records${id === undefined ? '' : `/${id}`}`

export interface MyOrganizations {
  readonly organizations: readonly { readonly id: string }[]
  readonly active: string | null
  readonly canCreate: boolean
}

export const hersOf = ({ request }: ScenePerson) =>
  readJson<MyOrganizations>(request, '/api/organizations')

/** A row as one text, the bytes of a stored file read as text too. */
export const rowText = (row: Readonly<Record<string, unknown>>): string =>
  Object.values(row)
    .map((value) =>
      value instanceof Uint8Array
        ? Buffer.from(value).toString('latin1')
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value)
    )
    .join(' | ')

/** The statements that make one kind of write on a table fail, and stop doing so. */
export const holdWrites = (
  dialect: TenantScene['dialect'],
  event: 'INSERT' | 'UPDATE' | 'DELETE',
  table: string
) => {
  const name = `hold_${table.replace('.', '_')}`
  const on = tableReference(dialect, table)
  return dialect === 'sqlite'
    ? {
        hold: [
          `CREATE TRIGGER ${name} BEFORE ${event} ON ${on}
           BEGIN SELECT RAISE(ABORT, 'held for now'); END`,
        ],
        release: [`DROP TRIGGER ${name}`],
      }
    : {
        hold: [
          `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS
           $$ BEGIN RAISE EXCEPTION 'held for now'; END $$`,
          `CREATE TRIGGER ${name} BEFORE ${event} ON ${on}
           FOR EACH ROW EXECUTE FUNCTION ${name}()`,
        ],
        release: [`DROP TRIGGER ${name} ON ${on}`, `DROP FUNCTION ${name}()`],
      }
}

export const DELIVERIES = '/api/tables/projects/webhooks/to-accounts/deliveries'

/**
 * The same scene with a fresh cast: two more organisations and people of their
 * own, so each step of the regression closes and erases what it alone filled.
 * `adminOwner` owns the new second one too; `oneOwner` leaves it to `ownerB` alone.
 */
export const recast = async (
  scene: TenantScene,
  subject: string,
  { adminOwner, oneOwner }: { readonly adminOwner?: ScenePerson; readonly oneOwner?: true } = {}
): Promise<TenantScene> => {
  const person = (name: string) => scene.addPerson(`${name}-${subject}`)
  const people = {
    ownerA: await person('ownerA'),
    memberA: await person('memberA'),
    ownerB: await person('ownerB'),
    memberB: await person('memberB'),
    both: await person('both'),
    none: await person('none'),
    admin: scene.people.admin,
    ...(adminOwner === undefined ? {} : { adminOwner }),
  }
  const organizations = {
    a: await scene.createOrganization(`First ${subject}`, [
      [people.ownerA, 'owner'],
      [people.memberA, 'member'],
      [people.both, 'member'],
    ]),
    b: await scene.createOrganization(`Second ${subject}`, [
      [people.ownerB, 'owner'],
      [people.memberB, 'member'],
      [people.both, oneOwner ? 'member' : 'owner'],
      ...(adminOwner === undefined ? [] : [[adminOwner, 'owner'] as const]),
    ]),
  }
  for (const one of [people.ownerA, people.memberA, people.both]) {
    await scene.workIn(one, organizations.a)
  }
  const inB = [people.ownerB, people.memberB, ...(adminOwner === undefined ? [] : [adminOwner])]
  for (const one of inB) await scene.workIn(one, organizations.b)
  return Object.create(scene, {
    organizations: { value: organizations },
    people: { value: people },
  }) as TenantScene
}
