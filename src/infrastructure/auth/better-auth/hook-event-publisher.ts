/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  OUTSIDE_RUNTIME_PUBLISHER,
  securityEventPublisherOf,
} from '@/infrastructure/telemetry/security-events/security-event-stream'
import type { AuthHookContext } from './auth-database-hooks'

/**
 * The security-event publisher a hook writes to: the serving runtime's, else
 * the one the building runtime handed an instance serving no HTTP, else one
 * that counts the event as dropped (never lost uncounted).
 *
 * Its own module, free of the auth library, so a module the server loads for
 * an app without auth (the invitation services) can name it without loading
 * the library.
 */
export const eventPublisherOf = (hookContext: AuthHookContext | undefined) =>
  hookContext?.domainContext !== undefined
    ? securityEventPublisherOf(hookContext.domainContext)
    : (hookContext?.securityEvents ?? OUTSIDE_RUNTIME_PUBLISHER)
