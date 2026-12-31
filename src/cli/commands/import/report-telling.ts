/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words every sentence of an import into the app's own tables is made of.
 */

import type { ImportReport } from '@/domain/models/import/import-report'
import type { MatchLanding } from '@/domain/models/import/match-landing-service'
import type { MatchLabels } from '@/domain/models/import/match-section-service'
import type { TablePlace } from '@/domain/models/import/match-tables-service'

type Section = NonNullable<ImportReport['match']>

/** What every sentence reads: the section, the names the screen shows, and whether it is done. */
export interface Telling {
  readonly match: Section
  readonly landing: MatchLanding
  readonly labels: MatchLabels
  /** The records are in the app; else the report is of what an import will do. */
  readonly done: boolean
}

export const records = (count: number): string => `${String(count)} record${count === 1 ? '' : 's'}`

export const listed = (names: readonly string[], word: 'and' | 'or'): string =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1) ?? ''}`

/** `is`/`are`, now or once imported. */
export const being = ({ done }: Telling, count: number, now = ''): string => {
  if (!done) return 'will be'
  return `${count === 1 ? 'is' : 'are'}${now}`
}

/** The place this import gives a list of the report; none for a list it leaves out. */
export const placeOf = (
  { landing }: Telling,
  { source, table }: Section['tables'][number]
): TablePlace | undefined =>
  landing.draft.places.find((place) => place.source.name === source && place.name === table)

/** What makes a sheet safe to import again. */
export const tellingColumnAdvice = (source: string): string =>
  `To import it again, set \`identifiedBy\` for ${source} in import.yaml to a column with a different value on every row.`
