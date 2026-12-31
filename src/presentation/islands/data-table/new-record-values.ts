/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import type { FieldMetaMap } from '../hooks/use-inline-editing'
import type { SessionView } from './island/use-ui-state'

/**
 * What the grid already says about a record created in it, by field: the value
 * the server read in the grid's declared filter and in the view it is
 * configured with (`new-record-value-meta.ts`).
 */
export const newRecordValues = (
  fieldMeta: FieldMetaMap | undefined
): Readonly<Record<string, string | number | boolean>> =>
  Object.fromEntries(
    Object.entries(fieldMeta ?? {}).flatMap(([field, { newValue, viewValue }]) => {
      const value = viewValue === undefined ? newValue : viewValue.value
      return value === undefined || value === null ? [] : [[field, value]]
    })
  )

/**
 * The grid's props for the view it is read through now: once the reader picks
 * another view, what the configured one says of a new record no longer holds.
 */
export const withReadView = <P extends { readonly fieldMeta?: FieldMetaMap }>(
  props: P,
  session: SessionView
): P =>
  session === undefined || props.fieldMeta === undefined
    ? props
    : {
        ...props,
        fieldMeta: Object.fromEntries(
          Object.entries(props.fieldMeta).map(([field, { viewValue, ...meta }]) => [
            field,
            viewValue?.view === session.id ? { ...meta, viewValue } : meta,
          ])
        ),
      }

/** {@link withReadView}, the same props back while neither they nor her view change. */
export const useReadView = <P extends { readonly fieldMeta?: FieldMetaMap }>(
  props: P,
  session: SessionView
): P => useMemo(() => withReadView(props, session), [props, session])
