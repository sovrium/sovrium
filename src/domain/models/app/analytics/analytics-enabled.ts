/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveAnalyticsProfile } from './analytics-profile-service'
import type { App } from '@/domain/models/app'

/**
 * Whether the operator declared a LIVE `analytics` block.
 *
 * `BuiltInAnalyticsSchema` is `Boolean | Struct`, so `analytics: false` is a
 * config an operator can write — and `compose-api-routes.ts` reads it exactly as it
 * reads an absent block: every `/api/analytics/*` endpoint is left
 * unregistered. So "declared" and "enabled" are different questions, and only
 * the second one is worth asking.
 *
 * ─── ONE PREDICATE, TWO CONSUMERS ────────────────────────────────
 *
 * The links surface and the page-capability gate need the same question
 * answered, and the gate is DOMAIN code that cannot import an application
 * use-case — so the predicate lives here rather than once per caller.
 *
 * A test of `!== undefined` would be wrong: a page declaring `requires:
 * ['analytics']` would be registered, served and listed in the sitemap on an
 * instance where every panel on it reads a 404 — and a `declares: analytics`
 * body would render in place of the `unlessDeclares` empty state written to say
 * the instance has none. `auth.apiKeys` and `auth.twoFactor`, which admit
 * `false` too, exclude the literal for the same reason.
 */
export function analyticsIsEnabled(app: App): boolean {
  return app.analytics !== undefined && app.analytics !== false
}

/**
 * Whether the app declares analytics with `profile: full`. An app declaring it
 * under the default profile, in the shorthand or leaving the key unset, does not.
 */
export function analyticsKeepsEveryEvent(app: App): boolean {
  return analyticsIsEnabled(app) && resolveAnalyticsProfile(app.analytics) === 'full'
}
