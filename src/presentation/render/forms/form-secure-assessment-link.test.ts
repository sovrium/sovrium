/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { secureAssessmentHref } from './form-secure-assessment-link'

describe('secureAssessmentHref', () => {
  test("builds the form's address on BASE_URL, without its trailing slash", () => {
    expect(
      secureAssessmentHref({ BASE_URL: 'https://quiz.example/' }, { name: 'fire check' })
    ).toBe('ms-edu-secureassessment:https://quiz.example/forms/fire%20check#enforceLockdown')
    expect(
      secureAssessmentHref({ BASE_URL: 'https://quiz.example' }, { name: 'c', path: '/check' })
    ).toBe('ms-edu-secureassessment:https://quiz.example/check#enforceLockdown')
  })

  test('draws nothing without BASE_URL, with an empty one, or one nobody reaches', () => {
    expect(secureAssessmentHref({}, { name: 'c' })).toBe(undefined)
    expect(secureAssessmentHref({ BASE_URL: '' }, { name: 'c' })).toBe(undefined)
    expect(secureAssessmentHref({ BASE_URL: 'http://0.0.0.0:3000' }, { name: 'c' })).toBe(undefined)
  })
})
