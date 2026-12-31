/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileUploadActionSchema, FileUploadTypeLiteral, fileUploadFields } from './file-upload'

describe('FileUploadTypeLiteral', () => {
  test('decodes the literal value "file-upload"', () => {
    const result = Schema.decodeSync(FileUploadTypeLiteral)('file-upload')
    expect(result).toBe('file-upload')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(FileUploadTypeLiteral)('other')).toThrow()
  })
})

describe('fileUploadFields', () => {
  test('exports a defined object with expected keys', () => {
    expect(fileUploadFields).toHaveProperty('accept')
    expect(fileUploadFields).toHaveProperty('dropZone')
    expect(fileUploadFields).toHaveProperty('maxFiles')
    expect(fileUploadFields).toHaveProperty('maxFileSize')
    expect(fileUploadFields).toHaveProperty('uploadAction')
    // The upload-submission effects slot (reuses the shipped fetch-action shapes).
    expect(fileUploadFields).toHaveProperty('onSuccess')
    expect(fileUploadFields).toHaveProperty('onError')
  })

  test('decodes compact as a boolean and refuses any other value', () => {
    const schema = Schema.Struct({ type: FileUploadTypeLiteral, ...fileUploadFields })
    expect(Schema.decodeSync(schema)({ type: 'file-upload', compact: true }).compact).toBe(true)
    expect(() =>
      Schema.decodeUnknownSync(schema)({ type: 'file-upload', compact: 'yes' })
    ).toThrow()
  })

  // A `file-upload` component carrying the upload-submission effects must decode:
  // a string `uploadAction` destination plus an `onSuccess` reusing the action
  // effects (toast + persistent status) and an `onError` toast.
  // This is the shape a config page uses to compose upload + a self-refreshing
  // sibling list.
  test('decodes a file-upload with onSuccess (status) and onError effects', () => {
    const schema = Schema.Struct({ type: FileUploadTypeLiteral, ...fileUploadFields })
    const decoded = Schema.decodeSync(schema)({
      type: 'file-upload',
      uploadAction: '/api/buckets/uploads/files',
      onSuccess: {
        type: 'toast',
        variant: 'success',
        message: 'Fichier ajouté',
        status: { target: 'upload-status', message: 'Fichier ajouté' },
      },
      onError: { type: 'toast', variant: 'error', message: 'Le téléversement a échoué' },
    })
    expect(decoded.type).toBe('file-upload')
    expect(decoded.onSuccess?.status?.message).toBe('Fichier ajouté')
    expect(decoded.onError?.message).toBe('Le téléversement a échoué')
  })

  // `refetch` is refused: the upload is a write, and refreshes what it changed.
  test('refuses onSuccess.refetch as an unknown key', () => {
    const schema = Schema.Struct({ type: FileUploadTypeLiteral, ...fileUploadFields })
    expect(() =>
      Schema.decodeUnknownSync(schema, { onExcessProperty: 'error' })({
        type: 'file-upload',
        uploadAction: '/api/buckets/uploads/files',
        onSuccess: { type: 'toast', message: 'Fichier ajouté', refetch: ['files-grid'] },
      })
    ).toThrow()
  })

  // A file-upload WITHOUT the effects slot decodes: the slot is optional.
  test('decodes a file-upload without onSuccess/onError (backward-compatible)', () => {
    const schema = Schema.Struct({ type: FileUploadTypeLiteral, ...fileUploadFields })
    const decoded = Schema.decodeSync(schema)({
      type: 'file-upload',
      uploadAction: '/api/buckets/default/files',
      accept: 'image/*',
      maxFiles: 1,
    })
    expect(decoded.onSuccess).toBeUndefined()
    expect(decoded.onError).toBeUndefined()
  })
})

describe('FileUploadActionSchema', () => {
  // Branch A: string-URL form (the common case for direct uploads to a bucket
  // endpoint). The user-story doc shows this form in YAML examples.
  test('accepts a plain URL string', () => {
    const decoded = Schema.decodeSync(FileUploadActionSchema)('/api/buckets/default/files')
    expect(decoded).toBe('/api/buckets/default/files')
  })

  test('accepts an arbitrary string (no URL validation at the schema level)', () => {
    const decoded = Schema.decodeSync(FileUploadActionSchema)('relative/path')
    expect(decoded).toBe('relative/path')
  })

  // Branch B: ActionSchema object form. We use a navigate action here because
  // it has the smallest required surface; the point is to exercise the Union
  // branch, not to assert ActionSchema's own behavior.
  test('accepts an ActionSchema object (e.g. navigate)', () => {
    const decoded = Schema.decodeSync(FileUploadActionSchema)({
      type: 'navigate',
      path: '/uploads/done',
    })
    expect(decoded).toEqual({ type: 'navigate', path: '/uploads/done' })
  })

  test('rejects values that are neither string nor a known Action shape', () => {
    expect(() => Schema.decodeUnknownSync(FileUploadActionSchema)(123)).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(FileUploadActionSchema)({ type: 'unknown-action-type' })
    ).toThrow()
  })
})

describe('FileUploadActionSchema refuses fill', () => {
  test('refuses a fill upload action, naming the slot', () => {
    expect(() =>
      Schema.decodeUnknownSync(FileUploadActionSchema)({
        type: 'fill',
        target: 'composer',
        field: 'body',
        value: '$record.content',
      })
    ).toThrow(/file-upload uploadAction[\s\S]*fill action runs only/)
  })

  test('still accepts a URL string and a crud action', () => {
    const decode = Schema.decodeUnknownSync(FileUploadActionSchema)
    expect(decode('/api/buckets/default/files')).toBe('/api/buckets/default/files')
    expect(decode({ type: 'crud', operation: 'create', table: 'files' })).toBeDefined()
  })
})
