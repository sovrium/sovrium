/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatDocument } from '@/infrastructure/logging/cli-output'
import {
  dataOutcomeText,
  formatDevSessionBlock,
  formatRunningSessionBlock,
  instanceUrl,
  type DevSessionFacts,
} from './dev-session-block'

const FACTS: DevSessionFacts = {
  appName: 'crm',
  url: 'http://localhost:3000',
  adminUrl: 'http://localhost:3000/_admin/login',
  openUrl: 'http://localhost:3000/login',
  open: 'opened',
  signIn: { email: 'admin@crm.local', password: 'sovrium-dev-password' },
  devDir: '/home/me/crm/.sovrium/dev',
  data: { kept: false, adminCreated: true, seed: 'loaded' },
  configPath: '/home/me/crm/app.yaml',
  statusPath: '/home/me/crm/.sovrium/dev/status.json',
  statusTool: 'crm_config_status',
  boot: {
    header: [{ text: 'crm v1.0.0 (Sovrium v0.47.1)' }],
    warnings: [],
    successes: [
      { glyph: 'ok', text: 'Database: SQLite' },
      { glyph: 'ok', text: 'Server ready in 320ms' },
    ],
    token: [],
  },
  watching: 'Watching /home/me/crm/app.yaml and 2 linked files for changes',
}

const LOCK = { pid: 48_211, port: 3000, configHash: 'abc', configPath: '/home/me/crm/app.yaml' }

describe('dataOutcomeText', () => {
  test('names a fresh run with its admin and seed', () => {
    expect(dataOutcomeText({ kept: false, adminCreated: true, seed: 'loaded' })).toBe(
      'fresh: admin created, seed loaded'
    )
    expect(dataOutcomeText({ kept: false, adminCreated: false, seed: 'loaded' })).toBe(
      'fresh: seed loaded'
    )
  })

  test("states a loaded seed's record count and duration", () => {
    const fresh = { kept: false, adminCreated: true, seed: 'loaded' } as const
    expect(dataOutcomeText({ ...fresh, seedCost: { records: 3130, ms: 1412 } })).toBe(
      'fresh: admin created, seed loaded: 3,130 records in 1.4s'
    )
    expect(dataOutcomeText({ ...fresh, seedCost: { records: 1, ms: 412 } })).toBe(
      'fresh: admin created, seed loaded: 1 record in 412ms'
    )
    expect(dataOutcomeText({ ...fresh, seedCost: { records: 0, ms: 999.6 } })).toBe(
      'fresh: admin created, seed loaded: 0 records in 1.0s'
    )
  })

  test('says when there was no seed/ folder', () => {
    expect(dataOutcomeText({ kept: false, adminCreated: true, seed: 'none' })).toBe(
      'fresh: no seed/ folder'
    )
  })

  test('says a DATABASE_URL database was kept', () => {
    expect(dataOutcomeText({ kept: true, adminCreated: true, seed: 'loaded' })).toBe(
      'kept: DATABASE_URL is set, empty tables seeded'
    )
  })
})

describe('formatDevSessionBlock', () => {
  test('prints every row under its fixed label', () => {
    const text = formatDocument(formatDevSessionBlock(FACTS))
    expect(text).toContain('✓ Dev session: crm — Ctrl-C stops it')
    expect(text).toContain('→ App: http://localhost:3000\n')
    expect(text).toContain('→ Admin: http://localhost:3000/_admin/login')
    expect(text).toContain('→ Open: http://localhost:3000/login (opened)')
    expect(text).toContain('→ Sign in: admin@crm.local / sovrium-dev-password')
    expect(text).toContain('→ Data: /home/me/crm/.sovrium/dev (fresh: admin created, seed loaded)')
    expect(text).toContain('→ Config: /home/me/crm/app.yaml')
    expect(text).toContain('→ Status: /home/me/crm/.sovrium/dev/status.json')
    expect(text).toContain('`crm_config_status`')
    expect(text).not.toContain('⚠')
  })

  test('is one document: the boot header and checks, the watcher, the session, then the rows', () => {
    const lines = formatDocument(formatDevSessionBlock(FACTS)).split('\n')
    const at = (text: string): number => lines.findIndex((line) => line.includes(text))
    expect(lines.filter((line) => line.includes('(Sovrium v'))).toHaveLength(1)
    expect(at('crm v1.0.0 (Sovrium v0.47.1)')).toBeLessThan(at('✓ Database: SQLite'))
    expect(at('✓ Server ready in 320ms')).toBeLessThan(at('✓ Watching /home/me/crm/app.yaml'))
    expect(at('✓ Watching /home/me/crm/app.yaml and 2 linked files')).toBeLessThan(
      at('✓ Dev session: crm')
    )
    expect(at('✓ Dev session: crm')).toBeLessThan(at('→ App:'))
    expect(lines.filter((line) => line.trim() !== '').every((line) => line.startsWith('  '))).toBe(
      true
    )
  })

  test('puts the boot warnings and the session warnings in one group, above the checks', () => {
    const lines = formatDocument(
      formatDevSessionBlock({
        ...FACTS,
        data: { kept: false, adminCreated: true, seed: 'failed' },
        boot: { ...FACTS.boot, warnings: [{ glyph: 'warn', text: 'Email: not configured' }] },
      })
    ).split('\n')
    const boot = lines.findIndex((line) => line.includes('⚠ Email: not configured'))
    expect(lines[boot + 1]).toContain('⚠ Seed: failed')
    expect(boot).toBeLessThan(lines.findIndex((line) => line.includes('✓ Server ready')))
  })

  test('appends the one-time token row the boot handed back after the session rows', () => {
    const text = formatDocument(
      formatDevSessionBlock({
        ...FACTS,
        boot: { ...FACTS.boot, token: [{ glyph: 'at', text: 'First-admin token (POST /x):' }] },
      })
    )
    expect(text.indexOf('→ First-admin token')).toBeGreaterThan(text.indexOf('→ Next:'))
  })

  test('leaves out the watcher row when nothing is watched', () => {
    const text = formatDocument(formatDevSessionBlock({ ...FACTS, watching: undefined }))
    expect(text).not.toContain('Watching')
  })

  test('drops the account rows for an app without auth', () => {
    const text = formatDocument(
      formatDevSessionBlock({ ...FACTS, adminUrl: undefined, signIn: undefined })
    )
    expect(text).not.toContain('Sign in:')
    expect(text).not.toContain('Admin:')
  })

  test('warns on a kept database and on a failed seed, and names another instance', () => {
    const text = formatDocument(
      formatDevSessionBlock({
        ...FACTS,
        data: { kept: true, adminCreated: true, seed: 'failed' },
        other: { pid: 7, port: 3001 },
      })
    )
    expect(text).toContain('⚠ DATABASE_URL is set — dev did not reset this database')
    expect(text).toContain('⚠ Seed: failed — booted without seed data')
    expect(text).toContain('→ Also serving: sovrium start on port 3001 (PID 7)')
    expect(text).toContain('a separate database')
  })
})

describe('formatRunningSessionBlock', () => {
  test('repeats the session from its file and says the data was kept', () => {
    const text = formatDocument(
      formatRunningSessionBlock({
        lock: LOCK,
        session: {
          appName: 'crm',
          email: 'admin@crm.local',
          password: 'sovrium-dev-password',
          url: 'http://localhost:3000',
          signInUrl: 'http://localhost:3000/login',
          startedAt: '2026-10-24T09:00:00.000Z',
        },
        statusPath: '/s/status.json',
        status: { state: 'serving', seq: 4 },
      })
    )
    expect(text).toContain('✓ Already serving this project (PID 48211)')
    expect(text).toContain('→ Sign in: admin@crm.local / sovrium-dev-password')
    expect(text).toContain('→ Status: /s/status.json — serving, seq 4')
    expect(text).toContain('⚠ Data kept')
  })

  test('falls back to the lock when the session file is missing', () => {
    const text = formatDocument(
      formatRunningSessionBlock({ lock: LOCK, session: undefined, statusPath: '/s/status.json' })
    )
    expect(text).toContain('→ App: http://localhost:3000')
    expect(text).toContain('→ Sign in: run sovrium dev after stopping it')
  })

  test('warns when it was given another config than the one served', () => {
    const text = formatDocument(
      formatRunningSessionBlock({
        lock: LOCK,
        session: undefined,
        statusPath: '/s/status.json',
        otherConfig: '/home/me/crm/other.yaml',
      })
    )
    expect(text).toContain('one dev session per project')
  })
})

describe('instanceUrl', () => {
  test('names the port, or the socket', () => {
    expect(instanceUrl({ port: 3000 })).toBe('http://localhost:3000')
    expect(instanceUrl({ socketPath: '/run/app.sock' })).toBe('the socket /run/app.sock')
  })
})
