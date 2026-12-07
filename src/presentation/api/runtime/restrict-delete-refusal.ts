/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answer to a delete that a `restrict` link blocks: other records still
 * point at the one being deleted, so it stays. The records API answers it 400
 * and the MCP delete tool as a `-32603` error. Both read the sentence and the
 * code from here, so the two doors cannot drift apart.
 */

/** The sentence a blocked delete answers, on every door. */
export const RESTRICT_DELETE_MESSAGE =
  'Cannot delete record: child records exist and onDelete is set to restrict'

/** The machine-readable code a blocked delete carries beside the sentence. */
export const RESTRICT_DELETE_CODE = 'CONFLICT'
