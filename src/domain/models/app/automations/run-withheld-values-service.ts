/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run's row withholds from its readers in the data that started it, as
 * its `handed_values` column stores it and as the column is read back.
 *
 * - `handedValues`: the values the run that started it in process held masked.
 *   Kept while the run may go on.
 * - `sentPasswords`: the passwords accounts were opened with that stand in that
 *   data. Kept while the run may go on, and once it failed, for its replay.
 * - `unkeptPlaces`: where the data reads `***` in place of a value the row does
 *   not keep. A step that would read one does not run.
 * - `follows`, `took`, `missed`, `said`: the run's own word on the passwords of
 *   the accounts it may open ({@link RunWord}). A row without `follows` was
 *   recorded by an earlier version.
 *
 * A row an earlier version wrote holds the handed values alone, as a list; one
 * that withholds nothing else is still stored so.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'

/** What a run says of the passwords of the accounts it may open. */
export interface RunWord {
  /** Whether its configuration follows each of them to where the run was sent it. */
  readonly follows?: boolean | undefined
  /** An account action took one. */
  readonly took?: true | undefined
  /** A step that can open an account failed, or was left out by a failure. */
  readonly missed?: true | undefined
  /** It ended knowing which values were passwords: they alone are hidden. */
  readonly said?: true | undefined
}

/** What a run's row withholds; an absent list is an empty one. */
export interface RunWithheldValues extends RunWord {
  readonly handedValues?: readonly string[] | undefined
  readonly sentPasswords?: readonly string[] | undefined
  readonly unkeptPlaces?: readonly string[] | undefined
}

const textsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** The word alone, what it does not say left out. */
export const wordOf = ({
  follows,
  took,
  missed,
  said,
}: Readonly<Partial<Record<keyof RunWord, boolean | undefined>>>): RunWord => ({
  ...(follows === undefined ? {} : { follows }),
  ...(took === true ? { took } : {}),
  ...(missed === true ? { missed } : {}),
  ...(said === true ? { said } : {}),
})

/** `values` under `name`, or nothing when there is none. */
const listedAs = (name: string, values: readonly string[] | undefined): object =>
  values === undefined || values.length === 0 ? {} : { [name]: [...values] }

/** The column's value, or `undefined` for a row that withholds nothing. */
export const storedWithheldOf = (withheld: RunWithheldValues): object | undefined => {
  const beside = {
    ...listedAs('passwords', withheld.sentPasswords),
    ...listedAs('places', withheld.unkeptPlaces),
    ...wordOf(withheld),
  }
  const { handedValues = [] } = withheld
  if (Object.keys(beside).length > 0) return { ...listedAs('handed', handedValues), ...beside }
  return handedValues.length === 0 ? undefined : [...handedValues]
}

/** The column's lists: an earlier version stored the handed values alone, as a list. */
const listsOf = (held: unknown): Readonly<Record<string, unknown>> => {
  if (Array.isArray(held)) return { handed: held }
  return isRecord(held) ? held : {}
}

/** The column read back: decoded by the driver, or the JSON text a row is stored as. */
export const readWithheld = (stored: unknown): RunWithheldValues => {
  const lists = listsOf(typeof stored === 'string' ? parseJsonText(stored) : stored)
  const handedValues = textsOf(lists['handed'])
  const sentPasswords = textsOf(lists['passwords'])
  const unkeptPlaces = textsOf(lists['places'])
  return {
    ...(handedValues.length === 0 ? {} : { handedValues }),
    ...(sentPasswords.length === 0 ? {} : { sentPasswords }),
    ...(unkeptPlaces.length === 0 ? {} : { unkeptPlaces }),
    ...(typeof lists['follows'] === 'boolean' ? { follows: lists['follows'] } : {}),
    ...wordOf({
      took: lists['took'] === true,
      missed: lists['missed'] === true,
      said: lists['said'] === true,
    }),
  }
}
