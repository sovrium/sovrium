/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The change card of a word or a rule the app keeps (`remember`): two lines,
 * what was remembered, then where the person finds it. It is an ordinary
 * change card, so the transcript keeps it and a replayed conversation draws it
 * the same; it shows no page. A list of a request's changes (a stop, a
 * give-up) quotes its first line.
 */

import type { BuilderLocale } from './assist-provider'
import type { ChatToolCall } from '@/application/ports/services/ai-service'

interface RememberPhrases {
  readonly term: (term: string, meaning: string) => string
  readonly bareTerm: (term: string) => string
  readonly rule: (rule: string) => string
  readonly where: string
}

const REMEMBERED: Readonly<Record<BuilderLocale, RememberPhrases>> = {
  en: {
    term: (term, meaning) => `Remembered: “${term}” means ${meaning}.`,
    bareTerm: (term) => `Remembered: “${term}”.`,
    rule: (rule) => `Remembered: ${rule}`,
    where: 'You find it in the Context tab.',
  },
  fr: {
    term: (term, meaning) => `Retenu : « ${term} » veut dire ${meaning}.`,
    bareTerm: (term) => `Retenu : « ${term} ».`,
    rule: (rule) => `Retenu : ${rule}`,
    where: 'Tu le retrouves dans l’onglet Contexte.',
  },
}

const said = (call: ChatToolCall, key: string): string => {
  const value = call.arguments[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The card of a `remember` call that kept a word or a rule, in `locale`;
 * nothing for any other call, or for one that forgot (its card is the general one).
 */
export const rememberedCard = (locale: BuilderLocale, call: ChatToolCall): string | undefined => {
  if (call.name.replace(/^sovrium_/, '') !== 'remember' || call.arguments.forget === true)
    return undefined
  const phrases = REMEMBERED[locale]
  const [term, rule] = [said(call, 'term'), said(call, 'rule')]
  const meaning = said(call, 'meaning').replace(/\.+$/, '')
  const first =
    term !== ''
      ? meaning === ''
        ? phrases.bareTerm(term)
        : phrases.term(term, meaning)
      : rule === ''
        ? undefined
        : phrases.rule(rule)
  return first === undefined ? undefined : `${first}\n${phrases.where}`
}
