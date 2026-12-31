/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals in `automations[]`: retired operators, bounded props. */

import type { Json, Probe, ProbeEntry } from './shapes'

/** An automation with a webhook trigger and one step: the home of a retired action operator. */
const automation = (step: Json): Json => ({
  automations: [{ name: 'export', trigger: { type: 'webhook', method: 'POST' }, actions: [step] }],
})
const XLSX_STEP: Json = {
  name: 'xlsx',
  type: 'document',
  operator: 'generateXlsx',
  props: { data: '{{trigger.data.rows}}', output: { filename: 'x.xlsx' } },
}
const retiredOperator = (step: Json): Probe => ({
  place: 'app',
  valid: automation(XLSX_STEP),
  refused: automation(step),
})

/**
 * A delay step whose one bounded prop is past the limit `delay-limits-validation.ts`
 * enforces (ADR-039 D2c), beside the same step at the limit. The value is a
 * removed VALUE, not a key: before D2c it validated and the engine slept 60s.
 */
const overLongDelay = (operator: string, prop: string, atLimit: string, beyond: string): Probe => {
  const step = (value: string): Json => ({
    name: 'later',
    type: 'delay',
    operator,
    props: { [prop]: value },
  })
  return { place: 'app', valid: automation(step(atLimit)), refused: automation(step(beyond)) }
}

/** A `delay/queue` step pacing by one second, with `extra` merged into its props. */
const queueStep = (extra: Json): Json => ({
  name: 'pace',
  type: 'delay',
  operator: 'queue',
  props: { interval: '1s', ...extra },
})

/** A caller whose one step calls `enrich-lead`, with `extra` merged into the call's props. */
const callApp = (extra: Json): Json => ({
  automations: [
    {
      name: 'caller',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'enrich',
          type: 'automation',
          operator: 'call',
          props: { name: 'enrich-lead', ...extra },
        },
      ],
    },
    {
      name: 'enrich-lead',
      trigger: { type: 'automation-call' },
      actions: [
        { name: 'done', type: 'automation', operator: 'return', props: { data: { ok: true } } },
      ],
    },
  ],
})

export const AUTOMATIONS_PROBES: readonly ProbeEntry[] = [
  [
    '`file/generatePdf`',
    [
      retiredOperator({
        name: 'pdf',
        type: 'file',
        operator: 'generatePdf',
        props: { template: '<p>x</p>', filename: 'x.pdf' },
      }),
    ],
  ],
  [
    '`file/generateXlsx`',
    [
      retiredOperator({
        name: 'xlsx',
        type: 'file',
        operator: 'generateXlsx',
        props: { data: '{{trigger.data.rows}}', filename: 'x.xlsx' },
      }),
    ],
  ],
  [
    '`delay/wait` with a `duration` over 90 days',
    [overLongDelay('wait', 'duration', '90d', '91d')],
  ],
  [
    '`delay/webhook` with a `timeout` over 90 days',
    [overLongDelay('webhook', 'timeout', '90d', '91d')],
  ],
  [
    '`delay/queue` with an `interval` over one minute',
    [overLongDelay('queue', 'interval', '60s', '61s')],
  ],
  // 0.47 → 0.48: unread step props (ADR-039 D2r, G1).
  [
    '`props.maxQueueSize` on a `delay/queue` step',
    [
      {
        place: 'app',
        valid: automation(queueStep({})),
        refused: automation(queueStep({ maxQueueSize: 100 })),
      },
    ],
  ],
  [
    '`props.waitForCompletion` on an `automation/call` step',
    [
      { place: 'app', valid: callApp({}), refused: callApp({ waitForCompletion: true }) },
      { place: 'app', valid: callApp({}), refused: callApp({ waitForCompletion: false }) },
    ],
  ],
  [
    '`props.timeout` on an `automation/call` step',
    [{ place: 'app', valid: callApp({}), refused: callApp({ timeout: 30_000 }) }],
  ],
  // 0.47 → 0.48: every retry waits on one jittered curve; in-memory steps take neither key (DEC-1626).
  [
    '`retry.delayMs` on an automation or a step',
    [retryOnAutomation({ delayMs: 2000 }), retryOnStep({ delayMs: 2000 })],
  ],
  [
    '`retry.strategy` on an automation or a step',
    [
      retryOnAutomation({ strategy: 'fixed' }),
      retryOnAutomation({ strategy: 'exponential' }),
      retryOnStep({ strategy: 'fixed' }),
    ],
  ],
  [
    '`retry` on a step that runs in memory (`date`, `data`, `crypto`, `flow`, `filter/continue`, `path/branch`, `automation/return`)',
    [inMemoryStep({ retry: { maxAttempts: 2 } })],
  ],
  [
    '`timeout` on a step that runs in memory (`date`, `data`, `crypto`, `flow`, `filter/continue`, `path/branch`, `automation/return`)',
    [inMemoryStep({ timeout: 5000 })],
  ],
  // 0.47 → 0.48: inbound mail is bounded by the operator and the engine (DEC-1653).
  ['`trigger.limits.messageBytes` on an email trigger', [inboundMail({ messageBytes: 65_536 })]],
  [
    '`trigger.limits.attachmentBytes` on an email trigger',
    [inboundMail({ attachmentBytes: 16_384 })],
  ],
  [
    '`trigger.limits.perSenderPerHour`, `trigger.limits.perDay` on an email trigger',
    [inboundMail({ perSenderPerHour: 10 }), inboundMail({ perDay: 200 })],
  ],
  // 0.47 → 0.48: a health probe waits what the operator sets (DEC-1653).
  [
    '`props.timeoutMs` on an `instance/health` step',
    [
      {
        place: 'app',
        valid: automation({
          name: 'probe',
          type: 'instance',
          operator: 'health',
          props: { slug: 'crm' },
        }),
        refused: automation({
          name: 'probe',
          type: 'instance',
          operator: 'health',
          props: { slug: 'crm', timeoutMs: 2000 },
        }),
      },
    ],
  ],
]

/** An automation calling a partner, its `retry` carrying `extra` beside `maxAttempts`. */
function retryOnAutomation(extra: Json): Probe {
  const app = (retry: Json): Json => ({
    automations: [
      {
        name: 'sync',
        trigger: { type: 'webhook', method: 'POST' },
        retry: { maxAttempts: 3, ...retry },
        actions: [
          {
            name: 'pull',
            type: 'http',
            operator: 'get',
            props: { url: 'https://partner.example.com/stock' },
          },
        ],
      },
    ],
  })
  return { place: 'app', valid: app({}), refused: app(extra) }
}

/** The same call, its step-level `retry` carrying `extra` beside `maxAttempts`. */
function retryOnStep(extra: Json): Probe {
  const app = (retry: Json): Json =>
    automation({
      name: 'pull',
      type: 'http',
      operator: 'get',
      props: { url: 'https://partner.example.com/stock' },
      retry: { maxAttempts: 3, ...retry },
    })
  return { place: 'app', valid: app({}), refused: app(extra) }
}

/** A `date/format` step, with `extra` beside its props. */
function inMemoryStep(extra: Json): Probe {
  const app = (more: Json): Json =>
    automation({
      name: 'stamp',
      type: 'date',
      operator: 'format',
      props: { input: '2026-11-25T09:00:00Z', pattern: 'yyyy-MM-dd' },
      ...more,
    })
  return { place: 'app', valid: app({}), refused: app(extra) }
}

/** An automation started by received mail, its trigger's `limits` carrying `extra`. */
function inboundMail(extra: Json): Probe {
  const app = (limits: Json): Json => ({
    env: [{ key: 'INBOUND_MAIL_TOKEN', secret: true }],
    automations: [
      {
        name: 'support-inbox',
        trigger: {
          type: 'email',
          source: { type: 'relay', token: '$env.INBOUND_MAIL_TOKEN' },
          limits: { attachments: 3, ...limits },
        },
        actions: [
          {
            name: 'notify',
            type: 'http',
            operator: 'get',
            props: { url: 'https://partner.example.com/new-mail' },
          },
        ],
      },
    ],
  })
  return { place: 'app', valid: app({}), refused: app(extra) }
}
