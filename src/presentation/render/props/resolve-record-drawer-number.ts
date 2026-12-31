/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decimalMarkOfField } from '@/domain/models/app/tables/record-text-plan-service'
import { resolveValueCurrency } from './resolve-chart-field-context'
import type { DrawerFieldLocale } from './resolve-record-drawer-fields'
import type { CurrencyDisplayOptions } from '@/domain/kernel/format/currency-format'
import type { Tables } from '@/domain/models/app/tables'

/** How a sheet writes a value that is a number: as an amount, or with a decimal mark of its own. */
export interface DrawerNumberOverlay {
  /** The bound column's declared currency display; absent when it declares none. */
  readonly currency?: CurrencyDisplayOptions
  /** The page language's decimal mark, for a plain number read where that mark is not a point. */
  readonly decimalMark?: string
}

/** The currency of an entry's column, or the decimal mark its number is read with; else nothing. */
export const numberOverlay = (
  table: Tables[number] | undefined,
  fieldName: unknown,
  tables: Tables | undefined,
  locale: DrawerFieldLocale
): DrawerNumberOverlay => {
  if (table === undefined || typeof fieldName !== 'string') return {}
  const currency = resolveValueCurrency(table, fieldName, tables ?? [])
  if (currency !== undefined) return { currency }
  const decimalMark = decimalMarkOfField(table, fieldName, {
    locale: locale.currentLang ?? locale.languages?.default ?? 'en-US',
    tables: tables ?? [],
  })
  return decimalMark === undefined ? {} : { decimalMark }
}
