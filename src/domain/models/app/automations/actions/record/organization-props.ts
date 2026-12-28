/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'

/**
 * The organisation a record step names, for an automation serving every
 * organisation (`organizations: all`).
 *
 * A write must say whose record it is, so no job ever writes to an organisation
 * by default; a read may, to look at one of them. Which steps must name it, and
 * which may not, is judged once the whole app is known
 * (`app-organization-automation-validation.ts`).
 */

/** `props.organization` of a step that writes records. */
export const RecordWriteOrganizationSchema = TemplateStringSchema.pipe(
  Schema.annotate({
    description:
      "The id of the organisation the step writes in, usually a template such as '{{loop.item.organization}}'. Required in an automation declaring `organizations: all`, on a table whose records belong to organisations; refused everywhere else, where the run already has its organisation. A record of another organisation is not found.",
  }),
  Schema.check(Schema.isMinLength(1))
)

/** `props.organization` of a step that reads records. */
export const RecordReadOrganizationSchema = TemplateStringSchema.pipe(
  Schema.annotate({
    description:
      "The id of the one organisation to read, usually a template such as '{{loop.item.organization}}'. Only in an automation declaring `organizations: all`; left out, the step reads the records of every organisation, and each one carries its own under `organization`.",
    defaultNote: 'every organisation',
  }),
  Schema.check(Schema.isMinLength(1))
)
