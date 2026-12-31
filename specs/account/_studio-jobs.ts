/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AppEncoded } from '@/domain/models/app'

/**
 * The jobs a design studio runs for all its customers at once, in
 * `specs/account/organization-lifecycle.spec.ts`: what each writes, and where,
 * while a customer's organisation is being erased is what criteria -042 to -049,
 * -052 and -053 are about.
 *
 * - `plan-renewals` files one project in each organisation it is told, and goes
 *   on to the next when one fails; `plan-in-order` stops at the first;
 * - `file-brief` stores a file and files a project holding it;
 * - `review-projects` reads the projects of one organisation, then asks another
 *   service;
 * - `count-projects` counts the projects of every organisation by name, and
 *   `count-of-one` those of the one it is told; each then asks that service, and
 *   `count-ours` is an organisation's own, started by its people;
 * - `agree-review` reads the projects of one organisation, asks that service,
 *   then waits for an administrator to approve;
 * - `close-the-books` files a last project in one organisation, erases it, and
 *   files one in the next.
 */

type Automation = NonNullable<AppEncoded['automations']>[number]

const ANSWER = {
  name: 'answer',
  type: 'webhook',
  operator: 'response',
  props: { status: 200 },
} as const

/** File a project in an organisation, as one step of a job. */
const plan = (name: string, organization: string, more: Readonly<Record<string, string>> = {}) => ({
  name,
  type: 'record',
  operator: 'create',
  props: { table: 'projects', organization, data: { name: '{{trigger.data.name}}', ...more } },
})

const planInEach = (options: Readonly<Record<string, unknown>>) => ({
  name: 'each',
  type: 'loop',
  operator: 'each',
  props: {
    items: '{{trigger.data.organizations}}',
    actions: [plan('plan', '{{loop.item}}')],
    ...options,
  },
})

/** Count projects by name: the answer holds each name, and no id. */
const count = (organization?: string) => ({
  name: 'count',
  type: 'record',
  operator: 'aggregate',
  props: {
    table: 'projects',
    aggregations: [{ field: 'name', op: 'count' }],
    groupBy: 'name',
    ...(organization === undefined ? {} : { organization }),
  },
})

/** The jobs, called with `secret`; one of them asks `service` before it ends. */
export const studioJobs = (secret: string, service: string): readonly Automation[] => {
  const job = (name: string, actions: readonly object[]) => ({
    name,
    organizations: 'all',
    trigger: { type: 'webhook', method: 'POST', auth: { type: 'bearer', token: secret } },
    actions: [...actions, ANSWER],
  })
  const readOne = {
    name: 'read',
    type: 'record',
    operator: 'list',
    props: { table: 'projects', organization: '{{trigger.data.organization}}' },
  }
  const ask = { name: 'ask', type: 'http', operator: 'get', props: { url: `${service}/colours` } }
  return [
    job('plan-renewals', [planInEach({ continueOnItemError: true })]),
    job('plan-in-order', [planInEach({})]),
    job('file-brief', [
      {
        name: 'stored',
        type: 'file',
        operator: 'upload',
        props: {
          source: '{{trigger.data.content}}',
          path: '{{trigger.data.path}}',
          bucket: 'documents',
          contentType: 'text/plain',
        },
      },
      plan('plan', '{{trigger.data.organization}}', { brief: '{{steps.stored.key}}' }),
    ]),
    job('review-projects', [readOne, ask]),
    job('count-projects', [count(), ask]),
    job('count-of-one', [count('{{trigger.data.organization}}'), ask]),
    {
      name: 'count-ours',
      trigger: { type: 'manual', requiredRole: 'organization:member' },
      actions: [count()],
    },
    job('agree-review', [
      readOne,
      ask,
      {
        name: 'agree',
        type: 'approval',
        operator: 'request',
        props: { approvers: ['admin'], message: 'Send the review?' },
      },
    ]),
    job('close-the-books', [
      plan('last', '{{trigger.data.organization}}'),
      {
        name: 'erase',
        type: 'auth',
        operator: 'eraseOrganization',
        props: { organization: '{{trigger.data.organization}}' },
      },
      plan('next', '{{trigger.data.next}}'),
    ]),
  ] as unknown as readonly Automation[]
}
