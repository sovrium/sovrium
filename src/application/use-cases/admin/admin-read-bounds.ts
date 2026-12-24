/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { recordBoundsRefusal, type TextBounds } from '@/domain/models/api/text-parameter-bounds'
import type { AdminReadDefinition, AdminReadInvalidInput } from './admin-read-operation'

/**
 * The bounds of an admin read's text parameters, checked before its decode on
 * both surfaces (HTTP and MCP): a parameter longer than its bound is refused
 * with `400 VALIDATION_ERROR` naming it and the limit, before anything is read.
 * The admin gate has already admitted the caller.
 */

/** The refusal of a parameter over its bound, in the shape every admin read refuses with. */
export const boundRefusalInput = (message: string): AdminReadInvalidInput => ({
  _tag: 'InvalidInput',
  reason: 'malformed',
  message,
  code: 'VALIDATION_ERROR',
})

/** `decode`, run only once every parameter `bounds` names is within its length. */
export const withTextBounds =
  <I>(
    bounds: TextBounds,
    decode: AdminReadDefinition<I>['decode']
  ): AdminReadDefinition<I>['decode'] =>
  (raw, app, env) => {
    const refusal = recordBoundsRefusal(raw, bounds)
    return refusal === undefined ? decode(raw, app, env) : boundRefusalInput(refusal)
  }
