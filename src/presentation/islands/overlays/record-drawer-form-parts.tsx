/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SHEET_PART_RECIPES } from '@/presentation/design/form-part-classes'
import { useFormPart } from '../parts/crud-form/form-part-context'
import { useEntryHeadingClass } from './use-record-drawer-form-parts'
import type { ReactElement, ReactNode } from 'react'

/** An editable entry's heading: the muted line above its control, with the form's `label` part. */
export function EntryHeading({ children }: { readonly children: ReactNode }): ReactElement {
  return <span className={useEntryHeadingClass()}>{children}</span>
}

/** The element holding an editable sheet's fields, drawn only for the form's `body` part. */
const BODY_CLASS = SHEET_PART_RECIPES.body

/**
 * The fields' container. A read-only drawer lists its fields as ONE
 * description list — each heading a term, each value its detail; an editable
 * drawer's controls stay direct children of the panel, unless the form's
 * `body` part asks for the element holding them.
 */
export function DrawerFieldList({
  canEdit,
  children,
}: {
  readonly canEdit: boolean
  readonly children: ReactNode
}): ReactNode {
  const body = useFormPart('body', BODY_CLASS)
  if (canEdit && body === BODY_CLASS) return children
  if (canEdit) return <div className={body}>{children}</div>
  return (
    <dl
      data-component-type="description-list"
      className="flex flex-col gap-4"
    >
      {children}
    </dl>
  )
}
