/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** How long a table's records are kept by law, and the column their years count from. */
export interface LegalKeepPlan {
  readonly years: number
  /** Absent when the years count from the erasure: of the organisation, or of the account. */
  readonly column?: string
  /** `day` compares a `date` column on the calendar day, `instant` a timestamp. */
  readonly compare: 'day' | 'instant'
}

/** The part of a table its legal keep is read from. */
interface KeptTableLike {
  readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
  readonly legalKeep?: { readonly years: number; readonly field?: string | undefined }
}

/** How long the law keeps the records of `table`; `undefined` for a table stating nothing. */
export const legalKeepPlanOf = (table: KeptTableLike | undefined): LegalKeepPlan | undefined => {
  if (table?.legalKeep === undefined) return undefined
  const { years, field } = table.legalKeep
  const type = table.fields.find(({ name }) => name === field)?.type
  return {
    years,
    ...(field === undefined ? {} : { column: field }),
    compare: type === 'date' ? 'day' : 'instant',
  }
}
