/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals on the page `form` component and on hosted `forms[]`. */

import { FORM, topLevelKey, type Json, type Probe, type ProbeEntry } from './shapes'

const form = (extra: Json): Probe => ({ valid: FORM, refused: { ...FORM, ...extra } })
const formField = (extra: Json): Probe => ({
  valid: FORM,
  refused: { ...FORM, fields: [{ field: 'title', ...extra }] },
})
const crudCreate = (onSuccess?: Json): Probe =>
  form({
    action: {
      type: 'crud',
      operation: 'create',
      table: 'deals',
      ...(onSuccess === undefined ? {} : { onSuccess }),
    },
  })

/**
 * A hosted form (`forms[]`, not a page `form` component) with one table field,
 * for a removal that lives on `forms[].fields[]`. Distinct from {@link formField}:
 * the page component's `fields[].disabledWhen` went in an earlier release, the
 * hosted form field's in 0.44, and each is refused by its own removed-keys module.
 */
const hostedFormField = (extra: Json): Probe => {
  const hosted = (field: Json): Json => ({
    forms: [{ id: 1, name: 'deal', title: 'Deal', submitTo: { table: 'deals' }, fields: [field] }],
  })
  const field: Json = { kind: 'table-field', column: 'title' }
  return { place: 'app', valid: hosted(field), refused: hosted({ ...field, ...extra }) }
}

/**
 * A hosted booking form whose appointment question reads the host's calendar,
 * with `extra` merged into its `busyTimes`.
 */
const appointmentBusyTimes = (extra: Json): Json => ({
  env: [{ key: 'HOST_WORK_CALENDAR', required: false }],
  tables: [
    {
      id: 1,
      name: 'bookings',
      fields: [
        { id: 1, name: 'email', type: 'email' },
        { id: 2, name: 'starts_at', type: 'datetime' },
        { id: 3, name: 'ends_at', type: 'datetime' },
        { id: 4, name: 'seat', type: 'integer' },
        { id: 5, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
      ],
      unique: [{ fields: ['starts_at', 'seat'] }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'consultation',
      title: 'Book a consultation',
      submitTo: { table: 'bookings' },
      fields: [
        { kind: 'table-field', column: 'email', required: true },
        {
          kind: 'appointment',
          name: 'slot',
          bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
          email: 'email',
          timezone: 'Europe/Paris',
          duration: '30m',
          weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
          busyTimes: {
            sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }],
            ...extra,
          },
        },
      ],
    },
  ],
})

/** A hosted contact form bound to the probe app's `deals`, with `extra` merged into it. */
const hostedForm = (extra: Json): Probe => {
  const hosted = (more: Json): Json => ({
    forms: [
      {
        id: 1,
        name: 'deal',
        title: 'Deal',
        submitTo: { table: 'deals' },
        fields: [{ kind: 'table-field', column: 'title' }],
        ...more,
      },
    ],
  })
  return { place: 'app', valid: hosted({}), refused: hosted(extra) }
}

export const FORMS_PROBES: readonly ProbeEntry[] = [
  ['`action: { type: crud, operation: create }` on a `form`', [crudCreate()]],
  [
    '`onSuccess.type: reset` and `onSuccess.type: successPage` of that create',
    [crudCreate({ type: 'reset' }), crudCreate({ type: 'successPage' })],
  ],
  ['`wizard`', [form({ wizard: { steps: [] } })]],
  ['`fieldGroups`', [form({ fieldGroups: [] })]],
  [
    '`fields[].visibleWhen`, `fields[].requiredWhen`, `fields[].disabledWhen`',
    ['visibleWhen', 'requiredWhen', 'disabledWhen'].map((key) =>
      formField({ [key]: { field: 'title', operator: 'isNotEmpty' } })
    ),
  ],
  [
    '`fields[].accept`, `fields[].dropZone`, `fields[].maxFiles`',
    [formField({ accept: ['image/*'] }), formField({ dropZone: true }), formField({ maxFiles: 2 })],
  ],
  [
    '`inlinePrefill` on a form declared in place (one without `formRef`)',
    [form({ inlinePrefill: { prefill: { title: 'x' } } })],
  ],
  // 0.43 → 0.44: a hosted form field's `disabledWhen`, deprecated and inert in 0.43 (ADR-039).
  [
    '`forms[].fields[].disabledWhen`',
    [hostedFormField({ disabledWhen: { field: 'title', operator: 'isNotEmpty' } })],
  ],
  // 0.47 → 0.48: the engine reads the host's calendars every five minutes.
  [
    '`forms[].fields[].busyTimes.refresh`',
    [topLevelKey(appointmentBusyTimes({}), appointmentBusyTimes({ refresh: '15m' }))],
  ],
  // 0.47 → 0.48: every form carries the honeypot and the answer limits.
  [
    '`forms[].antiSpam` (`honeypot`, `rateLimit`)',
    [
      hostedForm({ antiSpam: { honeypot: false } }),
      hostedForm({ antiSpam: { rateLimit: { perIp: 30, windowSeconds: 60 } } }),
    ],
  ],
  // 0.47 → 0.48: a redirect leaves as soon as the answer is accepted.
  [
    "`forms[].onSuccess.delaySeconds` (a redirect's, an ending's included)",
    [
      hostedForm({ onSuccess: { type: 'redirect', url: '/thanks', delaySeconds: 0 } }),
      hostedForm({ onSuccess: { type: 'redirect', url: '/thanks', delaySeconds: 2 } }),
    ],
  ],
]
