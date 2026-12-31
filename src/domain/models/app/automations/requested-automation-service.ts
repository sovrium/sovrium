/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which automation an HTTP request starts, read from its address alone.
 */

import { decodedPathSegment } from '@/domain/kernel/sanitize/path-segment'
import { FUNCTION_ENDPOINT_PREFIX } from './trigger/webhook-function-validation'
import { triggerOfType } from './trigger-entries-service'
import type { App } from '@/domain/models/app'

const STARTED_BY_NAME = /^\/api\/automations\/([^/]+)\/(?:webhook|trigger|form-action)\/*$/

/**
 * The automation a request to `path` starts: by name under `/api/automations/`,
 * or through its function endpoint. `undefined` when it starts none.
 */
export const requestedAutomation = (app: App, path: string): string | undefined => {
  const named = STARTED_BY_NAME.exec(path)?.[1]
  if (named !== undefined) return decodedPathSegment(named)
  if (!path.startsWith(`${FUNCTION_ENDPOINT_PREFIX}/`)) return undefined
  const endpoint = path.slice(FUNCTION_ENDPOINT_PREFIX.length + 1)
  return (app.automations ?? []).find(
    (automation) => triggerOfType(automation, 'webhook')?.path === endpoint
  )?.name
}
