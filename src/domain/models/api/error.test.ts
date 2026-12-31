/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  fieldErrorSchema,
  validationErrorResponseSchema,
  errorResponseSchema,
  betterAuthErrorSchema,
  apiErrorSchema,
  ApiErrorCode,
} from './error'

describe('fieldErrorSchema', () => {
  test('validates field error with all properties', () => {
    const input = { field: 'email', message: 'Invalid email', code: 'INVALID_FORMAT' }
    const result = decodeOrThrow(fieldErrorSchema)(input)
    expect(result).toEqual(input)
  })

  test('validates field error without optional code', () => {
    const input = { field: 'name', message: 'Name is required' }
    const result = decodeOrThrow(fieldErrorSchema)(input)
    expect(result.field).toBe('name')
    expect(result.code).toBeUndefined()
  })

  test('accepts a refusal that names no field, as a rule blocking a delete does', () => {
    const input = {
      message: 'A validated invoice cannot be deleted.',
      rule: 'validated-invoices-are-kept',
      index: 0,
      recordId: '17',
    }
    const result = decodeOrThrow(fieldErrorSchema)(input)
    expect(result).toEqual(input)
    expect(result.field).toBeUndefined()
  })

  test('rejects an entry with no message', () => {
    expect(() => decodeOrThrow(fieldErrorSchema)({ field: 'email' })).toThrow()
  })

  test('keeps the rule a write broke and its place in a batch', () => {
    const input = {
      field: 'number',
      message: "The invoice number can't change after validation.",
      rule: 'invoice-frozen-once-validated',
      index: 2,
      recordId: '17',
    }
    expect(decodeOrThrow(fieldErrorSchema)(input)).toEqual(input)
  })
})

describe('validationErrorResponseSchema', () => {
  test('validates complete validation error', () => {
    const input = {
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'email', message: 'Invalid email' }],
    }
    const result = decodeOrThrow(validationErrorResponseSchema)(input)
    expect(result.success).toBe(false)
    expect(result.code).toBe('VALIDATION_ERROR')
    expect(result.errors).toHaveLength(1)
  })

  test('validates with empty errors array', () => {
    const input = {
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [],
    }
    const result = decodeOrThrow(validationErrorResponseSchema)(input)
    expect(result.errors).toEqual([])
  })

  test('rejects success: true', () => {
    expect(() =>
      decodeOrThrow(validationErrorResponseSchema)({
        success: true,
        message: 'Validation failed',
        code: 'VALIDATION_ERROR',
        errors: [],
      })
    ).toThrow()
  })

  test('rejects non-VALIDATION_ERROR code', () => {
    expect(() =>
      decodeOrThrow(validationErrorResponseSchema)({
        success: false,
        message: 'Error',
        code: 'NOT_FOUND',
        errors: [],
      })
    ).toThrow()
  })
})

describe('errorResponseSchema', () => {
  test('keeps the rule a refused write broke, beside every rule it broke', () => {
    const input = {
      success: false as const,
      code: 'VALIDATION_ERROR' as const,
      message: "The invoice number can't change after validation.",
      field: 'number',
      rule: 'invoice-frozen-once-validated',
      errors: [
        {
          field: 'number',
          rule: 'invoice-frozen-once-validated',
          message: "The invoice number can't change after validation.",
        },
      ],
    }
    expect(decodeOrThrow(errorResponseSchema)(input)).toEqual(input)
  })

  test('validates error with all codes', () => {
    const codes = [
      'UNAUTHORIZED',
      'FORBIDDEN',
      'NOT_FOUND',
      'VALIDATION_ERROR',
      'CONFLICT',
      'RATE_LIMITED',
      'INTERNAL_ERROR',
      'SERVICE_UNAVAILABLE',
    ] as const

    for (const code of codes) {
      const result = decodeOrThrow(errorResponseSchema)({
        success: false,
        message: `Error: ${code}`,
        code,
      })
      expect(result.code).toBe(code)
    }
  })

  test('admits UNSUPPORTED_MEDIA_TYPE, the code a 415 carries', () => {
    const result = decodeOrThrow(errorResponseSchema)({
      success: false,
      message: 'Unsupported media type: send the request body as application/json',
      code: ApiErrorCode.UNSUPPORTED_MEDIA_TYPE,
    })
    expect(result.code).toBe('UNSUPPORTED_MEDIA_TYPE')
  })

  test('admits IDEMPOTENCY_MISMATCH, the code a reused key with another body carries', () => {
    const result = decodeOrThrow(errorResponseSchema)({
      success: false,
      error: ApiErrorCode.IDEMPOTENCY_MISMATCH,
      message: 'This idempotency key was already used with a different submission',
      code: ApiErrorCode.IDEMPOTENCY_MISMATCH,
    })
    expect(result.code).toBe('IDEMPOTENCY_MISMATCH')
  })

  test('admits ACTION_DISABLED, the code a press of a disabled control carries', () => {
    const result = decodeOrThrow(errorResponseSchema)({
      success: false,
      message: 'You need at least 8 credits.',
      code: ApiErrorCode.ACTION_DISABLED,
    })
    expect(result.code).toBe('ACTION_DISABLED')
  })

  test('admits MEMBER_AI_LIMIT, with when the allowance starts again', () => {
    const result = decodeOrThrow(errorResponseSchema)({
      success: false,
      error: "Monthly AI allowance reached for agent 'kit-assistant'",
      message: "Monthly AI allowance reached for agent 'kit-assistant'",
      code: ApiErrorCode.MEMBER_AI_LIMIT,
      resetsAt: '2026-12-01T00:00:00.000Z',
    })
    expect(result.code).toBe('MEMBER_AI_LIMIT')
    expect(result.resetsAt).toBe('2026-12-01T00:00:00.000Z')
  })

  test('admits SOURCE_UNAVAILABLE and SOURCE_REFUSED_WRITE, the answers of a table read elsewhere', () => {
    const unavailable = decodeOrThrow(errorResponseSchema)({
      success: false,
      message: "This table's source is unavailable.",
      code: ApiErrorCode.SOURCE_UNAVAILABLE,
    })
    const refused = decodeOrThrow(errorResponseSchema)({
      success: false,
      message: 'The source refused this change.',
      code: ApiErrorCode.SOURCE_REFUSED_WRITE,
    })
    expect(unavailable.code).toBe('SOURCE_UNAVAILABLE')
    expect(refused.code).toBe('SOURCE_REFUSED_WRITE')
  })

  test('validates with optional details', () => {
    const input = {
      success: false,
      message: 'Not found',
      code: 'NOT_FOUND',
      details: ['Resource does not exist'],
    }
    const result = decodeOrThrow(errorResponseSchema)(input)
    expect(result.details).toEqual(['Resource does not exist'])
  })

  test('validates without optional fields', () => {
    const input = {
      success: false,
      message: 'Unauthorized',
      code: 'UNAUTHORIZED',
    }
    const result = decodeOrThrow(errorResponseSchema)(input)
    expect(result.error).toBeUndefined()
    expect(result.details).toBeUndefined()
  })

  test('rejects invalid error code', () => {
    expect(() =>
      decodeOrThrow(errorResponseSchema)({
        success: false,
        message: 'Error',
        code: 'INVALID_CODE',
      })
    ).toThrow()
  })
})

describe('betterAuthErrorSchema', () => {
  test('validates Better Auth error format', () => {
    const input = { error: { message: 'Invalid credentials' } }
    const result = decodeOrThrow(betterAuthErrorSchema)(input)
    expect(result.error.message).toBe('Invalid credentials')
  })

  test('validates with optional status', () => {
    const input = { error: { message: 'Not found', status: 404 } }
    const result = decodeOrThrow(betterAuthErrorSchema)(input)
    expect(result.error.status).toBe(404)
  })
})

describe('apiErrorSchema', () => {
  test('accepts validation error format', () => {
    const input = {
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [],
    }
    expect(() => decodeOrThrow(apiErrorSchema)(input)).not.toThrow()
  })

  test('accepts generic error format', () => {
    const input = {
      success: false,
      message: 'Internal error',
      code: 'INTERNAL_ERROR',
    }
    expect(() => decodeOrThrow(apiErrorSchema)(input)).not.toThrow()
  })

  test('accepts Better Auth error format', () => {
    const input = { error: { message: 'Auth error' } }
    expect(() => decodeOrThrow(apiErrorSchema)(input)).not.toThrow()
  })

  test('rejects completely invalid input', () => {
    expect(() => decodeOrThrow(apiErrorSchema)({ random: 'data' })).toThrow()
  })
})

describe('the sign-in and account codes', () => {
  /** Every code an /api/auth/* road answers beyond the generic ones; the envelope declares each. */
  const SIGN_IN_CODES = [
    'PASSWORD_BREACHED',
    'PASSWORD_CHECK_UNAVAILABLE',
    'ALREADY_SIGNED_IN',
    'ROLE_RESERVED_FOR_GUESTS',
    'CANNOT_IMPERSONATE_GUEST',
    'PHONE_NUMBER_INVALID',
    'PHONE_NUMBER_NOT_ALLOWED',
    'PHONE_CODE_INVALID',
    'TOO_MANY_CODES',
    'PHONE_NUMBER_UNAVAILABLE',
    'SMS_UNAVAILABLE',
  ] as const

  test.each(SIGN_IN_CODES)('%s decodes in the envelope and is a value of ApiErrorCode', (code) => {
    const answer = { success: false, message: 'Refused.', code }
    expect(decodeOrThrow(errorResponseSchema)(answer).code).toBe(code)
    expect(Object.values(ApiErrorCode)).toContain(code)
  })

  test('the list is the eleven codes, each once', () => {
    expect(new Set(SIGN_IN_CODES).size).toBe(11)
  })
})
