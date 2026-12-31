/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildCsvAttachmentDisposition, buildCsvAttachmentFilename } from './csv-attachment'

const DAY = new Date('2026-08-27T11:04:00.000Z')

describe('buildCsvAttachmentFilename', () => {
  test('names the file after its subject and the day it was taken', () => {
    expect(buildCsvAttachmentFilename('contact', DAY)).toBe('contact-2026-08-27.csv')
  })

  test('keeps the subject legible — an operator with three exports tells them apart', () => {
    expect(buildCsvAttachmentFilename('users', DAY)).toBe('users-2026-08-27.csv')
    expect(buildCsvAttachmentFilename('job_applications', DAY)).toBe(
      'job_applications-2026-08-27.csv'
    )
  })

  test('replaces characters that would break out of the filename parameter', () => {
    // A quote truncates the header value; a slash reads as a directory.
    expect(buildCsvAttachmentFilename('a"b/c d', DAY)).toBe('a-b-c-d-2026-08-27.csv')
  })

  test('collapses a run of unsafe characters into one separator, and trims the edges', () => {
    expect(buildCsvAttachmentFilename('  //form??  ', DAY)).toBe('form-2026-08-27.csv')
  })

  test('falls back to `export` when nothing of the subject survives', () => {
    expect(buildCsvAttachmentFilename('///', DAY)).toBe('export-2026-08-27.csv')
    expect(buildCsvAttachmentFilename('', DAY)).toBe('export-2026-08-27.csv')
  })
})

describe('buildCsvAttachmentDisposition', () => {
  test('is an attachment, which is what makes the browser SAVE rather than render', () => {
    expect(buildCsvAttachmentDisposition('contact', DAY)).toBe(
      'attachment; filename="contact-2026-08-27.csv"'
    )
  })
})
