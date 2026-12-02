/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The line a component drawing rows on the server ends with when its reader
 * may read more rows than the engine draws: "Showing the first 1,000 of
 * 1,200", in the page's language and its numbers. The count is the rows THIS
 * reader may read under the binding's filter and the row rule, never the
 * table's total. Nothing is added when every row fits.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { rewriteComponent, synthesizedComponent } from './component-rewrite'
import type { DataSourceDb } from './data-source-contracts'
import type { Component } from '@/domain/models/app/pages/components'

/** A number as the page's language writes it, `1,200` in `en-GB`. */
const formatted = (value: number, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).format(value)
  } catch {
    return String(value)
  }
}

/** The line's text, in the page's language. */
export const rowsBoundText = (
  counts: { readonly shown: number; readonly total: number },
  text: DataSourceDb['recordText']
): string => {
  const locale = text?.locale ?? 'en'
  return resolveInterpreterString('rows.firstOf', text?.locale, text?.languages)
    .replace('{shown}', formatted(counts.shown, locale))
    .replace('{total}', formatted(counts.total, locale))
}

/**
 * `component` ending with the line when its reader may read more rows than it
 * draws, in the element its rows are drawn in (an item of a list).
 */
export const withRowsBoundLine = (
  component: Component,
  counts: { readonly shown: number; readonly total: number },
  ctx: { readonly db: Pick<DataSourceDb, 'recordText'> }
): Component => {
  if (counts.shown === 0 || counts.total <= counts.shown) return component
  const line = synthesizedComponent({
    type: component.type === 'list' ? 'li' : 'div',
    props: { className: 'text-sm text-muted-foreground', 'data-rows-bound': 'true' },
    children: [rowsBoundText(counts, ctx.db.recordText)],
  })
  return rewriteComponent(component, { children: [...(component.children ?? []), line] })
}
