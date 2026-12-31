/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A confidential automation keeps no trigger data once a run ends, while a
 * held run must keep it until it is released: the two cannot go together.
 */
export const floodProtectionConfidentialRefusal = (automation: {
  readonly name: string
  readonly confidential?: boolean | undefined
  readonly concurrency?: { readonly floodProtection?: unknown } | undefined
}): true | string =>
  automation.confidential === true && automation.concurrency?.floodProtection !== undefined
    ? `Automation '${automation.name}' declares concurrency.floodProtection and confidential: a held run keeps its trigger data until it is released, which a confidential automation never keeps; remove one of the two`
    : true
