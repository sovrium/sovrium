/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a start says about a column it will not drop: the refusal of an edit,
 * and the warning of a table it leaves as it is.
 *
 * An edit that takes a field out needs one sentence. Where that sentence would
 * send its reader the wrong way, another one says the way through: a replaced
 * field is still named in the config, and a table renamed with its field hides
 * the new name of the field.
 */

import type { LeavingReason } from './leaving-columns'

/** A column and why it leaves. */
type Leaving = readonly [column: string, reason: LeavingReason]

const listed = (columns: readonly string[]): string =>
  columns.map((column) => `\`${column}\``).join(', ')

/** The refusal of one column whose usual sentence would mislead, or `undefined`. */
const ownRefusal = (table: string, [column, reason]: Leaving): string | undefined => {
  const opening = `Destructive operation detected in table '${table}': `
  if (reason.kind === 'replaced')
    return (
      `${opening}\`${column}\` is ${reason.nowWorkedOut ? 'now worked out, so the values typed in it' : 'no longer worked out, and its column holds values the field does not work out, which'} ` +
      `would be deleted. To keep them, leave \`${column}\` as it is and give the new field another ` +
      `name and another id. To let them go, set allowDestructive: true.`
    )
  if (reason.kind === 'renamed-with-table')
    return (
      `${opening}the table and its field \`${column}\` are renamed in the same edit, so the values ` +
      `in \`${column}\` would be deleted. To keep them, rename the table first and start the app, ` +
      `then rename the field to \`${reason.to}\`. To let them go, set allowDestructive: true.`
    )
  if (reason.kind === 'left-behind' && reason.takenOver === true)
    return (
      `${opening}\`${column}\` is worked out into a column of its own, and the table already holds ` +
      `one of that name, with values no field stores, which would be deleted. To keep them, ` +
      `declare \`${column}\` as a stored field and give the worked-out one another name and ` +
      `another id. To let them go, set allowDestructive: true.`
    )
  if (reason.kind === 'left-behind')
    return (
      `${opening}this edit rebuilds the table, and its column \`${column}\` holds values from ` +
      `before the field was worked out, which no field stores any more. Copy what is worth ` +
      `keeping, then set allowDestructive: true to delete them.`
    )
  return undefined
}

/**
 * What the plan and the start say of the stored field `by` that takes the place
 * of `was`, a worked-out one whose values do not pass to it. A formula works out
 * results; a lookup, a rollup or a count shows what other records hold.
 *
 * @param filled - the definition of `by` gives every record a value, a default for one.
 */
export const newStartNotice = (
  table: string,
  was: { readonly name: string; readonly type: string },
  { by, filled }: { readonly by: string; readonly filled: boolean }
): string => {
  const starts = filled ? 'starts with the values its own definition gives' : 'starts empty'
  const kept = was.type === 'formula' ? 'the results' : 'what was shown'
  const what =
    by === was.name
      ? `\`${by}\` is no longer worked out, so it ${starts}`
      : `\`${by}\` takes the place of \`${was.name}\`, which was worked out, and ${starts}`
  return `Table '${table}': ${what}. To keep ${kept}, leave the ${was.type} and give the new field another name and another id.`
}

/** Why the columns `refused` may not go, or `undefined` when there is none. */
export const columnRemovalRefusal = (
  table: string,
  refused: ReadonlyMap<string, LeavingReason>
): string | undefined => {
  const own = [...refused].flatMap((entry) => ownRefusal(table, entry) ?? [])
  const ordinary = [...refused]
    .filter((entry) => ownRefusal(table, entry) === undefined)
    .map(([column]) => column)
  const usual =
    ordinary.length === 0
      ? []
      : [
          `Destructive operation detected: Dropping column(s) [${ordinary.join(', ')}] from table '${table}' requires confirmation. Set allowDestructive: true to proceed with data loss, or keep the field(s) in the schema to preserve data.`,
        ]
  const refusals = [...usual, ...own]
  return refusals.length === 0 ? undefined : refusals.join('\n\n')
}

/**
 * What the start says when it leaves a table as it is rather than drop
 * `columns`, which hold values and which no edit asked it to drop.
 *
 * @param repair - the columns stand in the way of a correction of the table.
 */
export const keptColumnsWarning = (
  table: string,
  columns: readonly string[],
  repair: boolean
): string => {
  const one = columns.length === 1
  const names = `${one ? 'column' : 'columns'} ${listed(columns)}`
  const [kept, end] = repair
    ? [
        `Table '${table}' needs a correction that would delete its ${names}, so the table is left as it is: ${one ? 'the column holds' : 'the columns hold'} values no field stores. Until then the correction is not made.`,
        'let it run',
      ]
    : [
        `Table '${table}' keeps its ${names}: ${one ? 'it holds' : 'they hold'} values no field stores.`,
        'delete the rest',
      ]
  return `${kept} Copy what is worth keeping, then set allowDestructive: true on the table to ${end}; or declare a stored field named after ${one ? 'the column' : 'each column'}, which keeps its values.`
}
