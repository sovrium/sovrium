/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The table API's answer for one reader, told what her records list adds to it:
 * the copied values it leaves out, and the fields it shows her on the records
 * she has a role on.
 */

import { fieldsOpenedByRecordRoles } from '@/domain/models/app/tables/record-role-fields-service'
import type { CallerTableView } from '@/application/ports/services/page-renderer'

/**
 * The answer less the lookups, rollups and counts the records list leaves out
 * of this reader's read (`relatedValuesRefusedTo`): a page names her only the
 * columns her records list carries, so no grid lists, types or heads a column
 * that reads empty for her. Her permission map loses them; `refusedValues`
 * names them whether or not she has a map, and `viewFields` loses them too.
 */
export const withoutRefusedValues = (
  answer: CallerTableView,
  refused: ReadonlySet<string>
): CallerTableView => {
  if (refused.size === 0) return answer
  const { permissionMap: map, viewFields } = answer
  const fields = Object.entries(map?.fields ?? {}).filter(([name]) => !refused.has(name))
  return {
    ...answer,
    refusedValues: [...refused],
    ...(viewFields && { viewFields: viewFields.filter((name) => !refused.has(name)) }),
    permissionMap: map === undefined ? undefined : { ...map, fields: Object.fromEntries(fields) },
  }
}

/**
 * The answer naming the fields a role she has on a record opens to her there
 * (`recordRoleFields`). The answer itself when there is none, and where a view
 * alone admits her: the view's own fields decide then.
 */
export const withRecordRoleFields = (
  answer: CallerTableView,
  ...asked: Parameters<typeof fieldsOpenedByRecordRoles>
): CallerTableView => {
  if (answer.viewFields !== undefined) return answer
  const opened = fieldsOpenedByRecordRoles(...asked)
  return opened.length === 0 ? answer : { ...answer, recordRoleFields: opened }
}
