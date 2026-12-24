/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A route the instance's admission line ranks by what its request proves, not
 * by its path alone: the MCP endpoint (wherever `MCP_MOUNT_PATH` mounts it) by
 * its token, an automation's webhook and a mail relay's hand-over by whether
 * the app declares them. The line
 * (`infrastructure/server/middleware/request-admission.ts`) asks the first
 * screen matching a request before its class table; each screen is built by
 * the composition root, from the route's own presentation code, and reads no
 * database. `Request` is the HTTP framework's request context.
 */
export interface ScreenedAdmission<Request> {
  readonly matches: (c: Request) => boolean
  readonly screen: (c: Request) => Promise<ScreenedAdmissionVerdict>
}

/**
 * Where a screened request waits (its class, and whether it counts as a write
 * never answered busy to let a read in), or the answer it gets at once, ahead
 * of the line, taking no place: an address or an account past its budget.
 */
export type ScreenedAdmissionVerdict =
  | {
      readonly _tag: 'ranked'
      readonly place: 'own-action' | 'page-load' | 'export'
      readonly write: boolean
    }
  | { readonly _tag: 'refused'; readonly response: Response }
