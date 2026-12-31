/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { renderDocumentTemplate } from './document-template-engine'
import { FORM_QUESTION_TOKEN } from './helper-documents'
import { renderTemplate, renderTemplateFor } from './template-engine'

const CALL = '<p>Thanks.</p>{{{formQuestion "nps-survey"}}}'
const MARKER = `[[${FORM_QUESTION_TOKEN}:nps-survey]]`

describe('formQuestion draws in an email step only', () => {
  test("an email step's body prints the marker the step replaces", () => {
    expect(Result.getOrThrow(renderTemplateFor(CALL, {}, 'html'))).toContain(MARKER)
  })

  test('an email template prints the marker', () => {
    const rendered = renderDocumentTemplate(
      CALL,
      {},
      { mode: 'html', target: 'email', trust: 'authored' }
    )
    expect(Result.getOrThrow(rendered).text).toContain(MARKER)
  })

  test('a document render fails, naming the helper', () => {
    for (const target of ['html', 'text'] as const) {
      const rendered = renderDocumentTemplate(CALL, {}, { mode: target, target, trust: 'authored' })
      expect(Result.isFailure(rendered)).toBe(true)
      if (Result.isFailure(rendered)) expect(rendered.failure).toContain('formQuestion')
    }
  })

  test('a render that names no target never prints the marker', () => {
    expect(renderTemplate(CALL, {})).not.toContain(FORM_QUESTION_TOKEN)
    const encoded = renderTemplateFor(CALL, {}, 'json')
    expect(Result.isFailure(encoded) && encoded.failure).toContain('formQuestion')
  })
})
