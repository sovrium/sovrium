/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The three changes to a customer organisation the sign-in library makes on
 * the engine's behalf, injected by the composition root the way
 * `AvatarProfileStore` is.
 *
 * The library's own routes for them are closed in an app serving
 * organisations; these calls are made on the server, by a use-case that has
 * already checked who is asking and what she may do there. None of them
 * decides anything, and each rejects when the library refuses.
 */
export interface OrganizationEngine {
  /** Create the organisation with `ownerId` as its owner. The engine picks its internal name. */
  readonly open: (input: {
    readonly name: string
    readonly ownerId: string
  }) => Promise<{ readonly id: string }>
  /** Change its display name, as the person whose request `headers` came with. */
  readonly rename: (input: {
    readonly headers: Headers
    readonly organizationId: string
    readonly name: string
  }) => Promise<void>
  /** Record on her session which of her organisations she works in. */
  readonly choose: (input: {
    readonly headers: Headers
    readonly organizationId: string
  }) => Promise<void>
}
