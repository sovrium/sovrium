/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationSteps } from './app-organization-step-validation'
import type { App } from './app'

const app = {
  name: 'cloud',
  auth: { organizations: { table: 'customers', sharedTables: ['price_book', 'intake'] } },
  tables: [
    { name: 'customers', fields: [] },
    { name: 'invoices', fields: [] },
    { name: 'price_book', fields: [], permissions: { read: 'authenticated' } },
    { name: 'intake', fields: [], permissions: { read: ['admin'] } },
  ],
} as unknown as App

/** A step written in the automation itself, in no loop, branch or named action. */
const atTheTop = { through: [], nested: false, scope: undefined } as const

const record = (operator: string, table: string, organization?: string) => ({
  ...atTheTop,
  step: {
    name: 'write',
    type: 'record',
    operator,
    props: { table, ...(organization === undefined ? {} : { organization }) },
  },
})
const lifecycle = (operator: string) => ({
  ...atTheTop,
  step: { name: 'end', type: 'auth', operator, props: { organization: '{{loop.item.id}}' } },
})

const inJob = (step: ReturnType<typeof record> | ReturnType<typeof lifecycle>) =>
  validateOrganizationSteps(app, { name: 'job', organizations: 'all' }, [step])
const inRun = (step: ReturnType<typeof record> | ReturnType<typeof lifecycle>, where: App = app) =>
  validateOrganizationSteps(where, { name: 'job' }, [step])

const ITEM = '{{loop.item.organization}}'

describe('steps of an automation serving every organisation', () => {
  test('name the organisation on every write to a customer table', () => {
    for (const operator of [
      'create',
      'update',
      'delete',
      'upsert',
      'batchCreate',
      'batchUpdate',
      'batchDelete',
      'batchUpsert',
    ]) {
      expect(inJob(record(operator, 'invoices'))[0]).toContain(
        'without saying for which organisation'
      )
      expect(inJob(record(operator, 'invoices', ITEM))).toEqual([])
    }
  })

  test('read every organisation, or one', () => {
    for (const operator of ['list', 'read', 'aggregate']) {
      expect(inJob(record(operator, 'invoices'))).toEqual([])
      expect(inJob(record(operator, 'invoices', ITEM))).toEqual([])
    }
  })

  test('name none on a shared table, and leave a templated table to the run', () => {
    expect(inJob(record('update', 'price_book'))).toEqual([])
    expect(inJob(record('update', 'price_book', ITEM))[0]).toContain('Remove organization')
    expect(inJob(record('update', '{{loop.item.table}}'))).toEqual([])
  })

  test('close, erase and list organisations', () => {
    for (const operator of ['closeOrganization', 'eraseOrganization', 'listOrganizations']) {
      expect(inJob(lifecycle(operator))).toEqual([])
      expect(inRun(lifecycle(operator))[0]).toContain('declaring organizations: all')
    }
  })
})

describe('steps of a run inside one organisation', () => {
  test('name no organisation', () => {
    expect(inRun(record('update', 'invoices'))).toEqual([])
    expect(inRun(record('update', 'invoices', ITEM))[0]).toContain(
      'already has the one it started in'
    )
  })

  test('add to a shared table only staff read, and change none', () => {
    expect(inRun(record('create', 'intake'))).toEqual([])
    expect(inRun(record('create', 'price_book'))[0]).toContain('adds to "price_book"')
    expect(inRun(record('update', 'intake'))[0]).toContain('changes "intake"')
    expect(inRun(record('list', 'price_book'))).toEqual([])
  })
})

describe('the record describing an organisation', () => {
  test('is updated by a step, never added or deleted', () => {
    expect(inRun(record('update', 'customers'))).toEqual([])
    expect(inJob(record('update', 'customers', ITEM))).toEqual([])
    for (const operator of ['create', 'upsert', 'delete']) {
      expect(inRun(record(operator, 'customers'))[0]).toContain('Update the record instead')
      expect(inJob(record(operator, 'customers', ITEM))[0]).toContain('Update the record instead')
    }
  })
})

const seeding = (mode: string) => ({
  ...atTheTop,
  step: { name: 'again', type: 'app', operator: 'seed', props: { mode } },
})

describe('a step seeding the app', () => {
  test('never resets one holding the records of customers, whatever the automation declares', () => {
    for (const organizations of ['all', undefined] as const) {
      const [refusal, ...others] = validateOrganizationSteps(
        app,
        { name: 'nightly', ...(organizations === undefined ? {} : { organizations }) },
        [seeding('reset')]
      )
      expect(refusal).toContain('Automation "nightly", step "again" uses mode reset')
      expect(refusal).toContain('every organisation')
      expect(others).toEqual([])
    }
  })

  test('may add what is missing, and reset an app whose tables are all shared or that has no customers', () => {
    const job = { name: 'nightly', organizations: 'all' } as const
    expect(validateOrganizationSteps(app, job, [seeding('if-empty')])).toEqual([])
    const shared = { ...app, tables: app.tables?.slice(2) } as unknown as App
    expect(validateOrganizationSteps(shared, job, [seeding('reset')])).toEqual([])
    const plain = { ...app, auth: {} } as unknown as App
    expect(validateOrganizationSteps(plain, { name: 'nightly' }, [seeding('reset')])).toEqual([])
  })
})

describe('an app serving no organisation', () => {
  test('refuses only the name of one', () => {
    const plain = { ...app, auth: {} } as unknown as App
    expect(inRun(record('delete', 'invoices'), plain)).toEqual([])
    expect(inRun(record('delete', 'invoices', ITEM), plain)).toHaveLength(1)
  })
})
