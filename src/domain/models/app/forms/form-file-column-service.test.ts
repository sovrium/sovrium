/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fileColumnOf,
  isMappedQuestion,
  questionStoredAs,
  storedAnswerName,
  unfiledFileQuestions,
} from './form-file-column-service'

const receipt = { name: 'receipt', type: 'single-attachment', bucket: 'receipts', maxFileSize: 9 }

const tables = [
  {
    name: 'claims',
    fields: [
      { name: 'subject', type: 'single-line-text' },
      receipt,
      { name: 'photos', type: 'multiple-attachments' },
    ],
  },
]

const form = {
  fields: [
    { kind: 'table-field', column: 'subject' },
    { kind: 'table-field', column: 'photos' },
    { kind: 'standalone', name: 'scan', inputType: 'attachment' },
    { kind: 'standalone', name: 'note', inputType: 'attachment' },
    { kind: 'standalone', name: 'remark', inputType: 'short-text' },
  ],
  submitTo: { table: 'claims', mapping: { scan: 'receipt', remark: 'subject' } },
}

describe('fileColumnOf', () => {
  test('reads the column the mapping names, whatever the question is called', () => {
    expect(fileColumnOf(form, tables, 'scan')).toEqual(receipt)
  })

  test('reads the column a table-bound question names', () => {
    expect(fileColumnOf(form, tables, 'photos')?.type).toBe('multiple-attachments')
  })

  test('answers nothing for a question filling no attachment column', () => {
    expect(fileColumnOf(form, tables, 'note')).toBeUndefined()
    expect(fileColumnOf(form, tables, 'remark')).toBeUndefined()
    // A standalone question named like a column does not fill it.
    const namedAlike = { ...form, fields: [{ kind: 'standalone', name: 'photos' }] }
    expect(fileColumnOf(namedAlike, tables, 'photos')).toBeUndefined()
  })

  test('answers nothing for a form writing no table', () => {
    expect(fileColumnOf({ ...form, submitTo: {} }, tables, 'photos')).toBeUndefined()
  })
})

describe('the name an answer is stored under', () => {
  test('is its mapping’s column, and leads back to the question', () => {
    expect(storedAnswerName(form, 'scan')).toBe('receipt')
    expect(storedAnswerName(form, 'photos')).toBe('photos')
    expect(questionStoredAs(form, 'receipt')).toBe('scan')
    expect(questionStoredAs(form, 'photos')).toBe('photos')
  })

  test('reads no name the mapping only inherits', () => {
    expect(isMappedQuestion(form, 'constructor')).toBe(false)
    expect(isMappedQuestion(form, 'scan')).toBe(true)
  })
})

describe('unfiledFileQuestions', () => {
  test('lists the file questions that fill no attachment column', () => {
    expect(unfiledFileQuestions(form, tables)).toEqual(['note'])
    expect(unfiledFileQuestions({ ...form, submitTo: {} }, undefined)).toEqual(['scan', 'note'])
  })
})
