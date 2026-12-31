/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AppEncoded } from '@/domain/models/app'

/**
 * The customer portal the organisation specs boot
 * (`organization-isolation.spec.ts` and the specs beside it): an agency follows
 * the projects of its customers, each customer an organisation of the app.
 *
 * - `projects`, `tasks`, `meetings`, `sites` and `visits` hold each customer's
 *   own records, the last two with fields computed over each other;
 * - `plans` is the agency's price book, written by staff and read by every
 *   customer; `help_articles` is written by staff and open to visitors;
 * - `withdrawal_requests` is where anyone may ask to withdraw, and only staff
 *   read what was asked.
 *
 * Every signed-in person holds the app role `member`; staff hold `admin`.
 */

type Table = NonNullable<AppEncoded['tables']>[number]

/** What a customer table allows: its people everything, staff too as far as roles go. */
const CUSTOMER_GRANTS = {
  read: ['admin', 'member'],
  create: ['admin', 'member'],
  update: ['admin', 'member'],
  delete: ['admin', 'member'],
  comment: ['admin', 'member'],
  share: ['admin', 'member'],
} as const

/** What a table written by staff alone allows. */
const STAFF_WRITES = { create: ['admin'], update: ['admin'], delete: ['admin'] } as const

export const PROJECTS: Table = {
  id: 1,
  name: 'projects',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text', required: true },
    { id: 2, name: 'code', type: 'single-line-text' },
    { id: 3, name: 'status', type: 'single-select', options: ['open', 'done'] },
    { id: 4, name: 'budget', type: 'integer' },
    { id: 5, name: 'brief', type: 'single-attachment', bucket: 'briefs' },
    { id: 6, name: 'plan', type: 'sheet' },
  ],
  views: [
    {
      id: 'open-projects',
      name: 'Open projects',
      filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
    },
    { id: 'by-status', name: 'By status', groupBy: { field: 'status' } },
  ],
  permissions: CUSTOMER_GRANTS,
}

export const TASKS: Table = {
  id: 2,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    {
      id: 2,
      name: 'project',
      type: 'relationship',
      relatedTable: 'projects',
      relationType: 'many-to-one',
      displayField: 'name',
      readState: true,
      selection: { filter: { field: 'status', operator: 'equals', value: 'open' } },
    },
  ],
  permissions: CUSTOMER_GRANTS,
}

export const MEETINGS: Table = {
  id: 3,
  name: 'meetings',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    { id: 2, name: 'starts_at', type: 'datetime' },
  ],
  calendarFeed: { start: 'starts_at', title: 'title' },
  permissions: CUSTOMER_GRANTS,
}

/** A building site, with two figures computed over the visits made to it. */
export const SITES: Table = {
  id: 7,
  name: 'sites',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text', required: true },
    {
      id: 2,
      name: 'visits',
      type: 'relationship',
      relatedTable: 'visits',
      relationType: 'one-to-many',
      foreignKey: 'site',
    },
    { id: 3, name: 'visit_count', type: 'count', relationshipField: 'visits' },
    {
      id: 4,
      name: 'hours_total',
      type: 'rollup',
      relationshipField: 'visits',
      relatedField: 'hours',
      aggregation: 'SUM',
    },
  ],
  permissions: CUSTOMER_GRANTS,
}

/** A visit to a building site, carrying the name of the site it links to. */
export const VISITS: Table = {
  id: 8,
  name: 'visits',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    { id: 2, name: 'hours', type: 'integer' },
    {
      id: 3,
      name: 'site',
      type: 'relationship',
      relatedTable: 'sites',
      relationType: 'many-to-one',
      displayField: 'name',
    },
    {
      id: 4,
      name: 'site_name',
      type: 'lookup',
      relationshipField: 'site',
      relatedField: 'name',
    },
    {
      id: 5,
      name: 'caption',
      type: 'formula',
      formula: "CONCAT(title, ' at ', site_name)",
      resultType: 'text',
    },
  ],
  permissions: CUSTOMER_GRANTS,
}

export const PLANS: Table = {
  id: 4,
  name: 'plans',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text', required: true },
    { id: 2, name: 'monthly_price', type: 'integer' },
  ],
  permissions: { read: 'authenticated', ...STAFF_WRITES },
}

export const HELP_ARTICLES: Table = {
  id: 5,
  name: 'help_articles',
  fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
  permissions: { read: 'all', ...STAFF_WRITES },
}

export const WITHDRAWAL_REQUESTS: Table = {
  id: 6,
  name: 'withdrawal_requests',
  fields: [
    { id: 1, name: 'order_reference', type: 'single-line-text', required: true },
    { id: 2, name: 'email', type: 'email', required: true },
  ],
  permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
}

/** What an app of this portal declares about its accounts. */
export const PORTAL_AUTH = {
  strategies: [{ type: 'emailAndPassword' }],
  allowSignUp: true,
  apiKeys: true,
  organizations: { sharedTables: ['plans', 'help_articles', 'withdrawal_requests'] },
} as const satisfies AppEncoded['auth']

const META = { lang: 'en-GB', description: 'The customer portal' } as const

/** The portal: its tables, the pages and forms drawing them, and what a spec adds. */
export const customerPortal = (extra: Partial<AppEncoded> = {}): AppEncoded => ({
  name: 'customer-portal',
  auth: PORTAL_AUTH,
  buckets: [
    {
      name: 'briefs',
      permissions: {
        upload: 'authenticated',
        download: 'authenticated',
        sign: 'authenticated',
        delete: 'authenticated',
        // A bucket lists its files once it says which of them a person may read.
        fileRules: {
          download: {
            when: { field: 'mimeType', operator: 'in', value: ['text/plain', 'image/png'] },
          },
        },
      },
    },
  ],
  notifications: { kinds: [{ name: 'mention', label: 'Mentions', channels: { inApp: true } }] },
  automations: [
    {
      name: 'notify-mentions',
      trigger: { type: 'comment', table: 'projects', filter: { mentionsOnly: true } },
      actions: [
        {
          name: 'notify',
          type: 'notification',
          operator: 'create',
          props: {
            kind: 'mention',
            recipients: '{{trigger.mentions}}',
            source: { table: 'projects', recordId: '{{trigger.record.id}}' },
            title: 'You were mentioned on {{trigger.record.name}}',
          },
        },
      ],
    },
  ],
  tables: [PROJECTS, TASKS, MEETINGS, SITES, VISITS, PLANS, HELP_ARTICLES, WITHDRAWAL_REQUESTS],
  readModels: [
    {
      name: 'budget-by-status',
      kind: 'query',
      table: 'projects',
      groupBy: ['status'],
      metrics: [
        { name: 'budget_total', op: 'sum', field: 'budget' },
        { name: 'project_count', op: 'count' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-task',
      title: 'New task',
      access: { require: ['admin', 'member'] },
      submitTo: { table: 'tasks' },
      fields: [
        { kind: 'table-field', column: 'title', required: true },
        { kind: 'table-field', column: 'project' },
      ],
    },
    {
      id: 2,
      name: 'withdraw',
      title: 'Withdraw from a contract',
      submitTo: { table: 'withdrawal_requests' },
      fields: [
        { kind: 'table-field', column: 'order_reference', required: true },
        { kind: 'table-field', column: 'email', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'projects',
      path: '/projects',
      access: 'authenticated',
      meta: { ...META, title: 'Projects' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Projects' },
          dataSource: { table: 'projects' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'budget', label: 'Budget' },
          ],
        },
        {
          type: 'button',
          content: 'Email the meetings',
          action: { action: 'openEmailExport', table: 'meetings' },
        },
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'projects' },
          xAxis: { field: 'code' },
          chartAggregate: { function: 'sum', field: 'budget', groupBy: 'code' },
        },
      ],
    },
    {
      name: 'project',
      path: '/projects/:id',
      access: 'authenticated',
      collection: { table: 'projects', slugField: 'id' },
      meta: { ...META, title: '$record.name' },
      presence: true,
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'form',
          dataSource: { table: 'projects', mode: 'single', param: 'id' },
          fields: [{ field: 'name', label: 'Name' }],
          action: { type: 'crud', operation: 'update', table: 'projects' },
        },
      ],
    },
  ],
  ...extra,
})

const AGREEMENTS: Table = {
  id: 9,
  name: 'agreements',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    { id: 2, name: 'signer_name', type: 'single-line-text' },
    { id: 3, name: 'signer_email', type: 'email' },
    { id: 4, name: 'draft', type: 'single-attachment', bucket: 'agreements' },
    { id: 5, name: 'signature', type: 'signature', bucket: 'agreements' },
    { id: 6, name: 'signed', type: 'single-attachment', bucket: 'agreements' },
    { id: 7, name: 'proof', type: 'single-attachment', bucket: 'agreements' },
    { id: 8, name: 'signing_status', type: 'single-line-text' },
  ],
  permissions: CUSTOMER_GRANTS,
}

/** A signed-in person starts it, and its answer is what its steps computed. */
const STARTED_BY_HER = {
  type: 'webhook',
  method: 'POST',
  auth: { type: 'session' },
} as const

const answering = (body: Readonly<Record<string, string>>) =>
  ({
    name: 'answer',
    type: 'webhook',
    operator: 'response',
    props: { status: 200, body },
  }) as const

/**
 * The portal with work its people start: an agreement sent to be signed, an
 * approval asked of the members, a note kept for later, a digest gathered, an
 * order registered once, and a follow-up that fails, waits, then hands over to
 * another automation. `projects` tells `webhookUrl` of each new record.
 */
export const workPortal = (webhookUrl: string): AppEncoded => {
  const portal = customerPortal()
  return {
    ...portal,
    tables: [
      {
        ...PROJECTS,
        webhooks: [{ name: 'on-project', url: webhookUrl, events: ['create'], enabled: true }],
      },
      ...(portal.tables ?? []).slice(1),
      AGREEMENTS,
    ],
    buckets: [
      ...(portal.buckets ?? []),
      { name: 'agreements', permissions: { upload: 'authenticated', download: 'authenticated' } },
    ],
    forms: (portal.forms ?? []).map((form) =>
      form.name === 'new-task'
        ? {
            ...form,
            results: {
              audience: ['member'],
              minAnswers: 1,
              questions: [{ name: 'title', latest: 10 }],
            },
          }
        : form
    ),
    pages: [
      ...(portal.pages ?? []),
      {
        name: 'signing',
        path: '/sign/:token',
        components: [{ type: 'text', element: 'h1', content: 'Sign the agreement' }],
      },
    ],
    signatures: [
      {
        name: 'agreement',
        table: 'agreements',
        document: { field: 'draft' },
        statement: 'I have read and accept "$record.title".',
        expires: '30d',
        surface: { page: 'signing', fields: ['title'] },
        signers: [
          {
            name: 'customer',
            email: '$record.signer_email',
            displayName: '$record.signer_name',
            field: 'signature',
          },
        ],
        output: { signedFile: 'signed', proofFile: 'proof', status: 'signing_status' },
        evidence: { keep: '6y', basis: 'legal-obligation' },
      },
    ],
    automations: [
      ...(portal.automations ?? []),
      {
        name: 'send-agreement',
        trigger: STARTED_BY_HER,
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            props: { flow: 'agreement', recordId: '{{trigger.data.agreement}}' },
          },
          answering({ requestId: '{{steps.send.requestId}}' }),
        ],
      },
      {
        name: 'ask-approval',
        trigger: STARTED_BY_HER,
        actions: [
          {
            name: 'ask',
            type: 'approval',
            operator: 'request',
            props: { approvers: ['member'], message: 'Approve {{trigger.data.name}}' },
          },
        ],
      },
      {
        name: 'keep-note',
        trigger: STARTED_BY_HER,
        actions: [
          { name: 'before', type: 'state', operator: 'get', props: { key: 'last-note' } },
          {
            name: 'keep',
            type: 'state',
            operator: 'set',
            props: { key: 'last-note', value: '{{trigger.data.note}}' },
          },
          answering({ before: '{{steps.before.value}}' }),
        ],
      },
      {
        name: 'gather',
        trigger: STARTED_BY_HER,
        actions: [
          {
            name: 'collect',
            type: 'digest',
            operator: 'collect',
            props: { digestKey: 'weekly', item: '{{trigger.data.item}}' },
          },
        ],
      },
      {
        name: 'register-order',
        trigger: {
          ...STARTED_BY_HER,
          deduplicationKey: '{{body.reference}}',
          deduplicationWindow: 300,
        },
        actions: [
          {
            name: 'file',
            type: 'record',
            operator: 'create',
            props: { table: 'tasks', data: { title: '{{trigger.data.title}}' } },
          },
        ],
      },
      {
        name: 'follow-up',
        trigger: STARTED_BY_HER,
        retry: { maxAttempts: 2 },
        actions: [
          {
            name: 'attempt',
            type: 'code',
            operator: 'runTypescript',
            props: {
              code: 'async function execute(context: CodeContext) { if (context.run.attempt === 1) throw new Error("Not yet"); return {} }',
            },
          },
          { name: 'pause', type: 'delay', operator: 'wait', props: { duration: '24h' } },
          {
            name: 'hand_over',
            type: 'automation',
            operator: 'call',
            props: {
              name: 'file-follow-up',
              mode: 'sync',
              inputData: { title: '{{trigger.data.title}}' },
            },
          },
        ],
      },
      {
        name: 'file-follow-up',
        trigger: { type: 'automation-call' },
        actions: [
          {
            name: 'file',
            type: 'record',
            operator: 'create',
            props: { table: 'tasks', data: { title: '{{trigger.input.title}}' } },
          },
        ],
      },
      {
        name: 'price-project',
        trigger: STARTED_BY_HER,
        actions: [
          {
            name: 'compute',
            type: 'code',
            operator: 'runTypescript',
            props: {
              inputData: { name: '{{trigger.data.name}}' },
              // The name is put together, so nothing reads it off the config.
              code: 'async function execute(context: CodeContext) { const held = (context as unknown as Record<string, unknown>)[["act", "ions"].join("")]; return { title: `${String(context.inputData.name)} priced`, held: typeof held } }',
            },
          },
          {
            name: 'file',
            type: 'record',
            operator: 'create',
            props: { table: 'tasks', data: { title: '{{steps.compute.title}}' } },
          },
          answering({ held: '{{steps.compute.held}}' }),
        ],
      },
      {
        name: 'close-project',
        organizations: 'all',
        trigger: { type: 'manual', requiredRole: 'admin' },
        actions: [
          {
            name: 'close',
            type: 'record',
            operator: 'update',
            props: {
              table: 'projects',
              organization: '{{trigger.input.organization}}',
              filter: {
                conditions: [
                  { field: 'id', operator: 'equals', value: '{{trigger.input.project}}' },
                ],
              },
              data: { status: 'done' },
            },
          },
        ],
      },
    ],
  }
}

/** A portal agent reading and changing the projects, which remembers what it is told. */
export const ASSISTED: Partial<AppEncoded> = {
  agents: [
    {
      name: 'assistant',
      role: 'member',
      systemPrompt: 'You help the customers of the agency follow their projects.',
      tools: { tables: ['projects'], actions: ['record.read', 'record.list', 'record.update'] },
      memory: { facts: { enabled: true, maxFacts: 20, namespace: 'portal' } },
    },
  ],
}

/**
 * A smaller portal, where a grant opens a project, a group the meetings, and a
 * row rule the tenders already published.
 */
export const grantedPortal = (): AppEncoded => ({
  name: 'customer-portal',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    roles: [{ name: 'reviewer' }],
    groups: [{ name: 'finance' }],
    scopeTables: ['projects'],
    organizations: {},
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { ...CUSTOMER_GRANTS, read: ['admin', 'member', 'reviewer'] },
      rowLevelPermissions: {
        read: {
          when: { field: 'id', operator: 'in', value: '$currentUser.assignments.projects' },
        },
      },
    },
    {
      id: 2,
      name: 'meetings',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { ...STAFF_WRITES, read: ['admin', 'group:finance'] },
    },
    {
      id: 3,
      name: 'tenders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-select', options: ['draft', 'published'] },
      ],
      permissions: CUSTOMER_GRANTS,
      rowLevelPermissions: {
        read: { when: { field: 'stage', operator: 'eq', value: 'published' } },
      },
    },
  ],
})

/** An inspection of a building site: a link of each kind a customer table may hold. */
const INSPECTIONS: Table = {
  id: 10,
  name: 'inspections',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    {
      id: 2,
      name: 'site',
      type: 'relationship',
      relatedTable: 'sites',
      relationType: 'many-to-one',
      displayField: 'name',
    },
    {
      id: 3,
      name: 'project',
      type: 'relationship',
      relatedTable: 'projects',
      relationType: 'one-to-one',
      displayField: 'name',
    },
    {
      id: 4,
      name: 'plan',
      type: 'relationship',
      relatedTable: 'plans',
      relationType: 'many-to-one',
      displayField: 'name',
    },
    { id: 5, name: 'meeting', type: 'integer' },
    { id: 6, name: 'inspector', type: 'user' },
  ],
  foreignKeys: [
    {
      name: 'fk_inspection_meeting',
      fields: ['meeting'],
      referencedTable: 'meetings',
      referencedFields: ['id'],
    },
  ],
  permissions: CUSTOMER_GRANTS,
}

/** Whom each comment on a project was said to concern, as an automation was told. */
const COMMENT_NOTES: Table = {
  id: 11,
  name: 'comment_notes',
  fields: [
    { id: 1, name: 'said', type: 'long-text' },
    { id: 2, name: 'mentioned', type: 'long-text' },
    { id: 3, name: 'addresses', type: 'long-text' },
    { id: 4, name: 'taking_part', type: 'long-text' },
  ],
  permissions: CUSTOMER_GRANTS,
}

const STARTED_BY_STAFF = { type: 'manual', requiredRole: 'admin' } as const

/** What the automations of `inspectedPortal` do, by whom they are started. */
const INSPECTION_AUTOMATIONS: NonNullable<AppEncoded['automations']> = [
  {
    name: 'file-inspection',
    trigger: STARTED_BY_HER,
    actions: [
      {
        name: 'file',
        type: 'record',
        operator: 'create',
        props: {
          table: 'inspections',
          data: { title: '{{trigger.data.title}}', site: '{{trigger.data.site}}' },
        },
      },
      answering({ filed: '{{trigger.data.title}}' }),
    ],
  },
  {
    name: 'plan-inspection',
    organizations: 'all',
    trigger: STARTED_BY_STAFF,
    actions: [
      {
        name: 'plan',
        type: 'record',
        operator: 'create',
        props: {
          table: 'inspections',
          organization: '{{trigger.input.organization}}',
          data: { title: '{{trigger.input.title}}', site: '{{trigger.input.site}}' },
        },
      },
    ],
  },
  {
    name: 'move-inspection',
    organizations: 'all',
    trigger: STARTED_BY_STAFF,
    actions: [
      {
        name: 'move',
        type: 'record',
        operator: 'update',
        props: {
          table: 'inspections',
          organization: '{{trigger.input.organization}}',
          filter: {
            conditions: [{ field: 'title', operator: 'equals', value: '{{trigger.input.title}}' }],
          },
          data: { site: '{{trigger.input.site}}' },
        },
      },
    ],
  },
  {
    name: 'tell-people',
    trigger: STARTED_BY_HER,
    actions: [
      {
        name: 'tell',
        type: 'notification',
        operator: 'create',
        props: {
          kind: 'visit',
          recipients: '{{trigger.data.people}}',
          title: '{{trigger.data.title}}',
        },
      },
      answering({ notified: '{{steps.tell.notified}}', emailed: '{{steps.tell.emailed}}' }),
    ],
  },
  {
    name: 'tell-about-project',
    organizations: 'all',
    trigger: STARTED_BY_STAFF,
    actions: [
      {
        name: 'tell',
        type: 'notification',
        operator: 'create',
        props: {
          kind: 'visit',
          recipients: '{{trigger.input.people}}',
          source: { table: 'projects', recordId: '{{trigger.input.project}}' },
          title: '{{trigger.input.title}}',
        },
      },
    ],
  },
  {
    name: 'ask-for-visit',
    trigger: STARTED_BY_HER,
    actions: [
      {
        name: 'ask',
        type: 'approval',
        operator: 'request',
        props: {
          approvers: ['member', 'admin', '{{trigger.data.listed}}'],
          message: 'Approve {{trigger.data.name}}',
        },
      },
    ],
  },
  {
    name: 'note-comment',
    trigger: { type: 'comment', table: 'projects' },
    actions: [
      {
        name: 'note',
        type: 'record',
        operator: 'create',
        props: {
          table: 'comment_notes',
          data: {
            said: '{{trigger.comment.content}}',
            mentioned: '{{join trigger.mentions ","}}',
            addresses: '{{join trigger.mentionedEmails ","}}',
            taking_part: '{{join trigger.threadParticipants ","}}',
          },
        },
      },
    ],
  },
]

/** A file of the `briefs` bucket, on a table every organisation shares. */
const withSharedFile = (table: Table, name: string): Table => ({
  ...table,
  fields: [
    ...table.fields,
    { id: table.fields.length + 1, name, type: 'single-attachment', bucket: 'briefs' },
  ],
})

/**
 * The portal with inspections of its sites, automations that link records and
 * write to people, a list page saying who is on it, a file on two of the shared
 * tables, and two assistants: one remembering three things, one asking.
 */
export const inspectedPortal = (): AppEncoded => {
  const portal = customerPortal()
  return {
    ...portal,
    tables: [
      ...(portal.tables ?? []).map((table) => {
        if (table.name === 'plans') return withSharedFile(table, 'leaflet')
        return table.name === 'withdrawal_requests' ? withSharedFile(table, 'proof') : table
      }),
      INSPECTIONS,
      COMMENT_NOTES,
    ],
    forms: (portal.forms ?? []).map((form) =>
      form.name === 'withdraw'
        ? { ...form, fields: [...form.fields, { kind: 'table-field', column: 'proof' }] }
        : form
    ),
    pages: [
      ...(portal.pages ?? []).map((page) =>
        page.path === '/projects' ? { ...page, presence: true } : page
      ),
      {
        name: 'inspections',
        path: '/inspections',
        access: 'authenticated',
        meta: { ...META, title: 'Inspections' },
        components: [
          {
            type: 'table',
            props: { 'aria-label': 'Inspections' },
            dataSource: { table: 'inspections' },
            columns: [
              { field: 'title', label: 'Title' },
              { field: 'inspector', label: 'Inspector' },
            ],
          },
        ],
      },
    ],
    notifications: {
      kinds: [
        ...(portal.notifications?.kinds ?? []),
        { name: 'visit', label: 'Visits', channels: { inApp: true, email: true } },
      ],
    },
    automations: [...(portal.automations ?? []), ...INSPECTION_AUTOMATIONS],
    agents: [
      {
        name: 'assistant',
        role: 'member',
        systemPrompt: 'You help the customers of the agency follow their projects.',
        tools: { tables: ['projects'], actions: ['record.read', 'record.list', 'record.update'] },
        memory: { facts: { enabled: true, maxFacts: 3, namespace: 'portal' } },
        approval: { mode: 'selective', required: ['record.update'], timeout: 3600 },
      },
      {
        name: 'concierge',
        role: 'member',
        systemPrompt: 'You book visits for the customers of the agency. Ask before you assume.',
      },
    ],
  }
}

/** The crews of a customer, each at work on several tasks. */
const CREWS: Table = {
  id: 40,
  name: 'crews',
  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
  permissions: CUSTOMER_GRANTS,
}

/** The portal where a task goes for good with its project, and names the crews at work on it. */
export const cascadingPortal = (): AppEncoded => {
  const portal = customerPortal()
  const crews = {
    id: 40,
    name: 'crews',
    type: 'relationship',
    relatedTable: 'crews',
    relationType: 'many-to-many',
    displayField: 'name',
  }
  return {
    ...portal,
    tables: [
      ...(portal.tables ?? []).map((table) =>
        table.name === 'tasks'
          ? {
              ...table,
              fields: [
                ...table.fields.map((field) =>
                  field.name === 'project' ? { ...field, onDelete: 'cascade' } : field
                ),
                crews,
              ],
            }
          : table
      ),
      CREWS,
    ] as AppEncoded['tables'],
  }
}

/** The portal where a visit is approved from the mail that asks for it. */
export const mailedPortal = (): AppEncoded => {
  const portal = customerPortal()
  return {
    ...portal,
    automations: [
      ...(portal.automations ?? []),
      {
        name: 'approve-visit',
        trigger: STARTED_BY_HER,
        actions: [
          {
            name: 'ask',
            type: 'approval',
            operator: 'request',
            props: {
              approvers: ['member', 'admin'],
              message: 'Approve {{trigger.data.name}}',
              decideByEmail: true,
            },
          },
        ],
      },
    ],
  }
}

/** The portal with a public bucket its signed-in people add to and remove from. */
export const leafletPortal = (): AppEncoded => {
  const portal = customerPortal()
  return {
    ...portal,
    buckets: [
      ...(portal.buckets ?? []),
      {
        name: 'leaflets',
        public: true,
        permissions: { upload: 'authenticated', delete: 'authenticated' },
      },
    ],
  }
}
