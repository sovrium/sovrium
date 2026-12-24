/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/**
 * The name the runtime stamps on the automation runs it works on, and judges
 * its own runs by: which runs it renews, closes at its stop, spares at a boot,
 * and may still write for.
 *
 * Drawn once per runtime, when its layer is built, and carried by that layer:
 * several servers booted in one process (the in-process E2E harness, a library
 * embed) each have their own, so none of them ever takes another's runs for its
 * own, or its own for another's. Never read from a module: a later boot in the
 * same process would rename an earlier server's runs.
 */
export interface RunOwnerShape {
  /** The runtime's name, as written in a run's `owner_server`. */
  readonly name: string
}

/** The name of the runtime that owns the runs it works on (see {@link RunOwnerShape}). */
export class RunOwner extends Context.Service<RunOwner, RunOwnerShape>()('RunOwner') {}
