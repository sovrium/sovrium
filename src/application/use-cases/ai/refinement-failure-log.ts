/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a failed AI refinement is told in the server log: by where it failed,
 * never by what the record holds. A database error as the driver reports it can
 * quote the failing statement's values or the failing row (PostgreSQL's
 * "Failing row contains (…)"), which carry the record's content and the
 * refined text, so the log names the error's kind, the store step and the
 * database's own code, and never its message or its cause chain.
 */

import { AiComputeStoreError } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'

/** The error's kind: its tag or class name, never its message. */
const kindOf = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) return typeof error
  const { _tag: tag } = error as { readonly _tag?: unknown }
  if (typeof tag === 'string') return tag
  return error instanceof Error ? error.name : 'object'
}

/**
 * One line's worth of what failed, with nothing read from the record or the
 * provider: `AiComputeStoreError at write-value, database code 23514`.
 */
export const describeRefinementFailure = (error: unknown): string => {
  const step = error instanceof AiComputeStoreError ? ` at ${error.step}` : ''
  return `${kindOf(error)}${step}, database code ${driverErrorCodeOf(error) ?? 'none'}`
}

/** The status error a refused write-back leaves, the same on both engines. */
export const REFUSED_WRITE_BACK_ERROR = 'The database refused the refined value'
