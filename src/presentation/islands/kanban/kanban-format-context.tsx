/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo, type ReactElement, type ReactNode } from 'react'
import { resolveCurrencyOptions } from '@/domain/kernel/format/currency-format'
import { resolvePageLocale } from '../runtime/page-locale'
import { KanbanFormatContext, type KanbanFormat } from './use-kanban-format'
import type { FieldMetaMap } from '../hooks/use-inline-editing'
import type { ColumnAggregate } from './column-aggregate'
import type { RecordTextFields } from '@/domain/models/app/tables/record-text-service'

/**
 * Supplies the page language, the footer columns' currency treatment, the
 * colour-field hues, the board's bound table and its drag gate to every card,
 * and the column figure to every column header.
 */
export function KanbanFormatProvider({
  fieldMeta,
  table,
  colorFieldColors,
  draggableEnabled,
  laneFields,
  recordText,
  select,
  aggregate,
  cardClass,
  words,
  children,
}: {
  readonly words: Readonly<Record<string, string>> | undefined
  readonly cardClass?: string | undefined
  readonly fieldMeta: FieldMetaMap | undefined
  readonly table: string | undefined
  readonly colorFieldColors: Readonly<Record<string, string>> | undefined
  readonly draggableEnabled: boolean
  readonly laneFields?: readonly (string | undefined)[] | undefined
  readonly recordText: RecordTextFields | undefined
  readonly select?: ((recordId: unknown) => void) | undefined
  readonly aggregate?: ColumnAggregate | undefined
  readonly children: ReactNode
}): ReactElement {
  const value = useMemo<KanbanFormat>(
    () => ({
      locale: resolvePageLocale(),
      currencyOptionsFor: (field) => resolveCurrencyOptions(fieldMeta?.[field]),
      fieldMeta,
      ...(table ? { table } : {}),
      ...(colorFieldColors ? { colorFieldColors } : {}),
      draggableEnabled,
      ...(laneFields ? { laneFields } : {}),
      ...(recordText ? { recordText } : {}),
      ...(select ? { select } : {}),
      ...(aggregate ? { aggregate } : {}),
      ...(cardClass ? { cardClass } : {}),
      ...(words ? { words } : {}),
    }),
    [
      fieldMeta,
      table,
      colorFieldColors,
      draggableEnabled,
      laneFields,
      recordText,
      select,
      aggregate,
      cardClass,
      words,
    ]
  )
  return <KanbanFormatContext.Provider value={value}>{children}</KanbanFormatContext.Provider>
}
