/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Error Envelope Test Helpers
 *
 * Provides reusable assertion functions that validate the canonical Sovrium
 * API error envelope `{ success: false, message, code }` (and the
 * field-level `errors[]` variant for VALIDATION_ERROR). All helpers assert
 * the project's standard envelope, so spec authors don't need to inline
 * `{ success, message, code }` checks per route.
 *
 * Helpers:
 * - 401 Unauthorized: `expect401Unauthorized` (`code: 'UNAUTHORIZED'`)
 * - 404 Not Found:    `expect404NotFound` / `expect404AccessDenied` (`code: 'NOT_FOUND'`)
 * - 400 Validation:   `expect400ValidationError` (with field-level `errors[]`)
 * - 400 Bad Request:  `expect400BadRequest` (non-field-level 400)
 * - 413 Too Large:    `expect413PayloadTooLarge`
 *
 * @example
 * ```ts
 * import {
 *   expect401Unauthorized,
 *   expect404AccessDenied,
 *   expect413PayloadTooLarge,
 * } from '@/specs/fixtures/auth'
 *
 * test('should return 401 Unauthorized', async ({ request, startServerWithSchema }) => {
 *   await startServerWithSchema({ ... })
 *
 *   const response = await request.delete('/api/tables/1/records/1')
 *
 *   await expect401Unauthorized(response)
 * })
 * ```
 */

import { expect } from '@playwright/test'
import type { APIResponse } from '@playwright/test'

// =============================================================================
// Response Assertion Helpers
// =============================================================================

/**
 * Assert that response is 401 Unauthorized using the canonical project
 * error envelope `{ success: false, message: string, code: 'UNAUTHORIZED' }`.
 *
 * Use when testing unauthenticated requests (no auth token provided).
 * The canonical envelope is enforced by `unauthorized()` in
 * `src/presentation/api/runtime/auth-helpers.ts` and is shared across all
 * 401-returning routes (notifications, share-links, connections,
 * analytics, etc.).
 *
 * @example
 * ```ts
 * // Request without authentication
 * const response = await request.delete('/api/tables/1/records/1')
 * await expect401Unauthorized(response)
 * ```
 */
export async function expect401Unauthorized(
  response: APIResponse,
  options?: {
    /** Custom code to verify (default: 'UNAUTHORIZED') */
    errorCode?: string
    /** Custom message to verify (default: 'Authentication required') */
    errorMessage?: string
  }
): Promise<void> {
  expect(response.status()).toBe(401)

  const data = await response.json()
  expect(data).toMatchObject({
    success: false,
    message: options?.errorMessage ?? 'Authentication required',
    code: options?.errorCode ?? 'UNAUTHORIZED',
  })
}

/**
 * Assert that response is 404 Not Found (for access control) using the
 * canonical project error envelope
 * `{ success: false, message: string, code: 'NOT_FOUND' }`.
 *
 * Use when testing access control. Returns 404 instead of 403
 * to prevent enumeration attacks. Wire shape is identical to a true
 * "not found" so that 404s leak no signal about read access.
 *
 * @example
 * ```ts
 * // User trying to access record they don't have permission for
 * const response = await request.get('/api/tables/1/records/1', {})
 * await expect404AccessDenied(response)
 * ```
 * @public
 */
export async function expect404AccessDenied(
  response: APIResponse,
  options?: {
    /** Custom code to verify (default: 'NOT_FOUND') */
    errorCode?: string
    /** Expected error message (e.g. 'Record not found') */
    errorMessage?: string
  }
): Promise<void> {
  await expect404NotFound(response, options)
}

/**
 * Assert that response is 404 Not Found using the canonical project
 * error envelope `{ success: false, message: string, code: 'NOT_FOUND' }`.
 *
 * Use when testing that a resource doesn't exist.
 *
 * @example
 * ```ts
 * // Request for non-existent record
 * const response = await request.get('/api/tables/1/records/9999', {})
 * await expect404NotFound(response)
 * ```
 */
export async function expect404NotFound(
  response: APIResponse,
  options?: {
    /** Custom code to verify (default: 'NOT_FOUND') */
    errorCode?: string
    /** Expected error message; if omitted, only presence is checked */
    errorMessage?: string
  }
): Promise<void> {
  expect(response.status()).toBe(404)

  const data = await response.json()
  expect(data).toMatchObject({
    success: false,
    code: options?.errorCode ?? 'NOT_FOUND',
  })
  expect(typeof data.message).toBe('string')

  if (options?.errorMessage !== undefined) {
    expect(data.message).toBe(options.errorMessage)
  }
}

/**
 * Assert that response is 400 Validation Error using the canonical
 * project envelope
 * `{ success: false, message, code: 'VALIDATION_ERROR', errors: [...] }`.
 *
 * Use when testing field-level validation failures (e.g. missing required
 * fields, type mismatches). Allows asserting on a specific field name in
 * the `errors[]` array.
 *
 * @example
 * ```ts
 * const response = await request.post('/api/tables/1/records', { ... })
 * await expect400ValidationError(response, {
 *   field: 'email',
 *   errorMessage: 'Email is required',
 * })
 * ```
 */
export async function expect400ValidationError(
  response: APIResponse,
  options?: {
    /** Custom code to verify (default: 'VALIDATION_ERROR') */
    errorCode?: string
    /** Expected top-level message; if omitted, only presence is checked */
    errorMessage?: string
    /** Assert that `errors[]` contains an entry naming this field */
    field?: string
    /** When `field` is provided, optionally assert the field-level message */
    fieldMessage?: string
  }
): Promise<void> {
  expect(response.status()).toBe(400)

  const data = await response.json()
  expect(data).toMatchObject({
    success: false,
    code: options?.errorCode ?? 'VALIDATION_ERROR',
  })
  expect(typeof data.message).toBe('string')

  if (options?.errorMessage !== undefined) {
    expect(data.message).toBe(options.errorMessage)
  }

  if (options?.field !== undefined) {
    expect(Array.isArray(data.errors)).toBe(true)
    const match = (data.errors as Array<{ field: string; message: string }>).find(
      (e) => e.field === options.field
    )
    expect(match, `errors[] should contain an entry for field '${options.field}'`).toBeDefined()
    if (options.fieldMessage !== undefined && match) {
      expect(match.message).toBe(options.fieldMessage)
    }
  }
}

/**
 * Assert that response is 400 Bad Request using the canonical project
 * envelope `{ success: false, message: string, code: 'BAD_REQUEST' }`.
 *
 * Use for non-field-level 400 failures (e.g. missing query parameter,
 * malformed request body) where the route does not return a `errors[]`
 * array. Pair with `expect400ValidationError` for field-level failures.
 *
 * @example
 * ```ts
 * const response = await request.get('/api/analytics/referrers')  // missing 'from'
 * await expect400BadRequest(response, { errorMessage: 'Missing required query parameter: from' })
 * ```
 * @public
 */
export async function expect400BadRequest(
  response: APIResponse,
  options?: {
    /** Custom code to verify (default: 'BAD_REQUEST') */
    errorCode?: string
    /** Expected error message; if omitted, only presence is checked */
    errorMessage?: string
  }
): Promise<void> {
  expect(response.status()).toBe(400)

  const data = await response.json()
  expect(data).toMatchObject({
    success: false,
    code: options?.errorCode ?? 'BAD_REQUEST',
  })
  expect(typeof data.message).toBe('string')

  if (options?.errorMessage !== undefined) {
    expect(data.message).toBe(options.errorMessage)
  }
}

/**
 * Assert that response is 413 Payload Too Large using the canonical
 * project envelope
 * `{ success: false, message: string, code: 'PAYLOAD_TOO_LARGE' }`.
 *
 * Use when testing batch-size limits and other body-too-large rejections
 * (e.g. batch operations rejected when record count exceeds 1000).
 *
 * @example
 * ```ts
 * const response = await request.delete('/api/tables/1/records/batch', {
 *   data: { ids: Array.from({ length: 1001 }, (_, i) => i + 1) },
 * })
 * await expect413PayloadTooLarge(response, {
 *   errorMessage: 'Batch size exceeds maximum of 1000 records',
 * })
 * ```
 */
export async function expect413PayloadTooLarge(
  response: APIResponse,
  options?: {
    /** Custom code to verify (default: 'PAYLOAD_TOO_LARGE') */
    errorCode?: string
    /** Expected error message; if omitted, only presence is checked */
    errorMessage?: string
  }
): Promise<void> {
  expect(response.status()).toBe(413)

  const data = await response.json()
  expect(data).toMatchObject({
    success: false,
    code: options?.errorCode ?? 'PAYLOAD_TOO_LARGE',
  })
  expect(typeof data.message).toBe('string')

  if (options?.errorMessage !== undefined) {
    expect(data.message).toBe(options.errorMessage)
  }
}

// =============================================================================
// Error Response Structure Types
// =============================================================================

/**
 * Canonical error response structure
 *
 * Mirrors `errorResponseSchema` from `src/domain/models/api/error.ts`. The `error`
 * field is optional; specs rely on `success`, `message`, and `code`. @public
 */
export interface ErrorResponse {
  success: false
  message: string
  code: string
  error?: string
  details?: readonly string[]
}

// =============================================================================
// Table Permission Test Patterns
// =============================================================================

/**
 * Standard permission error messages for table operations
 */
export const TABLE_PERMISSION_ERRORS = {
  read: 'You do not have permission to read records in this table',
  create: 'You do not have permission to create records in this table',
  update: 'You do not have permission to update records in this table',
  delete: 'You do not have permission to delete records in this table',
} as const

/**
 * Helper to build expected 403 error message for table operations
 * @public
 */
export function getTablePermissionError(
  operation: 'read' | 'create' | 'update' | 'delete'
): string {
  return TABLE_PERMISSION_ERRORS[operation]
}

// =============================================================================
// Test Data Setup Helpers
// =============================================================================

/**
 * Standard table schema for authorization tests
 * @public
 */
export const STANDARD_AUTH_TEST_SCHEMA = {
  employees: {
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const },
      { id: 2, name: 'email', type: 'email' as const, required: true },
    ],
  },
  projects: {
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const },
      { id: 2, name: 'status', type: 'single-line-text' as const },
    ],
  },
} as const

/**
 * Generate INSERT SQL for test data
 *
 * @example
 * ```ts
 * const sql = generateInsertSql('employees', [
 *   { id: 1, name: 'Alice', email: 'alice@example.com' },
 *   { id: 2, name: 'Bob', email: 'bob@example.com' },
 * ])
 * await executeQuery(sql)
 * ```
 * @public
 */
export function generateInsertSql(table: string, records: Record<string, unknown>[]): string {
  const firstRecord = records[0]
  if (!firstRecord) return ''

  const columns = Object.keys(firstRecord)
  const columnList = columns.join(', ')

  const values = records
    .map((record) => {
      const valueList = columns
        .map((col) => {
          const value = record[col]
          if (value === null || value === undefined) return 'NULL'
          if (typeof value === 'number') return String(value)
          return `'${String(value).replace(/'/g, "''")}'`
        })
        .join(', ')
      return `(${valueList})`
    })
    .join(',\n        ')

  return `INSERT INTO ${table} (${columnList}) VALUES ${values}`
}

// =============================================================================
// Common Test Scenario Builders
// =============================================================================

/**
 * Build app schema for authorization tests
 * Creates a table with the given name
 *
 * @example
 * ```ts
 * await startServerWithSchema(
 *   buildAuthTestAppSchema('employees', [
 *     { id: 1, name: 'name', type: 'single-line-text' },
 *     { id: 2, name: 'email', type: 'email', required: true },
 *   ])
 * )
 * ```
 * @public
 */
export function buildAuthTestAppSchema(
  tableName: string,
  fields: Array<{
    id: number
    name: string
    type: string
    required?: boolean
    [key: string]: unknown
  }>,
  options?: {
    /** Table ID (default: 1) */
    tableId?: number
    /** App name (default: 'test-app') */
    appName?: string
  }
) {
  const tableId = options?.tableId ?? 1
  const appName = options?.appName ?? 'test-app'

  return {
    name: appName,
    tables: [
      {
        id: tableId,
        name: tableName,
        fields,
      },
    ],
  }
}
