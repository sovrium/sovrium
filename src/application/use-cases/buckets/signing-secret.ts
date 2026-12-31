/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveAuthSecret } from '@/infrastructure/auth/auth-secret'

/**
 * The HMAC secret behind signed storage URLs.
 *
 * There are two signers — the route that mints a token
 * (`presentation/api/buckets/signed-urls.ts`) and the record enricher
 * that mints one alongside a read (`tables/attachment-url-enricher.ts`) —
 * and a token minted by either must verify through the other. So both read the
 * secret here, and a deployment without `AUTH_SECRET` never falls back to a
 * constant of the source, which anyone can read.
 *
 * Resolving it once here also keeps the two signers from drifting apart — a
 * drift whose only symptom would be download links that 403 for no visible
 * reason.
 *
 * `env` is threaded in rather than read from `process.env` so the enricher stays
 * testable against a supplied environment.
 */
export const resolveStorageSigningSecret = (env: Readonly<NodeJS.ProcessEnv>): string =>
  env['AUTH_SECRET'] || resolveAuthSecret()
