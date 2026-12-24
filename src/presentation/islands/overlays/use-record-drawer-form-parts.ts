/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { SHEET_PART_RECIPES, type FormParts } from '@/presentation/design/form-part-classes'
import { useFormPart, withInputClasses } from '../parts/crud-form/form-part-context'
import type { RecordDrawerField } from './record-drawer-field'

/** The class of an editable entry's heading: the muted line, with the form's `label` part. */
export const useEntryHeadingClass = (): string => useFormPart('label', SHEET_PART_RECIPES.label)

/** What the sheet's form parts are read from: its entries and the parts sent once with them. */
interface SheetPartsProps {
  readonly recordFields?: ReadonlyArray<RecordDrawerField>
  readonly formParts?: FormParts
}

/**
 * The sheet's props with each entry carrying its control's classes, as the
 * server finished them once for the whole sheet.
 */
export const useSheetFormParts = <Props extends SheetPartsProps>(props: Props): Props =>
  useMemo(
    () =>
      props.recordFields === undefined
        ? props
        : { ...props, recordFields: withInputClasses(props.recordFields, props.formParts?.inputs) },
    [props]
  )
