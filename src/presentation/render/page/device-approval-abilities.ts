/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tableLabelsFor, entityLabelFor } from '@/domain/models/app/auth/readable-name-service'
import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import { defaultLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import type { EnginePageContext } from './engine-page-document-parts'
import type { KeyAbility } from '@/domain/models/app/auth/key-ability-service'

/** The words of the line of each ability that names nothing of the app. */
const PLAIN_LINES = {
  everything: 'deviceApproval.may.all',
  'read-everything': 'deviceApproval.may.readAll',
  'start-any': 'deviceApproval.may.startAny',
  'only-assistant': 'deviceApproval.may.onlyAssistant',
  'never-assistant': 'deviceApproval.may.onlyApi',
  'nothing-else': 'deviceApproval.may.nothingElse',
} as const

/** The name the app gives a table; one it no longer has keeps its identifier. */
const tableName = ({ app }: EnginePageContext, name: string): string => {
  const table = app.tables?.find((declared) => declared.name === name)
  const translate = defaultLanguageTranslator(app.languages)
  return withoutDisplayControls(
    table === undefined ? name : tableLabelsFor(table, translate).labelPlural
  )
}

/** The name the app gives an automation, by the same rule. */
const automationName = ({ app }: EnginePageContext, name: string): string => {
  const automation = app.automations?.find((declared) => declared.name === name)
  const translate = defaultLanguageTranslator(app.languages)
  return withoutDisplayControls(
    automation === undefined ? name : entityLabelFor(automation, translate)
  )
}

/** Several names as one enumeration, in the language of the page. */
const listed = ({ locale }: EnginePageContext, names: readonly string[]): string =>
  new Intl.ListFormat(locale, { type: 'conjunction', style: 'long' }).format(names)

/** What it may do with the records of one table, or of several counted. */
const recordsSentence = (
  context: EnginePageContext,
  ability: Extract<KeyAbility, { readonly kind: 'read-records' | 'change-records' }>
): string => {
  const { words } = context
  const { count } = ability
  const tables = words(`deviceApproval.may.records.${count === 1 ? 'one' : 'many'}`, {
    count,
    table: tableName(context, ability.table),
  })
  const verb = ability.kind === 'read-records' ? 'read' : 'change'
  return words(`deviceApproval.may.${verb}`, { tables })
}

/** What a key may do, as one sentence of the page. */
export const abilitySentence = (context: EnginePageContext, ability: KeyAbility): string => {
  const { words } = context
  if ('table' in ability) return recordsSentence(context, ability)
  switch (ability.kind) {
    case 'read-tables':
      return words('deviceApproval.may.read', {
        tables: listed(
          context,
          ability.tables.map((table) => tableName(context, table))
        ),
      })
    case 'start':
      return words('deviceApproval.may.start', {
        automations: listed(
          context,
          ability.automations.map((automation) =>
            words('deviceApproval.may.quoted', { name: automationName(context, automation) })
          )
        ),
      })
    case 'everything':
    case 'read-everything':
    case 'start-any':
    case 'only-assistant':
    case 'never-assistant':
    case 'nothing-else':
      return words(PLAIN_LINES[ability.kind])
  }
}
