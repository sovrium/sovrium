/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'

/**
 * Helpers for the specs that pin the security-posture flags
 * (`SOVRIUM_ALLOW_INSECURE`, `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`) and the startup
 * warnings that name them. Shared by `specs/security/secure-cookies.spec.ts`,
 * `csrf-enforcement.spec.ts` and `outbound-ssrf-surfaces.spec.ts`.
 */

/**
 * The startup banner's `⚠` lines that mention `needle`.
 *
 * Counting lines rather than testing `includes` is deliberate: a criterion that
 * says "warns once" must fail when the same warning prints twice, which is what
 * a phase collected both from the bind host and from the canonical origin would
 * do.
 */
export const warningLinesNaming = (output: string, needle: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes('⚠') && line.includes(needle))

/**
 * Await a boot that is expected to be REFUSED and return the refusal text, or
 * `undefined` when the server started anyway. Returning instead of asserting
 * lets a spec state the failure in its own words ("should refuse to start")
 * rather than Playwright's "promise resolved instead of rejected".
 */
export const bootRefusal = async (boot: Promise<unknown>): Promise<string | undefined> =>
  boot.then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/**
 * Assert a posture flag was refused at boot with an error an operator can act
 * on: ONE line naming the variable, the value it was given (double-quoted, as
 * the other env refusals do) and the two values that are accepted, `1` and
 * `true`.
 */
export const expectFlagRefusal = (
  refusal: string | undefined,
  variable: string,
  value: string
): void => {
  expect(
    refusal,
    `${variable}=${value} should refuse to start, but the server started`
  ).toBeDefined()
  const line = (refusal ?? '')
    .split('\n')
    .find((candidate) => candidate.includes(variable) && candidate.includes(`"${value}"`))
  expect(line, `no error line names ${variable} together with "${value}"`).toBeDefined()
  expect(line).toMatch(/\b1\b/)
  expect(line).toMatch(/\btrue\b/i)
}
