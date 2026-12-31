/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app the soak runs: a server under a steady load of scheduled and
 * webhook automations with a log exporter, scaled down in time.
 *
 * | Load | The real rhythm | Here |
 * | --- | --- | --- |
 * | cron automations | several, every minute | `cronCount`, every `everySeconds` (six-field cron) |
 * | webhook automations | two, each hit once a minute | two, each hit every `everySeconds` by the driver |
 * | OTLP log ingest | an exporter posting to `/v1/logs` | one receiver, posted to by the driver |
 *
 * Time is compressed through the cron parser's SECONDS field, which it
 * accepts (`cron.ts`: "standard 5-field and 6-field (with seconds)"), never
 * through a schema key: a cron of `*\/3 * * * * *` is an every-minute cron
 * run twenty times faster.
 *
 * Every automation writes, because the write gate
 * (`server-presence-writes.ts`) is what the soak watches, and
 * reads back what it wrote, because a read is what a real cron does next.
 */

import type { AppEncoded } from '@/domain/models/app'

type Automation = NonNullable<AppEncoded['automations']>[number]

/** The key the OTLP driver sends, held by the one `apps` row the soak seeds. */
export const SOAK_INGEST_KEY = 'soak-ingest-key-not-a-secret'

/** The names of the two webhook automations, in the order the driver hits them. */
export const SOAK_WEBHOOKS = ['order-paid', 'stock-sync'] as const

/** The name of the OTLP receiver. */
export const SOAK_OTLP_RECEIVER = 'ingest-logs'

/** The name of the `n`th cron automation, from 1. */
export const soakCronName = (n: number): string => `tick-${String(n).padStart(2, '0')}`

const allowAll = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const TABLES: NonNullable<AppEncoded['tables']> = [
  {
    id: 1,
    name: 'apps',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'ingest_key', type: 'single-line-text' },
    ],
    permissions: allowAll,
  },
  {
    id: 2,
    name: 'ticks',
    fields: [
      { id: 1, name: 'source', type: 'single-line-text' },
      { id: 2, name: 'note', type: 'long-text' },
    ],
    permissions: allowAll,
  },
  {
    id: 3,
    name: 'events',
    fields: [
      { id: 1, name: 'source', type: 'single-line-text' },
      { id: 2, name: 'payload', type: 'json' },
    ],
    permissions: allowAll,
  },
  {
    id: 4,
    name: 'logs',
    fields: [
      { id: 1, name: 'time', type: 'datetime' },
      { id: 2, name: 'severity', type: 'single-line-text' },
      { id: 3, name: 'body', type: 'long-text' },
      { id: 4, name: 'service', type: 'single-line-text' },
      { id: 5, name: 'environment', type: 'single-line-text' },
      { id: 6, name: 'trace_id', type: 'single-line-text' },
      { id: 7, name: 'span_id', type: 'single-line-text' },
      { id: 8, name: 'attributes', type: 'json' },
    ],
    permissions: allowAll,
  },
]

/** Write a row tagged with the automation's name, then read the latest rows back. */
const writeThenRead = (source: string, table: 'ticks' | 'events', data: Record<string, string>) =>
  [
    {
      name: 'write',
      type: 'record',
      operator: 'create',
      props: { table, data: { source, ...data } },
    },
    {
      name: 'read',
      type: 'record',
      operator: 'list',
      props: { table, sort: [{ field: 'id', direction: 'desc' }], limit: 20 },
    },
  ] as const

const cronAutomation = (n: number, everySeconds: number): Automation => ({
  name: soakCronName(n),
  trigger: { type: 'cron', expression: `*/${String(everySeconds)} * * * * *` },
  actions: [...writeThenRead(soakCronName(n), 'ticks', { note: 'tick {{run.id}}' })],
})

const webhookAutomation = (name: string, respondImmediately: boolean): Automation => ({
  name,
  trigger: {
    type: 'webhook',
    method: 'POST',
    ...(respondImmediately ? { respondImmediately } : {}),
  },
  actions: [...writeThenRead(name, 'events', { payload: '{{json trigger.data.body}}' })],
})

const otlpReceiver: Automation = {
  name: SOAK_OTLP_RECEIVER,
  trigger: {
    type: 'webhook',
    method: 'POST',
    protocol: 'otlp-logs',
    auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key' },
  },
  actions: [
    {
      name: 'store',
      type: 'record',
      operator: 'batchCreate',
      props: { table: 'logs', items: '{{trigger.data.records}}' },
    },
  ],
}

/** What the soak's app is made of. */
export interface SoakAppOptions {
  /** How many cron automations: about ten in the outage. */
  readonly cronCount: number
  /** Seconds between two runs of each cron: 60 divided by the compression factor. */
  readonly everySeconds: number
}

/**
 * The soak's app. The first webhook makes its caller wait for the run, the
 * second answers at once (`respondImmediately`): production had one of each
 * shape in mind, and the two hold a request open differently.
 */
export const soakApp = (options: SoakAppOptions): AppEncoded => ({
  name: 'soak-check',
  tables: TABLES,
  automations: [
    ...Array.from({ length: options.cronCount }, (_, i) =>
      cronAutomation(i + 1, options.everySeconds)
    ),
    webhookAutomation(SOAK_WEBHOOKS[0], false),
    webhookAutomation(SOAK_WEBHOOKS[1], true),
    otlpReceiver,
  ],
})

/** One OTLP/HTTP JSON batch of `count` log lines, stamped `nowMs`. */
export const otlpBatch = (count: number, nowMs: number, sequence: number) => ({
  resourceLogs: [
    {
      resource: {
        attributes: [
          { key: 'service.name', value: { stringValue: 'billing' } },
          { key: 'deployment.environment', value: { stringValue: 'production' } },
        ],
      },
      scopeLogs: [
        {
          logRecords: Array.from({ length: count }, (_, i) => ({
            timeUnixNano: `${String(nowMs)}000000`,
            severityText: i % 5 === 0 ? 'WARN' : 'INFO',
            body: { stringValue: `request ${String(sequence)}.${String(i)} handled` },
            attributes: [{ key: 'http.route', value: { stringValue: '/invoices/:id' } }],
          })),
        },
      ],
    },
  ],
})
