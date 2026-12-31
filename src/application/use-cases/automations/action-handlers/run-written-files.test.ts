/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import {
  builtFromRunBytes,
  createRunWrittenFiles,
  forgetRemovedKey,
  PRE_EXISTING_BYTES,
  recordInlineStored,
  recordOwnCopy,
  recordOwnUpload,
  recordReadAttachments,
  RUN_BYTES,
} from './run-written-files'
import type { App } from '@/domain/models/app'

describe('createRunWrittenFiles', () => {
  test('knows a key only in the bucket the run stored it in', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'quote.pdf', RUN_BYTES)
    expect(written.has('message-attachments', 'quote.pdf')).toBe(true)
    expect(written.has('archive', 'quote.pdf')).toBe(false)
    expect(written.has('message-attachments', 'contract.pdf')).toBe(false)
  })

  test('a file the run wrote from bytes stored before it is its own, but carries no run bytes', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'copie.pdf', PRE_EXISTING_BYTES)
    expect(written.has('message-attachments', 'copie.pdf')).toBe(true)
    expect(written.hasRunBytes('message-attachments', 'copie.pdf')).toBe(false)
  })

  test('the last write at a key decides its provenance', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'devis.pdf', RUN_BYTES)
    written.record('message-attachments', 'devis.pdf', PRE_EXISTING_BYTES)
    expect(written.hasRunBytes('message-attachments', 'devis.pdf')).toBe(false)
    written.record('message-attachments', 'devis.pdf', RUN_BYTES)
    expect(written.hasRunBytes('message-attachments', 'devis.pdf')).toBe(true)
  })

  test('keeps one ledger per run', () => {
    const first = createRunWrittenFiles()
    first.record('badges', 'badge.png', RUN_BYTES)
    expect(createRunWrittenFiles().has('badges', 'badge.png')).toBe(false)
  })
})

describe('recordOwnUpload', () => {
  test('a copy written in no bucket is the run own, at its path or its temporary key', () => {
    const written = createRunWrittenFiles()
    recordOwnUpload(written, {
      bucket: undefined,
      key: 'handover/rota-week-42.txt',
      carriesRunBytes: false,
    })
    recordOwnUpload(written, {
      bucket: undefined,
      key: 'tmp/automations/1f2e.txt',
      carriesRunBytes: false,
    })
    expect(written.has(UNATTRIBUTED_BUCKET, 'handover/rota-week-42.txt')).toBe(true)
    expect(written.has(UNATTRIBUTED_BUCKET, 'tmp/automations/1f2e.txt')).toBe(true)
  })

  test('a copy written into a bucket is the run own in that bucket only', () => {
    const written = createRunWrittenFiles()
    recordOwnUpload(written, {
      bucket: 'handovers',
      key: 'rota-week-42.txt',
      carriesRunBytes: false,
    })
    expect(written.has('handovers', 'rota-week-42.txt')).toBe(true)
    expect(written.has(UNATTRIBUTED_BUCKET, 'rota-week-42.txt')).toBe(false)
  })

  test('only an upload of bytes that came in with the run carries run bytes', () => {
    const written = createRunWrittenFiles()
    recordOwnUpload(written, { bucket: 'handovers', key: 'copie.txt', carriesRunBytes: false })
    recordOwnUpload(written, { bucket: 'handovers', key: 'neuf.txt', carriesRunBytes: true })
    expect(written.hasRunBytes('handovers', 'copie.txt')).toBe(false)
    expect(written.hasRunBytes('handovers', 'neuf.txt')).toBe(true)
  })
})

describe('recordOwnCopy', () => {
  test('a copy of a file stored before the run is the run own, with no run bytes', () => {
    const written = createRunWrittenFiles()
    recordOwnCopy(written, {
      bucket: 'message-attachments',
      sourceKey: 'contrat.pdf',
      destinationKey: 'courrier/copie.pdf',
    })
    expect(written.has('message-attachments', 'courrier/copie.pdf')).toBe(true)
    expect(written.hasRunBytes('message-attachments', 'courrier/copie.pdf')).toBe(false)
  })

  test('a copy of bytes the run brought in carries them, and a copy of that copy too', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'devis.pdf', RUN_BYTES)
    recordOwnCopy(written, {
      bucket: 'message-attachments',
      sourceKey: 'devis.pdf',
      destinationKey: 'courrier/devis-copie.pdf',
    })
    recordOwnCopy(written, {
      bucket: 'message-attachments',
      sourceKey: 'courrier/devis-copie.pdf',
      destinationKey: 'archive/devis.pdf',
    })
    expect(written.hasRunBytes('message-attachments', 'archive/devis.pdf')).toBe(true)
  })
})

describe('recordInlineStored', () => {
  const app = {
    tables: [
      {
        name: 'messages',
        fields: [
          { name: 'file', type: 'single-attachment', bucket: 'message-attachments' },
          { name: 'files', type: 'multiple-attachments', bucket: 'message-attachments' },
        ],
      },
    ],
  } as unknown as App
  const scope = { app, tableName: 'messages' }

  test('records each key an inline value became, in its column bucket', () => {
    const written = createRunWrittenFiles()
    const inline = { name: 'a.txt', content: 'QQ==' }
    recordInlineStored(written, {
      scope,
      supplied: { file: inline, files: ['old.pdf', inline] },
      stored: { file: 'k1-a.txt', files: ['old.pdf', 'k2-a.txt'] },
    })
    expect(written.has('message-attachments', 'k1-a.txt')).toBe(true)
    expect(written.has('message-attachments', 'k2-a.txt')).toBe(true)
    expect(written.hasRunBytes('message-attachments', 'k1-a.txt')).toBe(true)
  })

  test('never records a key the step was handed', () => {
    const written = createRunWrittenFiles()
    const files = ['old.pdf']
    recordInlineStored(written, { scope, supplied: { files }, stored: { files } })
    expect(written.has('message-attachments', 'old.pdf')).toBe(false)
  })
})

describe('recordReadAttachments', () => {
  const app = {
    tables: [
      {
        name: 'staff',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'contract', type: 'single-attachment', bucket: 'contracts' },
          { name: 'notes', type: 'multiple-attachments' },
        ],
      },
    ],
  } as unknown as App
  const scope = { app, tableName: 'staff' }

  test('records each key the attachment fields returned, in each field bucket', () => {
    const read = createRunWrittenFiles()
    recordReadAttachments(read, {
      scope,
      records: [
        {
          name: 'contracts/hugo.txt',
          contract: { key: 'contracts/nadia.txt', url: '/api/buckets/contracts/files/x' },
          fields: { notes: ['notes/nadia-1.txt'] },
        },
      ],
    })
    expect(read.has('contracts', 'contracts/nadia.txt')).toBe(true)
    expect(read.has('system', 'notes/nadia-1.txt')).toBe(true)
    expect(read.has('contracts', 'notes/nadia-1.txt')).toBe(false)
  })

  test('never records a value of a field that is not an attachment', () => {
    const read = createRunWrittenFiles()
    recordReadAttachments(read, { scope, records: [{ name: 'contracts/hugo.txt' }] })
    expect(read.has('contracts', 'contracts/hugo.txt')).toBe(false)
  })
})

describe('the standing of a key, whatever bucket holds it', () => {
  test('a key counts as run bytes only when every entry for it does', () => {
    const written = createRunWrittenFiles()
    written.record(UNATTRIBUTED_BUCKET, 'tmp/automations/devis.csv', RUN_BYTES)
    expect(written.keyHasRunBytes('tmp/automations/devis.csv')).toBe(true)
    written.record('message-attachments', 'tmp/automations/devis.csv', PRE_EXISTING_BYTES)
    expect(written.keyHasRunBytes('tmp/automations/devis.csv')).toBe(false)
    expect(written.keyHasRunBytes('contrat-cadre-2026.pdf')).toBe(false)
  })

  test('a file built from stored files carries run bytes only when all of them do', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'devis.pdf', RUN_BYTES)
    written.record('message-attachments', 'copie.pdf', PRE_EXISTING_BYTES)
    expect(builtFromRunBytes(written, ['devis.pdf'])).toBe(true)
    expect(builtFromRunBytes(written, ['devis.pdf', 'copie.pdf'])).toBe(false)
    expect(builtFromRunBytes(written, ['contrat.pdf'])).toBe(false)
    expect(builtFromRunBytes(written, [])).toBe(true)
    expect(builtFromRunBytes(undefined, ['devis.pdf'])).toBe(false)
  })
})

describe('forget', () => {
  test('a key given up is neither the run own nor its bytes, in any bucket', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'courrier/duval.pdf', RUN_BYTES)
    written.record(UNATTRIBUTED_BUCKET, 'courrier/duval.pdf', RUN_BYTES)
    written.record('message-attachments', 'courrier/caron.pdf', RUN_BYTES)
    written.forget('courrier/duval.pdf')
    expect(written.has('message-attachments', 'courrier/duval.pdf')).toBe(false)
    expect(written.hasRunBytes('message-attachments', 'courrier/duval.pdf')).toBe(false)
    expect(written.has(UNATTRIBUTED_BUCKET, 'courrier/duval.pdf')).toBe(false)
    expect(written.keyHasRunBytes('courrier/duval.pdf')).toBe(false)
    expect(written.hasRunBytes('message-attachments', 'courrier/caron.pdf')).toBe(true)
  })

  test('writing the key again gives it a fresh standing', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'courrier/duval.pdf', RUN_BYTES)
    written.forget('courrier/duval.pdf')
    written.record('message-attachments', 'courrier/duval.pdf', PRE_EXISTING_BYTES)
    expect(written.has('message-attachments', 'courrier/duval.pdf')).toBe(true)
    expect(written.hasRunBytes('message-attachments', 'courrier/duval.pdf')).toBe(false)
    written.record('message-attachments', 'courrier/duval.pdf', RUN_BYTES)
    expect(written.hasRunBytes('message-attachments', 'courrier/duval.pdf')).toBe(true)
  })

  test('forgetRemovedKey gives the key up in both ledgers', () => {
    const writtenFiles = createRunWrittenFiles()
    const readFiles = createRunWrittenFiles()
    writtenFiles.record('message-attachments', 'courrier/caron.pdf', RUN_BYTES)
    readFiles.record('message-attachments', 'courrier/caron.pdf', PRE_EXISTING_BYTES)
    forgetRemovedKey({ writtenFiles, readFiles }, 'courrier/caron.pdf')
    expect(writtenFiles.has('message-attachments', 'courrier/caron.pdf')).toBe(false)
    expect(readFiles.has('message-attachments', 'courrier/caron.pdf')).toBe(false)
  })
})

describe('entries and a restored ledger', () => {
  test('a ledger restored from its entries answers as the one they came from', () => {
    const written = createRunWrittenFiles()
    written.record('message-attachments', 'courrier/lefort-signe.pdf', RUN_BYTES)
    written.record(UNATTRIBUTED_BUCKET, 'tmp/automations/x.pdf', PRE_EXISTING_BYTES)
    const restored = createRunWrittenFiles(written.entries())
    expect(restored.entries()).toEqual(written.entries())
    expect(restored.hasRunBytes('message-attachments', 'courrier/lefort-signe.pdf')).toBe(true)
    expect(restored.has(UNATTRIBUTED_BUCKET, 'tmp/automations/x.pdf')).toBe(true)
    expect(restored.hasRunBytes(UNATTRIBUTED_BUCKET, 'tmp/automations/x.pdf')).toBe(false)
  })
})
