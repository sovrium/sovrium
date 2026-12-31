/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  describeHourlyMaintenance,
  hourlyCronExpression,
  hourlyMaintenanceJobs,
  hourlyMaintenanceMinute,
} from './hourly-maintenance'
import type { App } from '@/domain/models/app'

const NAMES = [
  'kestrel-crm',
  'heron-payroll',
  'osprey-inventory',
  'acme-shop',
  'city-library',
  'dental-clinic',
  'event-tickets',
  'field-service',
  'gym-bookings',
  'help-desk',
  'invoice-hub',
  'job-board',
  'know-base',
  'lead-tracker',
  'member-portal',
  'news-room',
  'order-desk',
  'parts-catalog',
  'quote-builder',
  'rental-fleet',
] as const

describe('hourlyMaintenanceMinute', () => {
  test('is a minute of the hour, the same for the same name', () => {
    for (const name of NAMES) {
      const minute = hourlyMaintenanceMinute(name)
      expect(Number.isInteger(minute)).toBe(true)
      expect(minute).toBeGreaterThanOrEqual(0)
      expect(minute).toBeLessThanOrEqual(59)
      expect(hourlyMaintenanceMinute(name)).toBe(minute)
    }
  })

  test('spreads twenty app names over at least ten minutes of the hour', () => {
    expect(new Set(NAMES.map(hourlyMaintenanceMinute)).size).toBeGreaterThanOrEqual(10)
  })
})

/** An app named `kestrel-crm` with the given top-level keys. */
const appOf = (extra: Record<string, unknown>): App =>
  ({ name: 'kestrel-crm', ...extra }) as unknown as App

describe('hourlyCronExpression and describeHourlyMaintenance', () => {
  const minute = hourlyMaintenanceMinute('kestrel-crm')
  const draftForm = {
    id: 1,
    name: 'enquiry',
    submitTo: { table: 'enquiries' },
    saveAndResume: { enabled: true },
    fields: [],
  }
  const automation = {
    name: 'log-enquiry',
    trigger: { type: 'webhook', method: 'POST' },
    actions: [],
  }
  test('run every hour at the app minute, and say so in one line', () => {
    expect(hourlyCronExpression('kestrel-crm')).toBe(`${String(minute)} * * * *`)
    expect(
      describeHourlyMaintenance(appOf({ auth: { strategies: [{ type: 'emailAndPassword' }] } }))
    ).toMatch(new RegExp(`hourly maintenance runs at minute ${String(minute)} of each hour`))
  })

  test('name only the jobs that apply to the app', () => {
    expect(
      describeHourlyMaintenance(appOf({ auth: { strategies: [{ type: 'emailAndPassword' }] } }))
    ).toEndWith('(account purge)')
    expect(
      describeHourlyMaintenance(appOf({ forms: [draftForm], automations: [automation] }))
    ).toEndWith('(form drafts, failure roll-up)')
  })

  test('a form without saveAndResume gives the draft expiry nothing to do', () => {
    expect(
      hourlyMaintenanceJobs(appOf({ forms: [{ ...draftForm, saveAndResume: undefined }] }))
    ).toEqual([])
  })

  test('no line for an app with no hourly job', () => {
    expect(describeHourlyMaintenance(appOf({ automations: [] }))).toBeUndefined()
  })
})
