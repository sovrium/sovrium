/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { AppEncoded } from '@/domain/models/app'

/**
 * The print shop: one app serving several customers, with a table for each kind
 * of thing they keep there. Shared by `organization-door-matrix.spec.ts` and
 * the specs beside it.
 */

export type Table = NonNullable<AppEncoded['tables']>[number]

export const MEMBERS_WORK = {
  read: ['admin', 'member'],
  create: ['admin', 'member'],
  update: ['admin', 'member'],
  delete: ['admin', 'member'],
} as const

/** What a customer asked to have printed. */
export const JOBS: Table = {
  id: 1,
  name: 'jobs',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    { id: 2, name: 'status', type: 'single-select', options: ['draft', 'ordered'] },
    { id: 3, name: 'reference', type: 'single-line-text', unique: true },
    { id: 4, name: 'domain', type: 'single-line-text' },
    {
      id: 5,
      name: 'send_to_press',
      type: 'button',
      label: 'Order',
      action: 'automation',
      automation: 'order-job',
    },
  ],
  unique: [{ fields: ['domain'], across: 'all-organizations' }],
  cellColors: true,
  templates: [
    {
      name: 'leaflet',
      values: { status: 'draft' },
      children: [
        { table: 'proofs', field: 'job', records: [{ label: 'Front' }, { label: 'Back' }] },
      ],
    },
    {
      name: 'weekly',
      values: { title: 'Weekly stock check', status: 'draft' },
      repeat: { cron: '0 9 * * 1', timezone: 'Europe/Paris' },
    },
  ],
  permissions: MEMBERS_WORK,
}

export const PROOFS: Table = {
  id: 2,
  name: 'proofs',
  fields: [
    { id: 1, name: 'label', type: 'single-line-text', required: true },
    {
      id: 2,
      name: 'job',
      type: 'relationship',
      relatedTable: 'jobs',
      relationType: 'many-to-one',
      displayField: 'title',
    },
  ],
  permissions: MEMBERS_WORK,
}

/** What a customer tells the printer, which an assistant sums up and translates. */
export const BRIEFS: Table = {
  id: 3,
  name: 'briefs',
  fields: [
    { id: 1, name: 'body', type: 'long-text', required: true },
    { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], computeOn: 'both' },
    {
      id: 3,
      name: 'teaser',
      type: 'ai-summary',
      sourceFields: ['body'],
      review: true,
      computeOn: 'manual',
    },
    { id: 4, name: 'headline', type: 'single-line-text', translatable: true },
  ],
  permissions: MEMBERS_WORK,
}

/** What a customer is billed, which the law has the printer keep ten years. */
export const INVOICES: Table = {
  id: 4,
  name: 'invoices',
  fields: [
    { id: 1, name: 'number', type: 'single-line-text', required: true },
    { id: 2, name: 'issued_on', type: 'date' },
    { id: 3, name: 'handled_by', type: 'user' },
    { id: 4, name: 'document', type: 'single-attachment', bucket: 'documents' },
  ],
  legalKeep: { years: 10, field: 'issued_on' },
  permissions: { ...MEMBERS_WORK, comment: ['admin', 'member'] },
}

/** What the printer tells all its customers: staff write it, everybody reads it. */
export const NOTICES: Table = {
  id: 5,
  name: 'notices',
  fields: [
    { id: 1, name: 'headline', type: 'single-line-text', required: true },
    { id: 2, name: 'slug', type: 'single-line-text', unique: true },
  ],
  permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
}

/** A visit to the workshop, booked through a form. */
export const VISITS: Table = {
  id: 6,
  name: 'visits',
  fields: [
    { id: 1, name: 'email', type: 'email', required: true },
    { id: 2, name: 'starts_at', type: 'datetime' },
    { id: 3, name: 'ends_at', type: 'datetime' },
    { id: 4, name: 'seat', type: 'integer' },
    { id: 5, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
  ],
  unique: [{ fields: ['starts_at', 'seat'] }],
  permissions: MEMBERS_WORK,
}

/** What a person notes for herself: her colleagues do not read it. */
export const REMARKS: Table = {
  id: 7,
  name: 'remarks',
  fields: [
    { id: 1, name: 'body', type: 'single-line-text', required: true },
    { id: 2, name: 'created_by', type: 'created-by' },
  ],
  permissions: MEMBERS_WORK,
  rowLevelPermissions: {
    read: { when: { field: 'created_by', operator: 'eq', value: '$currentUser.id' } },
  },
}

/** What a customer and the printer agreed: who filed it is written on it, and the law has it kept. */
export const CONTRACTS: Table = {
  id: 8,
  name: 'contracts',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    { id: 2, name: 'signed_on', type: 'date' },
    { id: 3, name: 'filed_by', type: 'created-by' },
    { id: 4, name: 'handled_by', type: 'user' },
    { id: 5, name: 'document', type: 'single-attachment', bucket: 'documents' },
    { id: 6, name: 'terms', type: 'rich-text' },
  ],
  legalKeep: { years: 10, field: 'signed_on' },
  permissions: MEMBERS_WORK,
}

export const MORNING = [{ from: '09:00', to: '12:00' }] as const

/** A form for the people of a customer, whose answers are kept for the form alone. */
export const PEOPLES_FORM = {
  access: { require: ['admin', 'member'] },
  submitTo: { storeSubmission: true },
} as const

/** A page whose address and feed are built from the records of one table. */
export const feedOf = (table: string, slugField: string, title: string) => ({
  name: `${table}-news`,
  path: `/news/${table}/:slug`,
  collection: { table, slugField },
  rss: { path: `/news/${table}/feed.xml`, title },
  meta: { lang: 'en-GB', title: `$record.${slugField}`, description: title },
  components: [{ type: 'text' as const, element: 'h1' as const, content: `$record.${slugField}` }],
})

export const PRINTER: AppEncoded = {
  name: 'print-shop',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    organizations: { sharedTables: ['notices'] },
  },
  buckets: [
    {
      name: 'documents',
      permissions: { upload: 'authenticated', download: 'authenticated' },
    },
  ],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [JOBS, PROOFS, BRIEFS, INVOICES, NOTICES, VISITS, REMARKS, CONTRACTS],
  forms: [
    {
      id: 1,
      name: 'bill',
      title: 'Quotation to bill',
      access: { require: ['admin', 'member'] },
      submitTo: { table: 'invoices' },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field', column: 'number', required: true },
        { kind: 'table-field', column: 'handled_by' },
      ],
    },
    {
      id: 2,
      name: 'press-visit',
      title: 'Visit the press',
      ...PEOPLES_FORM,
      availability: { maxSubmissions: 3, oneResponsePer: 'account' },
      fields: [
        {
          kind: 'standalone',
          name: 'slot',
          inputType: 'radio',
          required: true,
          options: [
            { value: 'morning', label: 'In the morning', limit: 1 },
            { value: 'afternoon', label: 'In the afternoon' },
          ],
        },
      ],
    },
    {
      id: 3,
      name: 'paper-order',
      title: 'Order paper',
      ...PEOPLES_FORM,
      saveAndResume: { enabled: true, autosave: true },
      prefetch: { earlierSubmission: { limit: 5, labelField: 'paper' } },
      fields: [{ kind: 'standalone', name: 'paper', inputType: 'short-text', required: true }],
    },
    {
      id: 4,
      name: 'paper-quiz',
      title: 'Which paper for which job',
      ...PEOPLES_FORM,
      fields: [
        {
          kind: 'standalone',
          name: 'poster_paper',
          inputType: 'radio',
          options: [
            { value: 'matt', label: 'Matt 170 g' },
            { value: 'gloss', label: 'Gloss 135 g' },
          ],
        },
      ],
      quiz: {
        questions: [{ name: 'poster_paper', correct: 'gloss', points: 1 }],
        release: { when: 'submit' },
      },
    },
    {
      id: 5,
      name: 'workshop-visit',
      title: 'Book a visit',
      access: PEOPLES_FORM.access,
      submitTo: { table: 'visits' },
      fields: [
        { kind: 'table-field', column: 'email', label: 'Email', required: true },
        {
          kind: 'appointment',
          name: 'slot',
          label: 'Time',
          bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
          email: 'email',
          timezone: 'Europe/Paris',
          duration: '60m',
          weeklyHours: {
            monday: MORNING,
            tuesday: MORNING,
            wednesday: MORNING,
            thursday: MORNING,
            friday: MORNING,
            saturday: MORNING,
            sunday: MORNING,
          },
        },
      ],
    },
    {
      id: 6,
      name: 'press-test',
      title: 'Press test',
      ...PEOPLES_FORM,
      availability: { timeLimit: '20m' },
      fields: [{ kind: 'standalone', name: 'answer', inputType: 'short-text', required: true }],
    },
    {
      id: 7,
      name: 'quote-request',
      title: 'Ask for a quote',
      ...PEOPLES_FORM,
      layout: 'multi-step',
      fields: [
        { kind: 'standalone', name: 'product', inputType: 'short-text', required: true },
        { kind: 'standalone', name: 'copies', inputType: 'number', required: true },
      ],
      steps: [
        { id: 'product', title: 'What to print', fields: ['product'] },
        { id: 'copies', title: 'How many', fields: ['copies'] },
      ],
    },
  ],
  agents: [
    {
      name: 'front-desk',
      role: 'member',
      systemPrompt: 'You answer the customers of a print shop.',
      tools: { tables: ['jobs'], actions: ['record.read', 'record.list'] },
    },
    {
      name: 'archivist',
      role: 'member',
      systemPrompt: 'You know every proof the shop has printed.',
      knowledge: { tables: [{ table: 'proofs', fields: ['label'] }] },
    },
  ],
  automations: [
    {
      name: 'order-job',
      trigger: { type: 'manual', requiredRole: 'member' },
      actions: [
        {
          name: 'order',
          type: 'record',
          operator: 'update',
          props: {
            table: 'jobs',
            filter: {
              conditions: [
                { field: 'id', operator: 'equals', value: '{{trigger.data.input.recordId}}' },
              ],
            },
            data: { status: 'ordered' },
          },
        },
      ],
    },
    {
      name: 'translate-brief',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'translate',
          type: 'ai',
          operator: 'translate',
          props: { table: 'briefs', record: '{{trigger.data.id}}' },
        },
        respondWithStepOutput('{{steps.translate}}'),
      ],
    },
  ],
  pages: [
    {
      name: 'jobs',
      path: '/jobs',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Jobs', description: 'What is being printed' },
      components: [
        {
          type: 'button',
          content: 'Print the jobs',
          action: { action: 'openPrint', table: 'jobs' },
        },
        {
          type: 'message-scroller',
          height: '320px',
          dataSource: { table: 'briefs' },
          children: [
            {
              type: 'message',
              children: [{ type: 'bubble', content: '$record.body', linkPreviews: true }],
            },
          ],
        },
        {
          type: 'ai-chat',
          id: 'desk-chat',
          agent: 'front-desk',
          attachments: { bucket: 'documents', accept: ['text/plain'], maxSizeMb: 1 },
        },
      ],
    },
    feedOf('jobs', 'reference', 'What we are printing'),
    feedOf('notices', 'slug', 'News of the shop'),
  ],
}
