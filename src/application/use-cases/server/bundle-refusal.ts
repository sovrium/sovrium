/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'

/**
 * A condition that stops the bundle before the archive exists. `reason` is the
 * clause the CLI completes with "— nothing was written."
 */
export class BundleRefusal extends Data.TaggedError('BundleRefusal')<{
  readonly reason: string
  readonly guidance: string
}> {}
