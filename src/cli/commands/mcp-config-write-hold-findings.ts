/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a held write was held for, kept as data beside its answer
 * (`mcp-config-write-hold.ts`), so the desktop builder words the card of a
 * going back from what was found, never from the answer's sentence. A write
 * held only for changing what runs by itself, with nothing found of what that
 * does, carries three empty lists.
 */

import type { HeldLoss } from './mcp-config-write-hold-words'

/** What was found of a held write, each as its losses name it. */
export interface HeldFindings {
  /** What an automation would send outside the app each time it runs. */
  readonly sent: readonly HeldLoss[]
  /** What an automation would delete, change in bulk or shut out each time it runs. */
  readonly run: readonly HeldLoss[]
  /** The records it would open to anyone. */
  readonly opened: readonly HeldLoss[]
}

const FINDINGS = Symbol('held-findings')

/** `answer`, with what it was held for; under a symbol, so no answer ever prints it. */
export const withHeldFindings = <T extends object>(answer: T, findings: HeldFindings): T => ({
  ...answer,
  [FINDINGS]: findings,
})

/** What a held write was held for; one that does not say is read as opening all it names. */
export const heldFindingsOf = (held: { readonly losses: readonly HeldLoss[] }): HeldFindings =>
  (held as { readonly [FINDINGS]?: HeldFindings })[FINDINGS] ?? {
    sent: [],
    run: [],
    opened: held.losses,
  }
