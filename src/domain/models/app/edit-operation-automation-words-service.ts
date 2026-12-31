/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an automation added or changed does, in one sentence for the model that
 * asked: when it runs and on what, how long it waits, then what it does. An
 * email of an automation reading a list leaves once for each record found, and
 * the answer says so: "the owner gets a list every Monday" is another thing. Pure.
 */

import { describeCronExpression } from './automations/trigger-description-service'
import { singularDisplayOf, type EntityPart } from './edit-operation-app-parts-service'
import { conditionWords } from './edit-operation-condition-service'
import type { ResolvedCondition } from './edit-operation-condition-filter-service'
import type { AddAutomationArguments } from '@/domain/models/api/config'

/** "an order", "a task". */
const oneOf = (entity: EntityPart): string => {
  const word = singularDisplayOf(entity).toLowerCase()
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`
}

/** A schedule as a person reads it: her own words, or a cron expression put into words. */
export const scheduleWords = (said: string): string => describeCronExpression(said, 'en')

/** When it runs, in plain words: "each time an order is added". */
export const whenWords = (
  entity: EntityPart,
  args: AddAutomationArguments,
  conditions: readonly ResolvedCondition[]
): string => {
  const which = conditions.length === 0 ? '' : conditionWords(conditions)
  if (args.when === 'by-hand')
    return `run by hand from the console or the desktop app, for each ${singularDisplayOf(entity).toLowerCase()} whose ${which}`
  if (args.when === 'schedule')
    return `${scheduleWords(args.schedule ?? '')}, for each ${singularDisplayOf(entity).toLowerCase()} whose ${which}`
  if (args.when === 'added')
    return `each time ${oneOf(entity)} is added${which === '' ? '' : ` with ${which}`}`
  return `each time ${oneOf(entity)} changes${which === '' ? '' : ` so that ${which}`}`
}

/** What the automation does, in one sentence: when, how long it waits, then what. */
export const automationWords = (
  when: string,
  wait: { readonly words: string } | undefined,
  act: { readonly words: string },
  each: string
): string => {
  const opening = `${when.charAt(0).toUpperCase()}${when.slice(1)}`
  return wait === undefined
    ? `${opening}, ${act.words}${each}`
    : `${opening}, waits ${wait.words}, then ${act.words}${each}`
}

/** What an email of an automation reading a list says besides: one leaves for each record found. */
export const oneEmailEach = (entity: EntityPart, args: AddAutomationArguments): string =>
  args.do === 'email' && (args.when === 'schedule' || args.when === 'by-hand')
    ? `: one email leaves for each ${singularDisplayOf(entity).toLowerCase()} found, never one for them all`
    : ''
