/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What a source field holds, as far as finding its place in the app goes. */

import { isComputedField } from './computed-field-service'
import { lookupFieldType, type TableSourceTool } from './field-type-mappings'
import type { CanonicalField } from './canonical-base'

const COMPUTED_TYPES: ReadonlySet<string> = new Set([
  'formula',
  'rollup',
  'lookup',
  'count',
  'created-at',
  'updated-at',
  'created-by',
  'updated-by',
  'autonumber',
])

const typeOf = (tool: TableSourceTool, field: CanonicalField): string =>
  lookupFieldType(tool, field.sourceType).sovrium

/** Whether the source links records through this field. */
export const isLinkField = (tool: TableSourceTool, field: CanonicalField): boolean =>
  typeOf(tool, field) === 'relationship'

/** Whether the field holds files. */
export const isAttachmentField = (tool: TableSourceTool, field: CanonicalField): boolean =>
  typeOf(tool, field).endsWith('-attachment') || typeOf(tool, field).endsWith('-attachments')

/** Whether the field names collaborators. */
export const isUserField = (tool: TableSourceTool, field: CanonicalField): boolean =>
  typeOf(tool, field) === 'user'

/** Whether the source computes the field's value rather than storing one a person typed. */
export const isComputedSourceField = (tool: TableSourceTool, field: CanonicalField): boolean =>
  isComputedField(tool, field) || COMPUTED_TYPES.has(typeOf(tool, field))
