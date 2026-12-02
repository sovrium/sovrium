/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import type { PrintAction } from '@/domain/models/app/pages/components/action-client'

/**
 * What a page's `print` action is, read by the button that draws it, the menu
 * rows that press it, and the stylesheet that lays the page out for paper, so
 * the three agree on which values are a page print. Pure.
 *
 * Not to be confused with `page-print-service.ts`, which reads the `openPrint`
 * action: a view's print document, drawn by the server.
 */

/** The `print` action an action value is, or `undefined`. */
export const asPagePrintAction = (value: unknown): PrintAction | undefined =>
  isRecord(value) && value['type'] === 'print' ? (value as PrintAction) : undefined

/** Whether `value`, at any depth, holds a `print` action or a `visibility.media`. */
const declaresPaper = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(declaresPaper)
  if (!isRecord(value)) return false
  const { action, visibility } = value
  if (asPagePrintAction(action) !== undefined) return true
  if (isRecord(visibility) && visibility['media'] !== undefined) return true
  return Object.values(value).some(declaresPaper)
}

/**
 * Whether an app lays any of its pages out for paper: a page or a shared
 * component declares a `print` action, or a component shown on one medium
 * only (`visibility.media`). The stylesheet carries the page print sheet only
 * then, so an app that declares neither is served the bytes it was before.
 */
export const appPrintsPages = (
  app?: { readonly pages?: unknown; readonly components?: unknown } | undefined
): boolean => app !== undefined && (declaresPaper(app.pages) || declaresPaper(app.components))
