/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import {
  createRunWrittenFiles,
  PRE_EXISTING_BYTES,
  RUN_BYTES,
} from '../action-handlers/run-written-files'
import { calledRunLedgers, handBackWrittenFiles } from './called-run-files'

describe('calledRunLedgers', () => {
  test('starts the called run with a copy of what its caller wrote, and nothing read', () => {
    const caller = createRunWrittenFiles()
    caller.record(UNATTRIBUTED_BUCKET, 'tmp/automations/a.txt', PRE_EXISTING_BYTES)
    caller.record('invoices', 'q.pdf', RUN_BYTES)
    const { ledgers } = calledRunLedgers(caller)
    expect(ledgers.writtenFiles.has(UNATTRIBUTED_BUCKET, 'tmp/automations/a.txt')).toBe(true)
    expect(ledgers.writtenFiles.hasRunBytes('invoices', 'q.pdf')).toBe(true)
    expect(ledgers.readFiles.entries()).toEqual([])
  })

  test('works on its own copy: what the called run writes stays out of the caller until handed back', () => {
    const caller = createRunWrittenFiles()
    const called = calledRunLedgers(caller)
    called.ledgers.writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/b.txt', RUN_BYTES)
    expect(caller.has(UNATTRIBUTED_BUCKET, 'tmp/automations/b.txt')).toBe(false)
  })

  test('starts empty when the caller has no ledger', () => {
    expect(calledRunLedgers(undefined).ledgers.writtenFiles.entries()).toEqual([])
  })
})

describe('handBackWrittenFiles', () => {
  test('hands the files the called run wrote back to its caller, with their standing', () => {
    const caller = createRunWrittenFiles()
    const called = calledRunLedgers(caller)
    called.ledgers.writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/b.txt', RUN_BYTES)
    called.ledgers.writtenFiles.record('archive', 'old.pdf', PRE_EXISTING_BYTES)
    handBackWrittenFiles(caller, called)
    expect(caller.hasRunBytes(UNATTRIBUTED_BUCKET, 'tmp/automations/b.txt')).toBe(true)
    expect(caller.has('archive', 'old.pdf')).toBe(true)
    expect(caller.hasRunBytes('archive', 'old.pdf')).toBe(false)
  })

  test('gives up a caller file the called run deleted, and keeps the rest', () => {
    const caller = createRunWrittenFiles()
    caller.record(UNATTRIBUTED_BUCKET, 'tmp/automations/gone.txt', RUN_BYTES)
    caller.record(UNATTRIBUTED_BUCKET, 'tmp/automations/kept.txt', RUN_BYTES)
    const called = calledRunLedgers(caller)
    called.ledgers.writtenFiles.forget('tmp/automations/gone.txt')
    handBackWrittenFiles(caller, called)
    expect(caller.has(UNATTRIBUTED_BUCKET, 'tmp/automations/gone.txt')).toBe(false)
    expect(caller.has(UNATTRIBUTED_BUCKET, 'tmp/automations/kept.txt')).toBe(true)
  })

  test('does nothing when the caller has no ledger', () => {
    const called = calledRunLedgers(undefined)
    called.ledgers.writtenFiles.record(UNATTRIBUTED_BUCKET, 'tmp/automations/b.txt', RUN_BYTES)
    expect(() => handBackWrittenFiles(undefined, called)).not.toThrow()
  })
})
