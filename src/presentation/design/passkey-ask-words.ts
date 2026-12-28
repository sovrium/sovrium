/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a button whose act asks an administrator for her passkey again carries:
 * the words of the dialog that asks, in the language of the page.
 */
export interface PasskeyAskWords {
  readonly title: string
  readonly text: string
  /** What her computer is about to ask. */
  readonly device: string
  readonly cancel: string
  readonly use: string
  /** Said when her device did not confirm it; the dialog stays. */
  readonly failed: string
  /** The classes of a primary button, which the runtime of every page does not carry. */
  readonly primary: string
}

/** The attribute the button carries them under. */
export const PASSKEY_ASK_ATTR = 'data-passkey-ask'

/** The `reason` of an answer refused until she uses her passkey again. */
export const PASSKEY_NEEDED = 'passkey-needed'
