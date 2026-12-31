/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { textParametersRefusal, type TextBounds } from '@/domain/models/api/text-parameter-bounds'
import type { Context } from 'hono'

/**
 * The `400` a request whose query breaks one of `bounds` answers, naming the
 * parameter and the limit, or `undefined`: the HTTP answer of the one "text
 * parameter of at most N characters" check (`text-parameter-bounds.ts`).
 */
export const queryBoundsRefusal = (c: Context, bounds: TextBounds): Response | undefined => {
  const message = textParametersRefusal((parameter) => c.req.query(parameter), bounds)
  return message === undefined
    ? undefined
    : c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)
}
