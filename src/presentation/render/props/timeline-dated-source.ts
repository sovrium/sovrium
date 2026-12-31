/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The binding a dated read narrows: one over a table, read with neither a view nor a system source. */
const tableBinding = (dataSource: unknown) => {
  const binding = dataSource as
    | {
        readonly table?: unknown
        readonly view?: unknown
        readonly system?: unknown
        readonly filter?: readonly unknown[]
      }
    | undefined
  const overTable =
    typeof binding?.table === 'string' && binding.view === undefined && binding.system === undefined
  return overTable ? binding : undefined
}

/**
 * A timeline's table binding narrowed to the records it can draw: those with a
 * start date. A record without one has no place on the axis, so the server
 * neither reads nor counts it: the item total, the lanes and every page of the
 * window are counted over the same rows, and the line past the bound never
 * reports as missing an item no window could draw.
 *
 * The condition joins the binding's own filter (every condition holds), so it
 * travels by the records read's one filter channel. A view owns its filter and a
 * system source answers its own rows: both are passed unchanged, as is a
 * binding with no start field. So is a timeline drawing `milestones` with an
 * end field: a record with an end and no start is drawn there, as a milestone
 * on its end date, and the binding's conditions (all of which hold) cannot say
 * "a start or an end".
 */
export function timelineDatedSource<Source>(
  dataSource: Source,
  props: Readonly<Record<string, unknown>> | undefined
): Source {
  const binding = tableBinding(dataSource)
  const startField = props?.['startField']
  const endOnlyDrawn = props?.['milestones'] === true && typeof props['endField'] === 'string'
  if (
    binding === undefined ||
    typeof startField !== 'string' ||
    startField === '' ||
    endOnlyDrawn
  ) {
    return dataSource
  }
  const dated = { field: startField, operator: 'isNotEmpty' }
  return { ...binding, filter: [...(binding.filter ?? []), dated] } as Source
}
