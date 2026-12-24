/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bound 6 of [internal ref] A8 surface 10: the loss of data is the person's decision.
 *
 * Two questions, both asked of the `$ref`-resolved documents as written:
 *
 * - does the candidate INTRODUCE `allowDestructive: true` on a table?
 * - does it remove a field from a table that carries the flag, new or settled?
 *
 * Either needs `acknowledgeDataLoss: true`. An edit that removes nothing on a
 * table that already carries the flag is never asked about: the question comes
 * when data would go, not on every unrelated edit. This module never sets the
 * flag, nor the acknowledgement.
 */

import {
  findFieldRemovalsOnDestructiveTables,
  findIntroducedDestructiveTables,
} from '@/domain/models/app/tables/destructive-change-validation'

const listRemovals = (
  removals: ReadonlyArray<{ readonly table: string; readonly fields: readonly string[] }>
): string => removals.map(({ table, fields }) => `${fields.join(', ')} from ${table}`).join('; ')

/**
 * The refusal sentence when the candidate needs the person's consent and does
 * not carry it, or `undefined` when it may go ahead.
 *
 * @param before - The config as it stands on disk, `$ref` resolved, as parsed
 * @param candidate - The config the write would leave behind, the same way
 * @param acknowledged - Whether the caller passed `acknowledgeDataLoss: true`
 */
export const refuseUnacknowledgedLoss = (
  before: unknown,
  candidate: unknown,
  acknowledged: boolean
): string | undefined => {
  if (acknowledged) return undefined
  const introduced = findIntroducedDestructiveTables(before, candidate)
  const removals = findFieldRemovalsOnDestructiveTables(before, candidate)
  if (introduced.length === 0 && removals.length === 0) return undefined

  const what = [
    ...(removals.length > 0
      ? [`removes ${listRemovals(removals)}, and their values leave the app`]
      : []),
    ...(introduced.length > 0
      ? [
          `introduces \`allowDestructive: true\` on ${introduced.join(', ')}, so the values of ` +
            `a field removed from it leave the app`,
        ]
      : []),
  ].join('; it also ')

  return (
    `Refused: this change ${what}. Undo can bring them back into records still there, while an ` +
    `app runs, up to 100,000 per kind of thing; never records deleted since or a kind of thing ` +
    `removed whole. It is the person's call: ask them, and re-send with ` +
    `\`acknowledgeDataLoss: true\` only if they say yes.`
  )
}
