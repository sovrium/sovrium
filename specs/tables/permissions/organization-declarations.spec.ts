/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { expectAccepted, expectRefused, warningsOf } from '@/specs/helpers/two-organizations'
import { PORTAL_AUTH, customerPortal } from './_organization-portal'
import { CONTRACTS, PRINTER } from './_organization-printer'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for what an app serving several customers may declare
 *
 * User Story: US-TABLES-PERMISSIONS-ORGANIZATION-DECLARATIONS
 * Source: docs/user-stories/as-developer/tables/permissions/organization-declarations.md
 *
 * `sovrium validate` refuses what would open the records of one customer to
 * another, naming the place, and accepts the same app without it. No server
 * starts and no database is read, so each criterion runs once.
 */

const rulesKeptIn = (bucket: string) => ({ key: 'house-rules.pdf', bucket })

/** An automation reading the house rules, started as `started` says. */
const readingRules = (name: string, bucket: string, started: object) => ({
  name,
  ...started,
  actions: [
    { name: 'read', type: 'pdf', operator: 'inspect', props: { file: rulesKeptIn(bucket) } },
  ],
})

/** What validating an app says of the house rules. */
const aboutRules = async (app: AppEncoded, label: string) =>
  (await warningsOf(app, label)).filter((warning) => warning.includes('house-rules.pdf'))

/** A page of everybody signed in, showing the house rules in a component `visibility` limits. */
const showingRulesTo = (visibility: object): AppEncoded =>
  ({
    ...customerPortal(),
    pages: [
      {
        name: 'house-rules',
        path: '/house-rules',
        access: 'authenticated',
        meta: { lang: 'en-GB', title: 'House rules', description: 'The rules of the house' },
        components: [
          {
            type: 'container',
            visibility,
            children: [{ type: 'file-preview', file: rulesKeptIn('briefs') }],
          },
        ],
      },
    ],
  }) as AppEncoded

/** 056 */
const expectNoWarningWhereStaffAloneLook = async (): Promise<void> => {
  const membersToo = showingRulesTo({ roles: ['admin', 'member'] })
  expect(await aboutRules(membersToo, 'members too')).toHaveLength(1)
  const staffAlone = showingRulesTo({ roles: ['admin'] })
  expect(await aboutRules(staffAlone, 'administrators alone')).toEqual([])
}

/** 047 */
const expectFixedPrivateFilesWarned = async (): Promise<void> => {
  const BY_HER = { trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } } }
  const BY_A_JOB = { organizations: 'all', trigger: { type: 'manual', requiredRole: 'admin' } }
  /** A page and two automations, each naming the house rules kept in `bucket`. */
  const naming = (bucket: string): AppEncoded => {
    const portal = customerPortal()
    return {
      ...portal,
      buckets: [...(portal.buckets ?? []), { name: 'handbooks', public: true }],
      pages: [
        {
          name: 'house-rules',
          path: '/house-rules',
          access: 'authenticated',
          meta: { lang: 'en-GB', title: 'House rules', description: 'The rules of the house' },
          components: [{ type: 'file-preview', file: rulesKeptIn(bucket) }],
        },
      ],
      automations: [
        readingRules('check-rules', bucket, BY_HER),
        readingRules('audit-rules', bucket, BY_A_JOB),
      ] as unknown as AppEncoded['automations'],
    }
  }
  const warned = await aboutRules(naming('briefs'), 'a private bucket')
  expect(warned, 'one for the page, one for the step its people start').toHaveLength(2)
  for (const place of ['house-rules', 'check-rules']) {
    const [warning = ''] = warned.filter((text) =>
      text.replaceAll('house-rules.pdf', '').includes(place)
    )
    for (const word of ['briefs', 'staff', 'public']) expect(warning, place).toContain(word)
  }

  expect(await aboutRules(naming('handbooks'), 'a public bucket')).toEqual([])
  const { organizations: _none, ...auth } = PORTAL_AUTH
  const alone = naming('briefs')
  const withoutOrganizations = {
    ...alone,
    auth,
    automations: alone.automations?.filter(({ name }) => name === 'check-rules'),
  } as AppEncoded
  expect(await aboutRules(withoutOrganizations, 'an app serving none')).toEqual([])
}

type AppTable = NonNullable<AppEncoded['tables']>[number]

/** The portal with one of its tables changed. */
const withTable = (name: string, change: object, extra: Partial<AppEncoded> = {}): AppEncoded => {
  const portal = customerPortal(extra)
  return {
    ...portal,
    tables: portal.tables?.map((table) =>
      table.name === name ? ({ ...table, ...change } as AppTable) : table
    ),
  }
}

/** The portal with one more automation, started by a signed-in member. */
const withAutomation = (automation: object, extra: Partial<AppEncoded> = {}): AppEncoded =>
  customerPortal({
    ...extra,
    automations: [
      {
        name: 'price-task',
        trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
        ...automation,
      } as NonNullable<AppEncoded['automations']>[number],
    ],
  })

/** A code step, computing or reaching records. */
const codeStep = (body: string) => ({
  name: 'compute',
  type: 'code',
  operator: 'runTypescript',
  props: {
    inputData: { hours: '{{trigger.data.hours}}' },
    code: `async function execute(context: CodeContext) { ${body} }`,
  },
})

const COMPUTES = codeStep('return { price: Number(context.inputData.hours) * 80 }')

const REACHES = codeStep(
  "return { found: await context.actions.record.list({ table: 'projects' }) }"
)

/** 025 */
const expectSharedTablesGoOneWay = async (): Promise<void> => {
  const { read: _unsaid, ...silent } = {
    read: 'authenticated',
    create: ['admin'],
    update: ['admin'],
    delete: ['admin'],
  }
  const plans = (change: object) => withTable('plans', { permissions: { ...silent, ...change } })
  for (const [label, app] of Object.entries({
    'a grant': plans({ read: 'authenticated', create: ['admin', 'member'] }),
    'a form': customerPortal({
      forms: [
        {
          id: 1,
          name: 'suggest-plan',
          title: 'Suggest a plan',
          access: { require: 'authenticated' },
          submitTo: { table: 'plans' },
          fields: [{ kind: 'table-field', column: 'name', required: true }],
        },
      ],
    }),
  })) {
    await expectRefused(app, ['plans', 'both read it and add to it'], label)
  }
  // So is one customers change, delete or comment on
  for (const act of ['update', 'delete', 'comment']) {
    await expectRefused(
      plans({ read: 'authenticated', [act]: ['admin', 'member'] }),
      ['plans', `permissions.${act}`],
      act
    )
  }
  // One that does not say who reads it
  await expectRefused(plans({}), ['plans', 'must say who reads it'], 'nobody named')
  // Written by staff alone, or filled by visitors and read by staff, it is accepted
  await expectAccepted(customerPortal(), 'one way')
}

/** 026 */
const expectCustomerTablesStayIn = async (): Promise<void> => {
  const members = ['admin', 'member'] as const
  const grants = { read: members, create: members, update: members, delete: members }
  await expectRefused(
    withTable('meetings', { permissions: { ...grants, read: 'all' } }),
    ['meetings', "permissions.read cannot be 'all'", 'sharedTables'],
    'a grant to everyone'
  )
  await expectRefused(
    withTable('meetings', {
      views: [{ id: 'open', name: 'Open', fields: ['title'], permissions: { public: true } }],
    }),
    ['meetings', 'neither public nor a feed'],
    'a public view'
  )
  await expectRefused(
    withTable(
      'meetings',
      {
        views: [
          {
            id: 'fed',
            name: 'Fed',
            feed: { readAs: 'feeds@agency.example', key: '$env.FEED_KEY', formats: ['csv'] },
          },
        ],
      },
      { env: [{ key: 'FEED_KEY', required: false }] }
    ),
    ['meetings', 'neither public nor a feed'],
    'a feed'
  )
  // So are a form open to everyone filing into them, and an outside database
  await expectRefused(
    customerPortal({
      forms: [
        {
          id: 1,
          name: 'ask-meeting',
          title: 'Ask for a meeting',
          submitTo: { table: 'meetings' },
          fields: [{ kind: 'table-field', column: 'title', required: true }],
        },
      ],
    }),
    ['ask-meeting', 'meetings', 'open to everyone'],
    'an open form'
  )
  await expectRefused(
    withTable(
      'meetings',
      {
        calendarFeed: undefined,
        source: { connection: 'erp', table: 'meetings', primaryKey: 'id' },
      },
      {
        env: [
          { key: 'ERP_USER', required: false },
          { key: 'ERP_PASSWORD', required: false },
        ],
        connections: [
          {
            name: 'erp',
            type: 'postgres',
            props: {
              host: 'erp.agency.example',
              database: 'erp',
              username: '$env.ERP_USER',
              password: '$env.ERP_PASSWORD',
            },
          },
        ],
      }
    ),
    ['meetings', 'outside database'],
    'an outside database'
  )
  // Read by its members, they are accepted
  await expectAccepted(customerPortal(), 'read by members')
}

/** A link from one table to another. */
const linkField = (id: number, to: string, displayField: string) => ({
  id,
  name: 'linked',
  type: 'relationship',
  relatedTable: to,
  relationType: 'many-to-one',
  displayField,
})

/** The fields the portal gives a table. */
const fieldsOf = (name: string) =>
  customerPortal().tables?.find((table) => table.name === name)?.fields ?? []

/** 027 */
const expectSharedLinksOneWay = async (): Promise<void> => {
  await expectRefused(
    withTable('plans', { fields: [...fieldsOf('plans'), linkField(9, 'projects', 'name')] }),
    ['plans', 'projects', 'each belong to one'],
    'a link'
  )
  await expectRefused(
    withTable('plans', {
      fields: [...fieldsOf('plans'), { id: 9, name: 'project_id', type: 'integer' }],
      foreignKeys: [
        {
          name: 'fk_plan_project',
          fields: ['project_id'],
          referencedTable: 'projects',
          referencedFields: ['id'],
        },
      ],
    }),
    ['plans', 'projects', 'each belong to one'],
    'a foreign key'
  )
  // A meeting linking to a plan is accepted
  await expectAccepted(
    withTable('meetings', { fields: [...fieldsOf('meetings'), linkField(9, 'plans', 'name')] }),
    'the link the other way'
  )
}

/** 028 */
const expectNoRecordsInCustomerCode = async (): Promise<void> => {
  const loop = {
    name: 'each',
    type: 'loop',
    operator: 'each',
    props: { items: '{{trigger.data.lines}}', actions: [REACHES] },
  }
  const words = ['price-task', 'compute', 'its code uses actions']
  await expectRefused(withAutomation({ actions: [REACHES] }), words, 'a step')
  await expectRefused(withAutomation({ actions: [loop] }), words, 'a loop')
  const { name: _step, ...action } = REACHES
  await expectRefused(
    withAutomation(
      { actions: [{ name: 'compute', $ref: 'list-projects' }] },
      { actions: [{ name: 'list-projects', action }] as unknown as AppEncoded['actions'] }
    ),
    ['price-task', 'its code uses actions', 'list-projects'],
    'a reusable action'
  )
  // The step that computes is accepted, as is the other in a job of every organisation
  await expectAccepted(withAutomation({ actions: [COMPUTES] }), 'computing')
  await expectAccepted(
    withAutomation({
      organizations: 'all',
      trigger: { type: 'cron', expression: '0 6 * * *' },
      actions: [REACHES],
    }),
    'a job of every organisation'
  )
}

/** 030 */
const expectAgentsAndDatabaseCodeKeptOut = async (): Promise<void> => {
  const assistant = {
    name: 'assistant',
    role: 'admin',
    systemPrompt: 'You help follow the projects.',
    tools: { tables: ['projects'], actions: ['record.list'] },
  } as const
  const withAgent = (change: object): AppEncoded =>
    customerPortal({ agents: [{ ...assistant, ...change }] })
  await expectRefused(
    withAgent({
      permissions: { type: 'agent', trigger: ['admin'] },
      tools: { ...assistant.tools, actions: ['code.runTypescript'] },
    }),
    ['assistant', 'code.runTypescript'],
    'an agent running code'
  )
  await expectRefused(
    withAgent({ schedule: { cron: '0 9 * * MON', taskPrompt: 'Sum the projects up.' } }),
    ['assistant', 'on a schedule', 'projects'],
    'an agent on a schedule'
  )
  // So are a database function customers may call, and a trigger on their table
  const count = {
    name: 'project_count',
    returns: 'bigint',
    language: 'sql',
    body: 'SELECT count(*) FROM projects',
  } as const
  await expectRefused(
    customerPortal({ postgres: { functions: [{ ...count, call: ['admin', 'member'] }] } }),
    ['project_count', 'may be called by customers'],
    'a function customers call'
  )
  await expectRefused(
    customerPortal({
      postgres: {
        functions: [
          {
            name: 'stamp_project',
            returns: 'trigger',
            language: 'plpgsql',
            body: 'BEGIN RETURN NEW; END',
          },
        ],
        triggers: [
          {
            name: 'projects_stamp',
            table: 'projects',
            timing: 'before',
            events: ['insert'],
            function: 'stamp_project',
          },
        ],
      },
    }),
    ['projects_stamp', 'projects'],
    'a trigger on a customer table'
  )
  // Asked by a person, with no code, the assistant is accepted
  await expectAccepted(withAgent({}), 'an assistant people ask')
  await expectAccepted(
    customerPortal({ postgres: { functions: [{ ...count, call: ['admin'] }] } }),
    'a function staff call',
    { DATABASE_URL: 'postgresql://portal@127.0.0.1:5432/portal' }
  )
}

/** 031 */
const expectOrganizationNameReserved = async (): Promise<void> => {
  const named = { id: 9, name: 'organization', type: 'single-line-text' }
  const adding = (name: string) =>
    withTable(name, {
      fields: [
        ...(customerPortal().tables?.find((table) => table.name === name)?.fields ?? []),
        named,
      ],
    })
  await expectRefused(
    adding('meetings'),
    ['meetings', '"organization"', 'Rename the field'],
    'on a customer table'
  )
  // The plans, which belong to none, may
  await expectAccepted(adding('plans'), 'on a shared table')
}

/** The shop, the person handling a contract required on it or not. */
const withHandler = (required: boolean): AppEncoded => ({
  ...PRINTER,
  tables: (PRINTER.tables ?? []).map((table) =>
    table.name === 'contracts'
      ? {
          ...CONTRACTS,
          fields: CONTRACTS.fields.map((field) =>
            field.type === 'user' ? { ...field, required } : field
          ),
        }
      : table
  ),
})

/** 035 */
const expectKeptTableNeedsNobody = async (): Promise<void> => {
  await expectRefused(
    withHandler(true),
    ['"contracts" declares legalKeep', 'handled_by'],
    'a kept contract nobody may be missing from'
  )
  await expectAccepted(withHandler(false), 'a kept contract its person may leave')
}

test.describe('US-TABLES-PERMISSIONS-ORGANIZATION-DECLARATIONS: What an app may not declare', () => {
  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-025: a shared table goes one way and says who reads it',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the plans staff write, and the withdrawals customers may send
      // WHEN: the plans may also be added to by customers, by a grant or by a form
      // THEN: each is refused, naming the table
      await expectSharedTablesGoOneWay()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-026: a customer table is opened to no visitor and lives in the app database',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the meetings of each organisation, read by its members
      // WHEN: they are opened to everyone, by a grant, a public view or a feed
      // THEN: each is refused, naming the table and the way out
      await expectCustomerTablesStayIn()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-027: a shared table links to no customer table, which may link to it',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the plans every organisation shares, and the projects of each
      // WHEN: a plan links to a project, by a link or by a foreign key
      // THEN: each is refused, naming both tables
      await expectSharedLinksOneWay()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-028: code reaching records is refused in what a customer starts',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a step pricing hours, and one listing projects from its code
      // WHEN: a member may start the second, directly, in a loop or as a reusable action
      // THEN: each is refused, naming the automation and the step
      await expectNoRecordsInCustomerCode()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-030: an agent running code or on a schedule, and database code, reach no customer table',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an assistant for the projects
      // WHEN: it may run code, or works on a schedule
      // THEN: each is refused, naming the agent
      await expectAgentsAndDatabaseCodeKeptOut()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-031: a customer table declares no field named organization',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the plans of the agency and the meetings of each organisation
      // WHEN: the meetings declare a field named organization
      // THEN: they are refused, naming the field and the table
      await expectOrganizationNameReserved()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-047: validate warns of a fixed file only staff would read',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a page and an automation of its people, each naming a fixed file of a private bucket
      // WHEN: the app is validated; then with a public bucket, and serving no organisations
      // THEN: it is accepted, each place warned of with its bucket and the way out; the others earn nothing
      await expectFixedPrivateFilesWarned()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-056: validate warns of no fixed file in a component only administrators see',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a page showing a fixed file of a private bucket in a component limited by role
      // WHEN: the app is validated with members among the roles, then with administrators alone
      // THEN: the first is warned of, and the second is not
      await expectNoWarningWhereStaffAloneLook()
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-035: a table declaring legalKeep is refused a required person field, and accepted once the field may be empty',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an app whose kept contracts require the person who handles them
      // WHEN: the app is checked
      // THEN: it is refused, naming the table and the field, and accepted once the field may be empty
      await expectKeptTableNeedsNobody()
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

test(
  'APP-TABLES-ORGANIZATION-DECLARATIONS-REGRESSION: what would open a customer table is refused before the app starts',
  { tag: ['@regression', '@domain:tables'] },
  async () => {
    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-025: a shared table goes one way', async () => {
      await expectSharedTablesGoOneWay()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-026: a customer table is not opened', async () => {
      await expectCustomerTablesStayIn()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-027: links from a shared table', async () => {
      await expectSharedLinksOneWay()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-028: code in what a customer starts', async () => {
      await expectNoRecordsInCustomerCode()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-030: agents and database code', async () => {
      await expectAgentsAndDatabaseCodeKeptOut()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-031: the reserved field name', async () => {
      await expectOrganizationNameReserved()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-047: a fixed file only staff would read', async () => {
      await expectFixedPrivateFilesWarned()
    })

    await test.step('APP-TABLES-ORGANIZATION-ISOLATION-056: a component administrators alone see', async () => {
      await expectNoWarningWhereStaffAloneLook()
    })

    await test.step('APP-TABLES-ORGANIZATION-DOOR-035: a kept table needs nobody', async () => {
      await expectKeptTableNeedsNobody()
    })
  }
)
