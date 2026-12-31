/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
} from '@/domain/models/app/languages/translation-resolver'
import { SHARE_GROUPS_KEY } from '@/presentation/render/resolve/read-plan-gates'
import { emptyDateText } from '../i18n/empty-date-text'
import { drawerShareWords } from './record-drawer-share-words'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'

/** The declared groups a sheet's Share dialog offers, stamped by `withShareGroups`. */
function shareGroupsOf(rawProps: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  const groups = rawProps?.[SHARE_GROUPS_KEY]
  return Array.isArray(groups) ? groups.filter((name) => typeof name === 'string') : []
}

/** The question an edited sheet asks before it lets go of the edit, by the name the island reads. */
const DISCARD_QUESTION_KEYS: Readonly<Record<string, string>> = {
  question: 'recordDrawer.discardQuestion',
  body: 'recordDrawer.discardQuestionBody',
  keep: 'recordDrawer.keepEditing',
  discard: 'recordDrawer.discard',
}

/** Each key of `keys` resolved to its word. */
const mapValues = (
  keys: Readonly<Record<string, string>>,
  resolve: (key: string) => string
): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, resolve(key)]))

/**
 * The drawer's interpreter-provided control labels: save and close, plus the
 * CAP-8 related sections' create affordance, worded like the grid's toolbar.
 */
export function drawerControlLabels(context: {
  readonly currentLang: string | undefined
  readonly languages: Languages | undefined
  readonly tables: Tables | undefined
  /** The drawer's schema fields: its `dataSource` and its `share`. */
  readonly component: Readonly<Record<string, unknown>>
  readonly rawProps: Readonly<Record<string, unknown>> | undefined
}): Readonly<Record<string, unknown>> {
  const { currentLang, languages, component } = context
  const resolve = (key: string) => resolveInterpreterString(key, currentLang, languages)
  const table = (component['dataSource'] as { readonly table?: string } | undefined)?.table
  const sheet = { share: component['share'] === true, groups: shareGroupsOf(context.rawProps) }
  return {
    // A sharing table's sheet says when a share names its reader.
    ...drawerShareWords({ tables: context.tables, table }, sheet, currentLang, languages),
    saveLabel: resolve('recordDrawer.save'),
    savingLabel: resolve('form.saving'),
    actionStrings: resolveInterpreterStringOverrides(['action.'], currentLang, languages),
    closeLabel: resolve('recordDrawer.close'),
    newRecordLabel: resolve('datatable.newRecord'),
    cancelLabel: resolve('datatable.cancel'),
    createFailedLabel: resolve('recordDrawer.relatedCreateFailed'),
    saveFailedLabel: resolve('form.operationFailed'),
    notFoundLabel: resolve('recordDrawer.notFound'),
    readFailedLabel: resolve('recordDrawer.readFailed'),
    retryLabel: resolve('recordDrawer.retry'),
    // The words the island draws on its own: a footer question's Cancel, the
    // navigation, the refusal banner's name and a refused footer write's toast.
    builtInLabels: {
      cancel: resolve('confirmGate.cancel'),
      previous: resolve('recordDrawer.previous'),
      next: resolve('recordDrawer.next'),
      fullPage: resolve('recordDrawer.openFullPage'),
      navigation: resolve('recordDrawer.navigation'),
      position: resolve('recordDrawer.position'),
      saveRefused: resolve('recordDrawer.saveRefused'),
      createFailed: resolve('datatable.createFailed'),
      validationError: resolve('recordDrawer.validationError'),
      discardQuestion: mapValues(DISCARD_QUESTION_KEYS, resolve),
      datePicker: {
        'datePicker.pick': resolve('datePicker.pick'),
        'datePicker.choose': resolve('datePicker.choose'),
        'datePicker.previousMonth': resolve('datePicker.previousMonth'),
        'datePicker.nextMonth': resolve('datePicker.nextMonth'),
        emptyDate: emptyDateText(currentLang, languages),
      },
      writeRefusal: {
        'rateLimit.retryIn': resolve('rateLimit.retryIn'),
        'form.operationFailed': resolve('form.operationFailed'),
      },
    },
  }
}
