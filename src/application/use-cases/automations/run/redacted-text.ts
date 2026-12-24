/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The two maskings of a free-form text a run says: its secrets, and its whole error as recorded. */

import { redactBoundQueryValues } from '@/domain/kernel/sanitize/bound-value-redaction'
import { redactSecretsForRunHistory } from '../redact-secrets'
import { truncateError } from './error-truncation'
import type { App } from '@/domain/models/app'

/**
 * `text` with every configured secret value and every value of a failed
 * database statement masked, whole otherwise: what an error kept inside a
 * step's output (an attempt, a loop's failed item) says, so it reads alike
 * wherever that output is read, the run's answer included.
 */
export const maskSecretText = (
  text: string,
  app: App,
  env: Readonly<Record<string, string | undefined>>
): string => {
  const scrubbed = redactBoundQueryValues(text)
  const masked = redactSecretsForRunHistory(scrubbed, app.env, env, app.connections)
  return typeof masked === 'string' ? masked : scrubbed
}

/**
 * Redact env values AND literal connection secrets (clientSecret,
 * apiKey.key, basic.password, bearer.token) from a free-form string
 * (e.g., upstream error messages), then cap the length to avoid bloating
 * run-history rows or HTTP responses. Falls back to the original input if
 * redaction returned a non-string (cannot happen with current
 * implementation but keeps the call site total).
 *
 * [internal ref]: connection literals are now scrubbed alongside env values,
 * so a `clientSecret: 'sk-test-key-abc'` (literal, not `$env.X`) cannot
 * leak into an error message even if no env var declares the same value.
 *
 * A failed query's bound values go too (`redactBoundQueryValues`): a record
 * action whose write the database refused carries the row it tried to write in
 * the driver's text, and run history is read back by every operator.
 */
export const redactString = (
  input: string,
  app: App,
  env: Readonly<Record<string, string | undefined>>
): string => truncateError(maskSecretText(input, app, env))
