/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  FILE_UPLOAD_BROWSE_LABEL,
  FILE_UPLOAD_DROPZONE_PROMPT,
  computeFileUploadContentClasses,
  computeFileUploadDropzoneClasses,
  computeFileUploadDropzoneHintClasses,
  computeFileUploadDropzoneIconClasses,
  computeFileUploadDropzoneTextClasses,
  computeFileUploadErrorClasses,
  computeFileUploadFileContentClasses,
  computeFileUploadFileMarkClasses,
  computeFileUploadFileNameClasses,
  computeFileUploadFileRowClasses,
  computeFileUploadHeaderClasses,
  computeFileUploadListClasses,
  fileUploadDropzoneHint,
} from './file-upload-default-classes'

const ALL = [
  computeFileUploadDropzoneClasses(),
  computeFileUploadDropzoneClasses({ state: 'hover' }),
  computeFileUploadDropzoneClasses({ state: 'invalid' }),
  computeFileUploadDropzoneClasses({ state: 'disabled' }),
  computeFileUploadHeaderClasses(),
  computeFileUploadDropzoneIconClasses(),
  computeFileUploadDropzoneTextClasses(),
  computeFileUploadDropzoneHintClasses(),
  computeFileUploadContentClasses(),
  computeFileUploadListClasses(),
  computeFileUploadFileRowClasses(),
  computeFileUploadFileMarkClasses(),
  computeFileUploadFileContentClasses(),
  computeFileUploadFileNameClasses(),
  computeFileUploadErrorClasses(),
]

describe('file-upload-default-classes — drop zone', () => {
  test('every part paints through role utilities, never a legacy variable', () => {
    for (const classes of ALL) expect(classes).not.toContain('--sv-')
  })

  test('each part draws a distinct, non-empty class list', () => {
    expect(new Set(ALL).size).toBe(ALL.length)
    for (const classes of ALL) expect(classes.trim().length).toBeGreaterThan(0)
  })

  test('the zone is an Empty with a one-pixel dashed edge', () => {
    const out = computeFileUploadDropzoneClasses()
    expect(out).toContain('border border-dashed')
    expect(out).toContain('rounded-xl')
    expect(out).toContain('border-border')
  })

  test('a file held over it rings the edge on the half-strength muted surface', () => {
    const out = computeFileUploadDropzoneClasses({ state: 'hover' })
    expect(out).toContain('border-ring')
    expect(out).toContain('bg-muted/50')
    expect(out).not.toContain('border-border')
  })

  test('a disabled zone is halved and refuses the pointer', () => {
    const out = computeFileUploadDropzoneClasses({ state: 'disabled' })
    expect(out).toContain('opacity-50')
    expect(out).toContain('cursor-not-allowed')
  })

  test('an author background replaces the zone background outright', () => {
    const merged = resolveClasses(
      computeFileUploadDropzoneClasses({ state: 'hover' }),
      'bg-emerald-600'
    )
    expect(merged).toContain('bg-emerald-600')
    expect(merged).not.toContain('bg-muted/50')
  })

  test('a picked file is an outlined item whose long name stays on one line', () => {
    expect(computeFileUploadFileRowClasses()).toContain('border border-border')
    expect(computeFileUploadFileNameClasses()).toContain('line-clamp-1')
  })
})

describe('file-upload-default-classes — drawn copy', () => {
  test('the zone invites a drop and offers to browse', () => {
    expect(FILE_UPLOAD_DROPZONE_PROMPT).toBe('Drop files here')
    expect(FILE_UPLOAD_BROWSE_LABEL).toBe('Browse files')
  })

  test('nothing to constrain means no description at all', () => {
    expect(fileUploadDropzoneHint({})).toBeUndefined()
    expect(fileUploadDropzoneHint({ accept: '   ' })).toBeUndefined()
  })

  test('without words for them, the accepted types are shown as the author wrote them', () => {
    expect(fileUploadDropzoneHint({ accept: 'image/*,.pdf' })).toBe('image/*,.pdf')
  })

  test('the accepted types read in words when the host sends them', () => {
    expect(
      fileUploadDropzoneHint({
        accept: 'image/png,application/pdf',
        acceptLabel: 'PNG, PDF',
        maxFileSize: 10_485_760,
      })
    ).toBe('PNG, PDF · 10 MB each')
  })

  test('a file cap is spelled out, and singular when it is one', () => {
    expect(fileUploadDropzoneHint({ maxFiles: 4 })).toBe('up to 4 files')
    expect(fileUploadDropzoneHint({ maxFiles: 1 })).toBe('up to 1 file')
  })

  test('the limits read in the page language when the host sends its words', () => {
    const french = {
      'fileUpload.maxOneFile': 'jusqu’à 1 fichier',
      'fileUpload.maxFiles': 'jusqu’à {count} fichiers',
      'fileUpload.sizeEach': '{size} chacun',
    }
    expect(fileUploadDropzoneHint({ maxFiles: 3, maxFileSize: 10_485_760 }, french)).toBe(
      'jusqu’à 3 fichiers · 10 MB chacun'
    )
    expect(fileUploadDropzoneHint({ maxFiles: 1 }, french)).toBe('jusqu’à 1 fichier')
  })

  test('the size limit is written in the largest whole unit', () => {
    expect(fileUploadDropzoneHint({ maxFileSize: 10_485_760 })).toBe('10 MB each')
    expect(fileUploadDropzoneHint({ maxFileSize: 1_572_864 })).toBe('1.5 MB each')
    expect(fileUploadDropzoneHint({ maxFileSize: 524_288 })).toBe('512 KB each')
  })

  test('the constraints join on a middot', () => {
    expect(fileUploadDropzoneHint({ accept: '.csv', maxFiles: 2, maxFileSize: 1_048_576 })).toBe(
      '.csv · up to 2 files · 1 MB each'
    )
  })
})
