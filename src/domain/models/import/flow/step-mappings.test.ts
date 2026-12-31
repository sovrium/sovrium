/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { catalogueEntryOf } from './app-catalogue-service'
import { STEP_MAPPINGS, TRIGGER_MAPPINGS, lookupStep, lookupTrigger } from './step-mappings'

/**
 * The domain may not import the library, so the connection targets are checked
 * against the library's source text: the file exists and declares the operation.
 */
const libraryPath = (slug: string): string =>
  join(process.cwd(), 'src', 'library', 'connection', `${slug}.ts`)

/** Whether the library, else the observed-apps catalogue, declares `operation` on `slug`. */
const declares = (slug: string, operation: string): boolean =>
  existsSync(libraryPath(slug))
    ? readFileSync(libraryPath(slug), 'utf-8').includes(`name: '${operation}'`)
    : (catalogueEntryOf(slug)?.operations.some((one) => one.name === operation) ?? false)

describe('STEP_MAPPINGS', () => {
  test('every connection target is a library or catalogue connection declaring the operation', () => {
    for (const rows of Object.values(STEP_MAPPINGS))
      for (const row of rows)
        if (row.target.kind === 'connection')
          expect(declares(row.target.connection, row.target.operation), row.source).toBe(true)
  })

  test('a step and operation pair appears once per tool', () => {
    for (const rows of Object.values(STEP_MAPPINGS)) {
      const keys = rows.map((row) => `${row.source}#${row.operation ?? ''}`)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  test('every code step is a TODO', () => {
    for (const rows of Object.values(STEP_MAPPINGS))
      for (const row of rows)
        if (row.target.kind === 'action' && row.target.action.type === 'code')
          expect(row.todo).toBeDefined()
  })
})

describe('lookupStep', () => {
  test('a specific operation wins over the step type', () => {
    expect(lookupStep('n8n', 'n8n-nodes-base.airtable', 'delete')?.target).toEqual({
      kind: 'action',
      action: { type: 'record', operator: 'delete' },
    })
  })

  test('an app step maps to a library connection call', () => {
    expect(lookupStep('n8n', 'n8n-nodes-base.slack', 'message.post')?.target).toEqual({
      kind: 'connection',
      connection: 'slack',
      operation: 'post-message',
    })
  })

  test('an unregistered step or operation is a TODO', () => {
    expect(lookupStep('n8n', 'n8n-nodes-base.merge')).toBeUndefined()
    expect(lookupStep('n8n', 'n8n-nodes-base.slack', 'channel.archive')).toBeUndefined()
  })
})

describe('lookupTrigger', () => {
  test('maps an n8n schedule and a Make custom webhook', () => {
    expect(lookupTrigger('n8n', 'n8n-nodes-base.scheduleTrigger')?.target).toBe('cron')
    expect(lookupTrigger('make', 'gateway:CustomWebHook')?.target).toBe('webhook')
  })

  test('every tool has at least one trigger row', () => {
    for (const rows of Object.values(TRIGGER_MAPPINGS)) expect(rows.length).toBeGreaterThan(0)
  })
})
