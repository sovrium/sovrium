/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

/** The API key a request was made with, as the programs it runs read it. Never the key itself. */
export interface PresentedKeyFacts {
  readonly id: string
  readonly name: string | null
  /** The account the key acts as; not kept on a run, which records its own starter. */
  readonly userId: string | undefined
  readonly scope: ApiKeyScopeAnswer
}

/**
 * The API key the work under way answers to: published on the services of a
 * request made with one, and on a run such a request starts, so a read deep in
 * either keeps to the key's records without every door between passing it on.
 *
 * A `Context.Reference` whose default is none: a request without a key, a
 * scheduled run and a run started by a record event read `undefined`, at no
 * statement and no wiring.
 */
export const PresentedKey = Context.Reference<PresentedKeyFacts | undefined>(
  'sovrium/PresentedKey',
  { defaultValue: () => undefined }
)
