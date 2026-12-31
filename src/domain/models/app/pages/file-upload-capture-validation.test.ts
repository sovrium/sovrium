/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fileUploadCaptureKeyHint,
  fileUploadCaptureViolations,
} from './file-upload-capture-validation'

describe('fileUploadCaptureViolations', () => {
  test('refuses capture in the props of a file-upload, pointing at the form field', () => {
    const violations = fileUploadCaptureViolations(
      [{ type: 'file-upload', props: { id: 'photo', capture: 'environment' } }],
      "page 'upload'"
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain("page 'upload'")
    expect(violations[0]).toContain('`capture`')
    expect(violations[0]).toContain('`forms[].fields[].capture`')
  })

  test('leaves a file-upload without capture, and capture on another component, alone', () => {
    expect(
      fileUploadCaptureViolations(
        [
          { type: 'file-upload', props: { id: 'photo' } },
          { type: 'file-upload' },
          { type: 'input', props: { capture: 'user' } },
        ],
        "page 'upload'"
      )
    ).toEqual([])
  })
})

describe('fileUploadCaptureKeyHint', () => {
  test('points a capture key on a file-upload at the attachment field of a form', () => {
    expect(fileUploadCaptureKeyHint('file-upload', 'capture')).toContain(
      '`forms[].fields[].capture`'
    )
  })

  test('says nothing about another key or another component type', () => {
    expect(fileUploadCaptureKeyHint('file-upload', 'captures')).toBeUndefined()
    expect(fileUploadCaptureKeyHint('input', 'capture')).toBeUndefined()
    expect(fileUploadCaptureKeyHint(undefined, 'capture')).toBeUndefined()
  })
})
