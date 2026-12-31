/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context as EffectContext } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { publishedDomainContext } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/**
 * The environment one API request reads its operator tuning from: the
 * `ProcessEnv` of the services the request published, else `ProcessEnv`'s own
 * default, the live process environment.
 *
 * Request code with no Effect fiber of its own (a route handler, a middleware,
 * the client address, the request origin, the session mark's secret) cannot
 * `yield* ProcessEnv` the way a use-case does; it holds the request instead,
 * and reads the environment off it here. The server's composition root
 * publishes its services ahead of every route (`domainContextMiddleware`), so
 * this is the very object the server's domain runtime was built with, never a
 * copy: a variable set after boot is still seen. A request no server published
 * services for (a route a unit test builds on a bare Hono app) answers from the
 * live environment, exactly as `ProcessEnv` does with nothing provided.
 *
 * A helper that holds no request takes the environment as a parameter; a test
 * hands one in by publishing services that carry it.
 *
 * @param c - the request's context
 * @returns the environment
 */
export const requestEnv = (c: Context): ProcessEnvShape =>
  EffectContext.get(publishedDomainContext(c) ?? EffectContext.empty(), ProcessEnv)
