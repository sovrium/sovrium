/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals in `tables[]`: fields, row rules, table-level keys. */

import { topLevelKey, type Json, type Probe, type ProbeEntry } from './shapes'

/**
 * The probe app's `deals` table with its `stage` single-select carrying a
 * `conditions` lock, refused from 0.46, beside the same table without it.
 */
const singleSelectConditions: Probe = (() => {
  const deals = (stage: Json): Json => ({
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'due', type: 'date' },
          { id: 3, name: 'stage', type: 'single-select', options: ['Open', 'Won'], ...stage },
        ],
      },
    ],
  })
  return {
    place: 'app',
    valid: deals({}),
    refused: deals({ conditions: [{ when: 'Won', then: { readOnly: true } }] }),
  }
})()

/**
 * The probe app's `deals` table behind a row rule that compares `title` with a
 * `$currentUser` reference under `neq`, refused from 0.48 when the reference is
 * not a spelling the engine resolves (`.name`), beside the same rule naming
 * `.email`. The table is readable by everyone, so the rule is all that narrows it.
 */
const rowRuleCurrentUser: Probe = (() => {
  const deals = (value: string): Json => ({
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'due', type: 'date' },
          { id: 3, name: 'stage', type: 'single-select', options: ['Open', 'Won'] },
        ],
        permissions: { read: 'all' },
        rowLevelPermissions: { read: { when: { field: 'title', operator: 'neq', value } } },
      },
    ],
  })
  return {
    place: 'app',
    valid: deals('$currentUser.email'),
    refused: deals('$currentUser.name'),
  }
})()

/** One `employees` table, with `extra` merged into it. */
const employees = (extra: Json): Json => ({
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [{ id: 1, name: 'email', type: 'email' }],
      ...extra,
    },
  ],
})

export const TABLES_PROBES: readonly ProbeEntry[] = [
  // 0.45 → 0.46: a single-select's `conditions`, refused with its `rules` replacement (ADR-039 D2j).
  ['`conditions` on a `single-select` field', [singleSelectConditions]],
  // 0.47 → 0.48: a `$currentUser` value the engine cannot resolve (ADR-039 D2l).
  [
    'A value naming `$currentUser` that is not a known spelling (an unknown property, a space around it, another letter case, a misspelled path, a list entry), in a row rule, a view filter, a page data-source filter or a form choice filter',
    [rowRuleCurrentUser],
  ],
  // 0.47 → 0.48: an unread table key (ADR-039 D2r, G1).
  [
    '`tables[].allowForceDelete`',
    [
      topLevelKey(employees({}), employees({ allowForceDelete: true })),
      topLevelKey(employees({}), employees({ allowForceDelete: false })),
    ],
  ],
  // 0.47 → 0.48: a guest thread's honeypot and rate limit are always on.
  [
    '`tables[].comments.spamProtection.honeypot`',
    [guestThread({ honeypot: false }), guestThread({ honeypot: true })],
  ],
  ['`tables[].comments.spamProtection.rateLimitPerIp`', [guestThread({ rateLimitPerIp: 20 })]],
  // 0.47 → 0.48: the table access method is the operator's variable.
  [
    '`postgres.accessMethods`',
    [topLevelKey({}, { postgres: { accessMethods: { deals: 'orioledb' } } })],
  ],
  // 0.47 → 0.48: the engine recomputes stored views on migration and without blocking readers.
  [
    '`tables[].views[].refreshOnMigration`',
    [storedView({ refreshOnMigration: true }, {}), storedView({ refreshOnMigration: false }, {})],
  ],
  [
    '`tables[].views[].refresh.concurrently`',
    [
      {
        place: 'app',
        valid: storedView({}, { key: ['customer_id'] }).valid,
        refused: storedView({}, { concurrently: true, key: ['customer_id'] }).valid,
      },
    ],
  ],
  // 0.47 → 0.48: a webhook's retry waits on one jittered curve (DEC-1626).
  [
    '`tables[].webhooks[].retry.backoff`',
    [webhookRetry({ backoff: 'fixed' }), webhookRetry({ backoff: 'exponential' })],
  ],
  ['`tables[].webhooks[].retry.initialDelay`', [webhookRetry({ initialDelay: 1000 })]],
  ['`tables[].webhooks[].retry.maxDelay`', [webhookRetry({ maxDelay: 60_000 })]],
  // 0.47 → 0.48: every table is logged, each entry holding only what changed (ADR-039 D2r, G7).
  [
    '`tables[].activityLog`',
    [
      topLevelKey(employees({}), employees({ activityLog: false })),
      topLevelKey(employees({}), employees({ activityLog: true })),
    ],
  ],
  // 0.47 → 0.48: the engine derives a table's indexes from how the app reads it (ADR-039 D2r, G9).
  [
    '`fields[].indexed`',
    [
      topLevelKey(
        employees({}),
        employees({ fields: [{ id: 1, name: 'email', type: 'email', indexed: true }] })
      ),
      topLevelKey(
        employees({}),
        employees({ fields: [{ id: 1, name: 'email', type: 'email', indexed: false }] })
      ),
    ],
  ],
  [
    '`tables[].indexes`',
    [
      topLevelKey(
        employees({}),
        employees({ indexes: [{ name: 'idx_employees_email', fields: ['email'] }] })
      ),
      topLevelKey(
        employees({}),
        employees({ indexes: [{ name: 'uq_employees_email', fields: ['email'], unique: true }] })
      ),
    ],
  ],
]

/** The probe app's `orders` table with one materialized view, `extra` on the view and `refresh` its refresh block. */
function storedView(extra: Json, refresh: Json): Probe {
  const orders = (view: Json): Json => ({
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: 'customer_id', type: 'integer' }],
        views: [
          {
            id: 'order_totals',
            name: 'Order totals',
            query: 'SELECT customer_id FROM orders',
            materialized: true,
            ...view,
          },
        ],
      },
    ],
  })
  const block = Object.keys(refresh).length === 0 ? {} : { refresh }
  return { place: 'app', valid: orders(block), refused: orders({ ...block, ...extra }) }
}

/** The probe app's `deals` table posting to a partner, with `extra` in its webhook's `retry`. */
function webhookRetry(extra: Json): Probe {
  const deals = (retry: Json): Json => ({
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        webhooks: [
          {
            name: 'partner',
            url: 'https://partner.example.com/hooks/deals',
            events: ['create'],
            retry: { maxAttempts: 3, ...retry },
          },
        ],
      },
    ],
  })
  return { place: 'app', valid: deals({}), refused: deals(extra) }
}

/** The probe app's `deals` table taking guest comments, with `extra` in its `spamProtection`. */
function guestThread(extra: Json): Probe {
  const deals = (spamProtection: Json): Json => ({
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', comment: 'all' },
        comments: {
          guestComments: true,
          spamProtection: { blockedWords: ['casino'], ...spamProtection },
        },
      },
    ],
  })
  return { place: 'app', valid: deals({}), refused: deals(extra) }
}
