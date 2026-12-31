/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
} from '../auth/organization-reach-service'
import {
  RESYNC_EVERY_READER,
  RESYNC_ROWS_KEY,
  scopeChangeToReader,
  withinAdmittedRows,
  withinOrganization,
  type RowReadRule,
} from './realtime-row-scope-service'

const northOnly: RowReadRule = (row) => row['region'] === 'north'

const payload = (region: string) => ({ id: 'n1', fields: { summary: 'Truck 12', region } })

const base = { type: 'change', table: 'dispatch_notes', recordId: 'n1', timestamp: 't' }

describe('scopeChangeToReader', () => {
  test('delivers an insert whose row passes, unchanged', () => {
    const event = { ...base, event: 'insert', record: payload('north') }
    expect(scopeChangeToReader(event, northOnly)).toBe(event)
  })

  test('withholds an insert whose row the rule hides', () => {
    const event = { ...base, event: 'insert', record: payload('south') }
    expect(scopeChangeToReader(event, northOnly)).toBeUndefined()
  })

  test('delivers an update of a visible row that stays in view, unchanged', () => {
    const event = {
      ...base,
      event: 'update',
      record: { id: 'n1', fields: { summary: 'Truck 14', region: 'north' } },
      oldRecord: payload('north'),
    }
    expect(scopeChangeToReader(event, northOnly)).toBe(event)
  })

  test('delivers an update bringing a hidden row into view without the row as it stood', () => {
    const event = {
      ...base,
      event: 'update',
      record: payload('north'),
      oldRecord: { id: 'n1', fields: { summary: 'Hidden draft', region: 'south' } },
    }
    expect(scopeChangeToReader(event, northOnly)).toEqual({
      ...base,
      event: 'update',
      record: payload('north'),
    })
  })

  test('withdraws an update that takes a visible row out of view as a bare delete', () => {
    const event = {
      ...base,
      event: 'update',
      origin: 'user',
      record: payload('south'),
      oldRecord: payload('north'),
    }
    expect(scopeChangeToReader(event, northOnly)).toEqual({ ...base, event: 'delete' })
  })

  test('withholds an update of a row the subscriber never saw', () => {
    const event = {
      ...base,
      event: 'update',
      record: payload('south'),
      oldRecord: payload('south'),
    }
    expect(scopeChangeToReader(event, northOnly)).toBeUndefined()
  })

  test('withholds an update that carries no previous row and no longer passes', () => {
    const event = { ...base, event: 'update', record: payload('south') }
    expect(scopeChangeToReader(event, northOnly)).toBeUndefined()
  })

  test('delivers a delete of a row that passed, without its fields', () => {
    const event = { ...base, event: 'delete', oldRecord: payload('north') }
    expect(scopeChangeToReader(event, northOnly)).toEqual({ ...base, event: 'delete' })
  })

  test('withholds a delete of a hidden row, and one carrying no row', () => {
    expect(
      scopeChangeToReader({ ...base, event: 'delete', oldRecord: payload('south') }, northOnly)
    ).toBeUndefined()
    expect(scopeChangeToReader({ ...base, event: 'delete' }, northOnly)).toBeUndefined()
  })

  test('hands the rule the row flattened with its id', () => {
    const seen: unknown[] = []
    const rule: RowReadRule = (row) => seen.push(row) > 0
    scopeChangeToReader({ ...base, event: 'insert', record: payload('north') }, rule)
    expect(seen).toEqual([{ id: 'n1', summary: 'Truck 12', region: 'north' }])
  })

  test('with no rule, delivers every change and strips a delete down to its id', () => {
    const insert = { ...base, event: 'insert', record: payload('south') }
    expect(scopeChangeToReader(insert, undefined)).toBe(insert)
    expect(
      scopeChangeToReader({ ...base, event: 'delete', oldRecord: payload('south') }, undefined)
    ).toEqual({ ...base, event: 'delete' })
  })

  test('withholds an event of an unknown kind', () => {
    expect(scopeChangeToReader({ ...base, event: 'truncate' }, () => true)).toBeUndefined()
  })

  describe('a resync notice', () => {
    const notice = {
      type: 'resync',
      table: 'dispatch_notes',
      reason: 'bulk-change',
      timestamp: 't',
    }
    const rows = [
      { id: '1', region: 'south' },
      { id: '2', region: 'north' },
    ]

    test('reaches a reader when one changed row passes, without the rows', () => {
      expect(scopeChangeToReader({ ...notice, [RESYNC_ROWS_KEY]: rows }, northOnly)).toEqual(notice)
    })

    test('is withheld when no changed row passes', () => {
      expect(
        scopeChangeToReader({ ...notice, [RESYNC_ROWS_KEY]: [rows[0]] }, northOnly)
      ).toBeUndefined()
      expect(scopeChangeToReader(notice, northOnly)).toBeUndefined()
    })

    test('reaches an unrestricted reader, without the rows', () => {
      expect(scopeChangeToReader({ ...notice, [RESYNC_ROWS_KEY]: rows }, undefined)).toEqual(notice)
    })

    test('marked for every reader, reaches a reader whatever her row rule, and carries no row', () => {
      const tableWide = { ...notice, [RESYNC_ROWS_KEY]: RESYNC_EVERY_READER }
      expect(scopeChangeToReader(tableWide, () => false)).toEqual(notice)
      expect(scopeChangeToReader(tableWide, northOnly)).toEqual(notice)
      expect(scopeChangeToReader(tableWide, undefined)).toEqual(notice)
    })
  })
})

describe('withinAdmittedRows', () => {
  test('keeps the rule as it is for a reader admitted to every row', () => {
    expect(withinAdmittedRows(northOnly, { kind: 'every-row' })).toBe(northOnly)
    expect(withinAdmittedRows(undefined, { kind: 'every-row' })).toBeUndefined()
  })

  test('passes only the granted rows, comparing ids as strings', () => {
    const reads = withinAdmittedRows(undefined, { kind: 'granted-rows', ids: ['7'] })!
    expect(reads({ id: 7, region: 'south' })).toBe(true)
    expect(reads({ id: '8', region: 'north' })).toBe(false)
  })

  test('holds a granted row to the rule as well', () => {
    const reads = withinAdmittedRows(northOnly, { kind: 'granted-rows', ids: ['7'] })!
    expect(reads({ id: '7', region: 'north' })).toBe(true)
    expect(reads({ id: '7', region: 'south' })).toBe(false)
  })

  test('withholds every change of another row, insert, update, delete and resync alike', () => {
    const reads = withinAdmittedRows(undefined, { kind: 'granted-rows', ids: ['n1'] })
    const other = { ...base, recordId: 'n2' }
    const row = { id: 'n2', fields: { summary: 'Truck 9', region: 'north' } }
    expect(scopeChangeToReader({ ...other, event: 'insert', record: row }, reads)).toBeUndefined()
    expect(
      scopeChangeToReader({ ...other, event: 'update', record: row, oldRecord: row }, reads)
    ).toBeUndefined()
    expect(
      scopeChangeToReader({ ...other, event: 'delete', oldRecord: row }, reads)
    ).toBeUndefined()
    const resync = { type: 'resync', table: 'dispatch_notes', [RESYNC_ROWS_KEY]: [{ id: 'n2' }] }
    expect(scopeChangeToReader(resync, reads)).toBeUndefined()
    const own = { ...base, event: 'insert', record: payload('south') }
    expect(scopeChangeToReader(own, reads)).toBe(own)
  })

  test('admits no row for a reader admitted to none', () => {
    expect(withinAdmittedRows(undefined, { kind: 'no-row' })!({ id: 'n1' })).toBe(false)
  })
})

const row = (organization?: string) => ({
  id: '1',
  region: 'north',
  ...(organization === undefined ? {} : { organization_id: organization }),
})

describe('withinOrganization', () => {
  const app = {
    auth: { organizations: { sharedTables: ['plans'] } },
    tables: [{ name: 'projects' }, { name: 'plans' }],
  }
  const hers = reachOfOrganization(app, { id: 'org-a' })

  test('passes a row of her organisation, and no other', () => {
    const rule = withinOrganization(undefined, hers, 'projects')
    expect([row('org-a'), row('org-b'), row()].map((each) => rule?.(each))).toEqual([
      true,
      false,
      false,
    ])
  })

  test('keeps the rule she already had', () => {
    const rule = withinOrganization(northOnly, hers, 'projects')
    expect(rule?.(row('org-a'))).toBe(true)
    expect(rule?.({ ...row('org-a'), region: 'south' })).toBe(false)
  })

  test('passes nothing of a customer table to somebody who works in none', () => {
    expect(withinOrganization(undefined, reachOfNobody(app), 'projects')?.(row('org-a'))).toBe(
      false
    )
  })

  test('leaves the rule as it was on a shared table, for staff, a job, and an app serving none', () => {
    expect(withinOrganization(northOnly, hers, 'plans')).toBe(northOnly)
    expect(withinOrganization(northOnly, reachOfStaff(app), 'projects')).toBe(northOnly)
    expect(withinOrganization(northOnly, reachOfInstanceJob(app), 'projects')).toBe(northOnly)
    expect(withinOrganization(undefined, NEUTRAL_REACH, 'projects')).toBeUndefined()
  })

  test('a change of another organisation is delivered in no form', () => {
    const rule = withinOrganization(undefined, hers, 'projects')
    const theirs = { id: 'n1', fields: { name: 'Quay', organization_id: 'org-b' } }
    const events = [
      { ...base, event: 'insert', record: theirs },
      { ...base, event: 'update', record: theirs, oldRecord: theirs },
      { ...base, event: 'delete', oldRecord: theirs },
      { type: 'resync', table: 'projects', [RESYNC_ROWS_KEY]: [row('org-b')] },
    ]
    expect(events.map((event) => scopeChangeToReader(event, rule))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })
})
