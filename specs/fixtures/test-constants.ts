/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Leaf module: zero transitive dependencies on `@/...` path aliases.
 *
 * Imported by `playwright.config.ts` so the config loader (knip, Playwright)
 * never has to resolve project path aliases. Re-exported from `cli.ts` so
 * existing spec imports keep working.
 */
export const TEST_ENCRYPTION_KEY = 'sovrium-test-encryption-key-for-e2e-only-32chars'

/**
 * Internal shared secret for the `POST /api/account/purge-due` test trigger.
 *
 * The `purge-due` route runs the destructive GDPR Art. 17 erasure sweep. In
 * production that sweep runs on a recurring cron and the HTTP route is
 * disabled (the `INTERNAL_SCHEDULER_TOKEN` env var is unset, so it 404s). The
 * E2E harness sets the env var to this value via the server fixture, and the
 * account-deletion specs send it as the `X-Internal-Scheduler-Token` header so
 * they can trigger the purge deterministically. Test-only — never a production
 * secret.
 */
export const TEST_INTERNAL_SCHEDULER_TOKEN =
  'sovrium-test-internal-scheduler-token-for-e2e-only-64chars-padding'

/**
 * The engine's release check, OFF for every server and CLI child the harness
 * starts (ADR-036 A5).
 *
 * The check is on by default in the product: an engine serving an app asks
 * GitHub, in the background, for the latest release and the published
 * advisories. Left on, every test boot would make that outbound call, spend the
 * anonymous rate limit the whole machine shares (60 an hour), and print a notice
 * whose wording depends on whatever GitHub answers that day.
 *
 * Applied in three places, each overridable because the spec's `env` is spread
 * last: `playwright.config.ts` sets it on the runner and every worker (so an
 * in-process server and every child built from `childBaseEnv()` inherit it),
 * `buildServerEnv` names it for every test server, and `buildChildEnv` names it
 * for `captureCliCommand`. The specs of the release check turn it back on with
 * `env: { SOVRIUM_UPDATE_CHECK: 'on', SOVRIUM_UPDATE_API_HOST: <fake host> }`.
 * `clearEnv: true` does NOT get it: that mode proves absences, and a spec using
 * it passes every variable it wants by hand.
 */
export const UPDATE_CHECK_OFF_ENV: Readonly<Record<'SOVRIUM_UPDATE_CHECK', string>> = {
  SOVRIUM_UPDATE_CHECK: 'off',
}
