/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { createRunWrittenFiles, RUN_BYTES } from './run-written-files'
import { starterMayReach, starterMayRemove, type StarterStanding } from './starter-file-gate'
import type { AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/** An app whose one bucket no attachment field stores into, open to any signed-in person. */
const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'uploads' }],
  tables: [],
} as unknown as App

const run: AutomationContext = { name: 'tidy', id: 'a-1', userId: 'u-1', startedByHand: true }
const member: StarterStanding = { kind: 'judged', caller: { role: 'member' } }

/** An environment that declares no public storage paths. */
const NO_PUBLIC_PATHS = {}

describe('starterMayReach in a bucket the starter may download', () => {
  test('admits a file the files API serves her', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'exports/week-41.csv', bucket: 'uploads', recorded: true },
        member
      )
    ).toBe(true)
  })

  test('refuses a chat attachment, which the files API serves no one', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'ai-chat/c-9/payslip.pdf', bucket: 'uploads', recorded: true },
        member
      )
    ).toBe(false)
  })

  test('refuses a chat attachment under another letter case', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'AI-Chat/c-9/payslip.pdf', bucket: 'uploads', recorded: true },
        member
      )
    ).toBe(false)
  })
})

describe('starterMayReach for a key the run read from a record', () => {
  test('refuses a chat attachment a record of hers names', () => {
    const read = {
      record: () => undefined,
      has: () => true,
      hasRunBytes: () => false,
      keyHasRunBytes: () => false,
      forget: () => undefined,
      entries: () => [],
    }
    const reading: AutomationContext = { ...run, readFiles: read }

    expect(
      starterMayReach(
        { app, automation: reading, env: NO_PUBLIC_PATHS },
        { key: 'ai-chat/c-9/payslip.pdf', bucket: 'uploads', recorded: true },
        member
      )
    ).toBe(false)
  })
})

describe('starterMayReach for a file no bucket holds', () => {
  test('refuses one another run wrote', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'tmp/automations/copy.txt', bucket: undefined, recorded: true },
        member
      )
    ).toBe(false)
  })

  test('admits one this run wrote', () => {
    const writtenFiles = createRunWrittenFiles()
    writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/copy.txt', RUN_BYTES)
    const wrote: AutomationContext = { ...run, writtenFiles }
    expect(
      starterMayReach(
        { app, automation: wrote, env: NO_PUBLIC_PATHS },
        { key: 'tmp/automations/copy.txt', bucket: undefined, recorded: true },
        member
      )
    ).toBe(true)
  })

  test('refuses one this run wrote into a bucket under the same key', () => {
    const writtenFiles = createRunWrittenFiles()
    writtenFiles.record('uploads', 'tmp/automations/copy.txt', RUN_BYTES)
    const wrote: AutomationContext = { ...run, writtenFiles }
    expect(
      starterMayReach(
        { app, automation: wrote, env: NO_PUBLIC_PATHS },
        { key: 'tmp/automations/copy.txt', bucket: undefined, recorded: true },
        member
      )
    ).toBe(false)
  })

  test('refuses one the store holds with no catalog row, which may outlive a removed file', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'backups/crm/golden.tar.gz', bucket: undefined, recorded: false },
        member
      )
    ).toBe(false)
  })

  test('admits one with no catalog row that this run wrote', () => {
    const writtenFiles = createRunWrittenFiles()
    writtenFiles.record(UNATTRIBUTED_BUCKET, 'backups/crm/today.tar.gz', RUN_BYTES)
    const wrote: AutomationContext = { ...run, writtenFiles }
    expect(
      starterMayReach(
        { app, automation: wrote, env: NO_PUBLIC_PATHS },
        { key: 'backups/crm/today.tar.gz', bucket: undefined, recorded: false },
        member
      )
    ).toBe(true)
  })

  test('refuses a temporary copy another run made even when its catalog row is gone', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'tmp/automations/copy.txt', bucket: undefined, recorded: false },
        member
      )
    ).toBe(false)
  })

  test('refuses a temporary copy respelt in another letter case', () => {
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'Tmp/Automations/copy.txt', bucket: undefined, recorded: false },
        member
      )
    ).toBe(false)
  })

  test('admits it to a run nobody started and to an admin starter', () => {
    const open: StarterStanding = { kind: 'open' }
    expect(
      starterMayReach(
        { app, automation: run, env: NO_PUBLIC_PATHS },
        { key: 'tmp/automations/copy.txt', bucket: undefined, recorded: true },
        open
      )
    ).toBe(true)
  })
})

/** A catalog entry as the removal gate reads it. */
const entry = (key: string, bucket: string | undefined, uploadedBy?: string) => ({
  key,
  bucket,
  recorded: true,
  uploadedBy,
})

describe('starterMayRemove', () => {
  /** The desk with an admin-only archive, a shared exports folder and a field's bucket. */
  const office = {
    ...app,
    buckets: [
      { name: 'uploads' },
      { name: 'archive', permissions: { delete: ['admin'] } },
      { name: 'exports', permissions: { delete: 'authenticated' } },
      { name: 'contracts' },
    ],
    tables: [
      {
        id: 1,
        name: 'staff',
        fields: [{ id: 1, name: 'contract', type: 'single-attachment', bucket: 'contracts' }],
      },
    ],
  } as unknown as App

  test('opens to a run nobody started and to an admin starter', () => {
    expect(starterMayRemove(office, run, entry('a.txt', 'archive'), { kind: 'open' })).toBe(true)
  })

  test('admits a file the run wrote, in a bucket or in none', () => {
    const writtenFiles = createRunWrittenFiles()
    writtenFiles.record('contracts', 'c.txt', RUN_BYTES)
    writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/d.txt', RUN_BYTES)
    const wrote: AutomationContext = { ...run, writtenFiles }
    expect(starterMayRemove(office, wrote, entry('c.txt', 'contracts'), member)).toBe(true)
    expect(starterMayRemove(office, wrote, entry('tmp/d.txt', undefined), member)).toBe(true)
  })

  test("refuses a field's file even when the run read its key, and an uncatalogued file", () => {
    const reading: AutomationContext = {
      ...run,
      readFiles: {
        record: () => {},
        has: () => true,
        hasRunBytes: () => false,
        keyHasRunBytes: () => false,
        forget: () => {},
        entries: () => [],
      },
    }
    expect(starterMayRemove(office, reading, entry('c.txt', 'contracts', 'u-1'), member)).toBe(
      false
    )
    expect(starterMayRemove(office, run, entry('bundle.tgz', undefined), member)).toBe(false)
  })

  test('follows the bucket delete rung, not the download one', () => {
    expect(starterMayRemove(office, run, entry('h.txt', 'archive'), member)).toBe(false)
    expect(starterMayRemove(office, run, entry('r.txt', 'exports'), member)).toBe(true)
  })

  test('an undeclared delete admits only the recorded uploader', () => {
    expect(starterMayRemove(office, run, entry('u.txt', 'uploads', 'u-1'), member)).toBe(true)
    expect(starterMayRemove(office, run, entry('u.txt', 'uploads', 'u-2'), member)).toBe(false)
    expect(starterMayRemove(office, run, entry('u.txt', 'uploads'), member)).toBe(false)
  })

  test('refuses a chat attachment and a guest starter', () => {
    const guest: StarterStanding = { kind: 'judged', caller: undefined }
    expect(starterMayRemove(office, run, entry('ai-chat/c/p.pdf', 'exports'), member)).toBe(false)
    expect(starterMayRemove(office, run, entry('r.txt', 'exports'), guest)).toBe(false)
  })
})
