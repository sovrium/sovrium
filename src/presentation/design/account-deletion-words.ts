/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a button that asks for the deletion of an account carries, in an app
 * whose people work in organisations: the words of the dialog that holds the
 * account back while it is the only owner of one, and the page of the people.
 */
export interface AccountDeletionHold {
  readonly title: string
  readonly body: string
  readonly bodyMany: string
  readonly close: string
  readonly go: string
  /** Said when that page could not be opened. */
  readonly failed: string
  /** The classes of a primary button, which the runtime of every page does not carry. */
  readonly primary: string
  readonly size: string
  /** The page of the app that lists the people of an organisation, when it has one. */
  readonly page?: string | undefined
}

/** The attribute the button carries it under. */
export const ACCOUNT_DELETION_HOLD_ATTR = 'data-account-hold'
