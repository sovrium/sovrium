/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { createParkedStepCell } from '../action-handlers/parked-step-files'
import {
  createRunWrittenFiles,
  PRE_EXISTING_BYTES,
  RUN_BYTES,
} from '../action-handlers/run-written-files'
import {
  ABSENT_FINGERPRINT,
  UNKNOWN_FINGERPRINT,
  fingerprintAt,
  fingerprintOf,
  parseStoredRunLedgers,
  pausesWithLedgers,
  restoreRunLedgers,
  snapshotRunLedgers,
  unchangedEntries,
} from './run-ledger-persistence'

/** A key the store cannot answer for: its reads fail, but not as "nothing is there". */
const UNREADABLE = '\u0000unreadable'

/**
 * A store that hashes: it holds `files` by key, and gives no identity of its
 * own. It hashes as it reads and has no whole-file download: a fingerprint
 * never holds an object in memory whole.
 */
const storeOf = (files: Readonly<Record<string, string>>) =>
  StorageService.of({
    hashObject: (key: string) => {
      const text = files[key]
      if (text === undefined || text === UNREADABLE) {
        return Effect.fail(new StorageError({ cause: 'cannot read' }))
      }
      const bytes = new TextEncoder().encode(text)
      return Effect.succeed({
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })
    },
    objectIdentity: () => Effect.succeed({ kind: 'none' as const }),
    statObject: (key: string) =>
      files[key] === undefined
        ? Effect.fail(new StorageError({ cause: storageObjectNotFound(key) }))
        : Effect.fail(new StorageError({ cause: 'the store did not answer' })),
  } as unknown as StorageService['Service'])

/**
 * A store with identities: `objects` maps each key to its identity, `absent`
 * when nothing is there; a key it does not list fails the metadata call.
 */
const identityStoreOf = (objects: Readonly<Record<string, string>>) =>
  StorageService.of({
    objectIdentity: (key: string) => {
      const value = objects[key]
      if (value === undefined) return Effect.fail(new StorageError({ cause: 'no answer' }))
      return Effect.succeed(
        value === 'absent' ? { kind: 'absent' as const } : { kind: 'identity' as const, value }
      )
    },
  } as unknown as StorageService['Service'])

const withIdentityStore = <A>(
  objects: Readonly<Record<string, string>>,
  program: Effect.Effect<A, never, StorageService | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(StorageService, identityStoreOf(objects))
    )
  )

const withStore = <A>(
  files: Readonly<Record<string, string>>,
  program: Effect.Effect<A, never, StorageService | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(withinReach(NEUTRAL_REACH), Effect.provideService(StorageService, storeOf(files)))
  )

/** The ledgers of a run that stored a quote, copied a contract and read a plan. */
const pausedRun = () => {
  const writtenFiles = createRunWrittenFiles()
  writtenFiles.record('message-attachments', 'courrier/lefort-signe.pdf', RUN_BYTES)
  writtenFiles.record('message-attachments', 'courrier/duval-copie.pdf', PRE_EXISTING_BYTES)
  const readFiles = createRunWrittenFiles()
  readFiles.record('plans', 'plan-cuisine.pdf', PRE_EXISTING_BYTES)
  return { writtenFiles, readFiles }
}

const STORE = {
  'courrier/lefort-signe.pdf': 'devis signe',
  'courrier/duval-copie.pdf': 'contrat',
  'plan-cuisine.pdf': 'plan',
}

describe('fingerprintOf', () => {
  test('the same bytes print the same, different bytes of one size do not', () => {
    const a = new TextEncoder().encode('devis')
    expect(fingerprintOf(a)).toBe(fingerprintOf(new TextEncoder().encode('devis')))
    expect(fingerprintOf(a)).not.toBe(fingerprintOf(new TextEncoder().encode('devit')))
    expect(fingerprintOf(a).startsWith('sha256:5:')).toBe(true)
  })
})

describe('fingerprintAt in sha256', () => {
  test('prints a streamed hash exactly as the bytes hashed in memory print', async () => {
    const print = await withStore(STORE, fingerprintAt('plan-cuisine.pdf', 'sha256'))
    expect(print).toBe(fingerprintOf(new TextEncoder().encode('plan')))
  })

  test('a key nothing holds is absent, one the store cannot read is unknown', async () => {
    const files = { 'scan.pdf': UNREADABLE }
    expect(await withStore(files, fingerprintAt('missing.pdf', 'sha256'))).toBe(ABSENT_FINGERPRINT)
    expect(await withStore(files, fingerprintAt('scan.pdf', 'sha256'))).toBe(UNKNOWN_FINGERPRINT)
  })
})

describe('snapshot and restore', () => {
  test('a ledger round-trips through its stored form with every entry and its standing', async () => {
    const stored = await withStore(STORE, snapshotRunLedgers(pausedRun()))
    const json = JSON.parse(JSON.stringify(stored)) as unknown
    const { writtenFiles, readFiles } = await withStore(STORE, restoreRunLedgers(json))
    expect(writtenFiles.hasRunBytes('message-attachments', 'courrier/lefort-signe.pdf')).toBe(true)
    expect(writtenFiles.has('message-attachments', 'courrier/duval-copie.pdf')).toBe(true)
    // Restored standing is never more than what was recorded.
    expect(writtenFiles.hasRunBytes('message-attachments', 'courrier/duval-copie.pdf')).toBe(false)
    expect(readFiles.has('plans', 'plan-cuisine.pdf')).toBe(true)
    expect(readFiles.hasRunBytes('plans', 'plan-cuisine.pdf')).toBe(false)
  })

  test('an entry whose object changed during the pause is dropped, the others kept', async () => {
    const stored = await withStore(STORE, snapshotRunLedgers(pausedRun()))
    const changed = { ...STORE, 'courrier/lefort-signe.pdf': 'autre devis' }
    const { writtenFiles, readFiles } = await withStore(changed, restoreRunLedgers(stored))
    expect(writtenFiles.has('message-attachments', 'courrier/lefort-signe.pdf')).toBe(false)
    expect(writtenFiles.has('message-attachments', 'courrier/duval-copie.pdf')).toBe(true)
    expect(readFiles.has('plans', 'plan-cuisine.pdf')).toBe(true)
  })

  test('an object removed during the pause, or written where none was, drops its entry', async () => {
    const run = pausedRun()
    run.writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/gone.csv', RUN_BYTES)
    const stored = await withStore(STORE, snapshotRunLedgers(run))
    expect(stored.written.find((e) => e.key === 'tmp/automations/gone.csv')?.fingerprint).toBe(
      ABSENT_FINGERPRINT
    )
    const later = { 'courrier/duval-copie.pdf': 'contrat', 'tmp/automations/gone.csv': 'x' }
    const { writtenFiles } = await withStore(later, restoreRunLedgers(stored))
    expect(writtenFiles.has('message-attachments', 'courrier/lefort-signe.pdf')).toBe(false)
    expect(writtenFiles.has(UNATTRIBUTED_BUCKET, 'tmp/automations/gone.csv')).toBe(false)
    expect(writtenFiles.has('message-attachments', 'courrier/duval-copie.pdf')).toBe(true)
  })

  test('an object the store cannot read is unknown, never absent, and is dropped', async () => {
    const run = pausedRun()
    run.writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/locked.csv', RUN_BYTES)
    const unreadable = { ...STORE, 'tmp/automations/locked.csv': UNREADABLE }
    const stored = await withStore(unreadable, snapshotRunLedgers(run))
    expect(stored.written.find((e) => e.key === 'tmp/automations/locked.csv')?.fingerprint).toBe(
      UNKNOWN_FINGERPRINT
    )
    const { writtenFiles } = await withStore(unreadable, restoreRunLedgers(stored))
    expect(writtenFiles.has(UNATTRIBUTED_BUCKET, 'tmp/automations/locked.csv')).toBe(false)
  })

  test('an object absent at the pause and unreadable at the resume is dropped', async () => {
    const run = pausedRun()
    run.writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/gone.csv', RUN_BYTES)
    const stored = await withStore(STORE, snapshotRunLedgers(run))
    const later = { ...STORE, 'tmp/automations/gone.csv': UNREADABLE }
    const { writtenFiles } = await withStore(later, restoreRunLedgers(stored))
    expect(writtenFiles.has(UNATTRIBUTED_BUCKET, 'tmp/automations/gone.csv')).toBe(false)
  })

  test('nothing stored, or a value that is not a ledger, restores two empty ledgers', async () => {
    for (const raw of [null, undefined, 'not json', { v: 2, written: [] }, []]) {
      const { writtenFiles, readFiles } = await withStore(STORE, restoreRunLedgers(raw))
      expect(writtenFiles.entries()).toEqual([])
      expect(readFiles.entries()).toEqual([])
    }
  })
})

describe('parseStoredRunLedgers', () => {
  test('a malformed entry is left out, a JSON text is read', () => {
    const parsed = parseStoredRunLedgers(
      JSON.stringify({
        v: 1,
        written: [
          { bucket: 'a', key: 'k.pdf', carriesRunBytes: true, fingerprint: '1:x' },
          { bucket: 3, key: 'bad.pdf', carriesRunBytes: true, fingerprint: '1:x' },
          { bucket: null, key: '', carriesRunBytes: true, fingerprint: '1:x' },
        ],
        read: 'nope',
      })
    )
    expect(parsed.written).toEqual([
      { bucket: 'a', key: 'k.pdf', carriesRunBytes: true, fingerprint: '1:x' },
    ])
    expect(parsed.read).toEqual([])
  })

  test('a text that is not JSON, or another version, restores nothing', () => {
    const empty = { v: 1, written: [], read: [] } as const
    expect(parseStoredRunLedgers('{"v":1,')).toEqual(empty)
    expect(parseStoredRunLedgers({ v: 2, written: [], read: [] })).toEqual(empty)
    expect(parseStoredRunLedgers(null)).toEqual(empty)
  })

  test('a standing that is not exactly true reads as none', () => {
    const parsed = parseStoredRunLedgers({
      v: 1,
      written: [{ bucket: null, key: 'k', carriesRunBytes: 'yes', fingerprint: 'absent' }],
      read: [],
    })
    expect(parsed.written[0]?.carriesRunBytes).toBe(false)
  })
})

describe('unchangedEntries', () => {
  test('keeps only the entries whose fingerprint, taken again in its own kind, is the same', () => {
    const entries = [
      { bucket: 'a', key: 'same.pdf', carriesRunBytes: true, fingerprint: 'sha256:3:abc' },
      { bucket: 'a', key: 'changed.pdf', carriesRunBytes: true, fingerprint: 'sha256:3:abc' },
      { bucket: 'a', key: 'stat.pdf', carriesRunBytes: true, fingerprint: 'stat:s3:e1:3:t' },
    ]
    const now = new Map([
      ['sha256|same.pdf', 'sha256:3:abc'],
      ['sha256|changed.pdf', 'sha256:3:abd'],
      ['identity|stat.pdf', 'stat:s3:e1:3:t'],
    ])
    expect(unchangedEntries(entries, now)).toEqual([
      { bucket: 'a', key: 'same.pdf', carriesRunBytes: true },
      { bucket: 'a', key: 'stat.pdf', carriesRunBytes: true },
    ])
  })

  test('an unknown fingerprint matches nothing, even another unknown', () => {
    const entries = [{ bucket: null, key: 'k', carriesRunBytes: true, fingerprint: 'unknown' }]
    expect(unchangedEntries(entries, new Map([['sha256|k', 'unknown']]))).toEqual([])
  })

  test('a hash stored before fingerprints named their kind is read as a SHA-256', () => {
    const hex = 'a'.repeat(64)
    const entries = [{ bucket: null, key: 'k', carriesRunBytes: true, fingerprint: `3:${hex}` }]
    const now = new Map([['sha256|k', `sha256:3:${hex}`]])
    expect(unchangedEntries(entries, now)).toHaveLength(1)
  })
})

describe('pausesWithLedgers', () => {
  test('an approval or a long wait pauses; an ending does not', () => {
    expect(pausesWithLedgers('waiting-approval')).toBe(true)
    expect(pausesWithLedgers('waiting-delay')).toBe(true)
    expect(pausesWithLedgers('success')).toBe(false)
    expect(pausesWithLedgers('failure')).toBe(false)
  })
})

describe('fingerprints from the store identity', () => {
  test('an untouched object keeps its entry, without reading its bytes', async () => {
    const objects = { 'courrier/lefort-signe.pdf': 'local:11:42:1000000001:1000000001' }
    const run = pausedRun()
    const stored = await withIdentityStore(objects, snapshotRunLedgers(run))
    expect(stored.written[0]?.fingerprint).toBe('stat:local:11:42:1000000001:1000000001')
    const { writtenFiles } = await withIdentityStore(objects, restoreRunLedgers(stored))
    expect(writtenFiles.hasRunBytes('message-attachments', 'courrier/lefort-signe.pdf')).toBe(true)
  })

  test('a rewrite of the same size in place drops the entry', async () => {
    const before = { 'courrier/lefort-signe.pdf': 'local:11:42:1000000001:1000000001' }
    const after = { 'courrier/lefort-signe.pdf': 'local:11:42:1000000777:1000000777' }
    const stored = await withIdentityStore(before, snapshotRunLedgers(pausedRun()))
    const { writtenFiles } = await withIdentityStore(after, restoreRunLedgers(stored))
    expect(writtenFiles.has('message-attachments', 'courrier/lefort-signe.pdf')).toBe(false)
  })

  test('a metadata call that fails is unknown, at the pause or at the resume', async () => {
    const stored = await withIdentityStore({}, snapshotRunLedgers(pausedRun()))
    expect(stored.written.map((entry) => entry.fingerprint)).toEqual([
      UNKNOWN_FINGERPRINT,
      UNKNOWN_FINGERPRINT,
    ])
    const known = { 'courrier/lefort-signe.pdf': 'bytea:id-1:2:11' }
    const paused = await withIdentityStore(known, snapshotRunLedgers(pausedRun()))
    const { writtenFiles } = await withIdentityStore({}, restoreRunLedgers(paused))
    expect(writtenFiles.entries()).toEqual([])
  })

  test('an object absent at the pause stays matched while it is absent', async () => {
    const objects = { 'courrier/lefort-signe.pdf': 'absent', 'courrier/duval-copie.pdf': 'absent' }
    const stored = await withIdentityStore(objects, snapshotRunLedgers(pausedRun()))
    expect(stored.written[0]?.fingerprint).toBe(ABSENT_FINGERPRINT)
    const { writtenFiles } = await withIdentityStore(objects, restoreRunLedgers(stored))
    expect(writtenFiles.has('message-attachments', 'courrier/lefort-signe.pdf')).toBe(true)
  })
})

describe('the reading of a step that paused in its middle', () => {
  test('is stored beside the ledgers and restored for the resumed step', async () => {
    const run = { ...pausedRun(), parkedStep: createParkedStepCell() }
    const reading = {
      inputs: [
        { label: 'file "contrats/fournisseur-signe.pdf"', key: 'contrats/fournisseur-signe.pdf' },
        { label: 'asset "logo.png"', carriesRunBytes: true },
      ],
      sawOwnApp: true,
    }
    run.parkedStep.put(reading)
    const stored = await withStore(STORE, snapshotRunLedgers(run))
    expect(stored.parked).toEqual(reading)
    const json = JSON.parse(JSON.stringify(stored)) as unknown
    const { parkedStep } = await withStore(STORE, restoreRunLedgers(json))
    expect(parkedStep?.take()).toEqual(reading)
  })

  test('a stored reading that does not parse keeps the taint and gives no standing', () => {
    const parsed = parseStoredRunLedgers({
      v: 1,
      written: [],
      read: [],
      parked: { inputs: [{ nope: true }], sawOwnApp: 'maybe' },
    })
    expect(parsed.parked).toEqual({
      inputs: [{ label: 'a file the paused step read', carriesRunBytes: false }],
      sawOwnApp: true,
    })
  })
})
