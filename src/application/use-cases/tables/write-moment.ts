/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import type { WriteMoment } from '@/domain/models/app/tables/fields/field-types/date-time/moment-default-service'

/**
 * The moment a create is made at: the engine clock (`SOVRIUM_DEV_CLOCK` pins
 * it) and the operator timezone (`SOVRIUM_TIMEZONE`), read once per write, so
 * every row of a batch is filed on the same day.
 */
export const writeMoment: Effect.Effect<WriteMoment> = Effect.gen(function* () {
  const env = yield* ProcessEnv
  return { now: serverNow(env), zone: instanceZoneId(env) }
}).pipe(Effect.withSpan('tables.write-moment'))
