/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import {
  geocoderPrivateHostWarning,
  readGeocoderSetting,
} from '@/domain/models/process-env/geocoder'
import { logWarning } from '@/infrastructure/logging/logger'

/**
 * Raised when `GEOCODER_URL` names an address the server may not ask: not
 * `https://` (nor `http://` on this machine), carrying a query or a fragment,
 * or carrying credentials. The message is the domain's sentence, which never
 * echoes a password.
 *
 * Exported for one reason only: `validateOperatorEnv` names this tag in its
 * declared error channel. No caller catches it by tag; an operator reads it.
 */
export class GeocoderEnvError extends Data.TaggedError('GeocoderEnvError')<{
  readonly message: string
  readonly cause: unknown
}> {}

/**
 * Fail-fast on a malformed `GEOCODER_URL`, so a typo is refused on the
 * operator's terminal rather than met as a 503 by a respondent. Unset (or
 * empty) is valid: no geocoder is then asked. A literal private address the
 * outbound check would refuse is warned about, not refused.
 */
export const validateGeocoderEnv: Effect.Effect<void, GeocoderEnvError> = Effect.suspend(() => {
  const setting = readGeocoderSetting(process.env)
  if (setting.kind === 'refused') {
    return Effect.fail(new GeocoderEnvError({ message: setting.refusal, cause: undefined }))
  }
  // A literal private address the outbound check would refuse: a warning, not a refusal.
  const warning = geocoderPrivateHostWarning(process.env)
  if (warning !== undefined) logWarning(warning)
  return Effect.void
})
