/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every way a request ends on an error, said to the person in their language:
 * what stopped it and what to do about it. In French the person is "tu". All of
 * them take their words from `requestEndWords`, given the request's change
 * cards, so none can ask for a change twice.
 *
 * A failure of Sovrium itself has words of its own (`own-failure`), which name
 * no AI: it did nothing wrong, and may not have been asked.
 *
 * A request that had already changed the app says first what was done and that
 * it stays, then that something may be missing: the builder cannot know whether
 * anything was left to make. It never asks to send the message again, since a
 * second send would make the same change twice, but to ask for what is missing.
 *
 * No sentence promises how long a wait lasts, and none calls a failed model
 * call Sovrium's own failure.
 */

import {
  errorWords,
  refusalWords,
  runsOnOf,
  untrustedWhy,
  type BuilderErrorWords,
  type RunsOn,
  type Words,
} from './assist-error-words'
import { firstSentence } from './assist-give-up-words'
import type { BuilderLocale, EndpointRefusal } from './assist-provider'
import type { ChosenProvider } from './assist-session-core'
import type { AiProviderFailure } from '@/application/ports/services/ai-service'

/**
 * How a request ends on an error: Sovrium itself could not go on, no AI may be
 * used for it any more, the check of an AI refused it, or a call to that AI
 * failed.
 */
export type RequestEnd = { readonly kind: 'own-failure' } | AiEnd

/** An end the AI is the cause of. */
type AiEnd =
  | { readonly kind: 'no-ai' }
  | {
      readonly kind: 'refused'
      readonly check: EndpointRefusal
      readonly provider: ChosenProvider
    }
  | {
      readonly kind: 'failed'
      readonly error: AiProviderFailure
      readonly provider: ChosenProvider
    }

/** What stopped a request, as the person can act on it. */
type Cause =
  | 'busy'
  | 'no-credit'
  | 'unreachable'
  | 'refused-key'
  | 'model-missing'
  | 'internal'
  | 'no-ai'
  | 'another-user'
  | 'owner-unnamed'
  | 'name-unverified'

/** The channel's code for each cause: causes the person can tell apart may share one. */
const CODES: Readonly<Record<Cause, BuilderErrorWords['code']>> = {
  busy: 'internal',
  'no-credit': 'internal',
  unreachable: 'provider-unreachable',
  'refused-key': 'provider-refused-key',
  'model-missing': 'model-missing',
  internal: 'internal',
  'no-ai': 'no-provider',
  'another-user': 'endpoint-untrusted',
  'owner-unnamed': 'endpoint-untrusted',
  'name-unverified': 'endpoint-untrusted',
}

/** The statuses that name a cause: 429, 503 and 529 are too much to do, or a limit reached for now. */
const CAUSE_OF_STATUS: Readonly<Record<number, Cause>> = {
  401: 'refused-key',
  403: 'refused-key',
  404: 'model-missing',
  429: 'busy',
  503: 'busy',
  529: 'busy',
}

/** Credit first: a provider may say an empty account with the status of a limit. */
const causeOfFailure = (error: AiProviderFailure): Cause => {
  if (error._tag !== 'AiProviderError') return 'unreachable'
  if (error.noCredit === true) return 'no-credit'
  const { statusCode, message } = error
  const named = CAUSE_OF_STATUS[statusCode]
  if (named !== undefined) return named
  const unanswered =
    statusCode === 502 || (statusCode >= 500 && /request failed|timed out|connect/i.test(message))
  return unanswered ? 'unreachable' : 'internal'
}

const causeOfRefusal = (check: EndpointRefusal): Cause =>
  check.code === 'provider-unreachable' ? 'unreachable' : untrustedWhy(check)

const causeOf = (end: AiEnd): Cause => {
  if (end.kind === 'no-ai') return 'no-ai'
  return end.kind === 'refused' ? causeOfRefusal(end.check) : causeOfFailure(end.error)
}

/**
 * The causes the channel says with `internal`, for a request that changed
 * nothing. `errorWords('internal')` is not used here: it says Sovrium itself failed.
 */
const OWN_WORDS: Readonly<Partial<Record<Cause, Words>>> = {
  busy: {
    en: 'The AI is too busy to answer, or you have reached your usage limit for now. Wait a few minutes, then send your message again. If it still does not answer, wait until tomorrow or choose another AI in Settings.',
    fr: 'L’IA est trop sollicitée pour répondre, ou tu as atteint ta limite d’utilisation pour l’instant. Attends quelques minutes, puis renvoie ton message. Si elle ne répond toujours pas, attends demain ou choisis une autre IA dans les Réglages.',
  },
  'no-credit': {
    en: 'Your account with this AI has no credit left, or has reached its spending limit. Add credit or raise the limit on the service’s website, or choose another AI in Settings, then send your message again.',
    fr: 'Ton compte chez cette IA n’a plus de crédit, ou a atteint son plafond de dépenses. Ajoute du crédit ou relève ce plafond sur le site du service, ou choisis une autre IA dans les Réglages, puis renvoie ton message.',
  },
  internal: {
    en: 'The AI could not answer this time. Send your message again. If it still does not answer, choose another AI in Settings.',
    fr: 'L’IA n’a pas pu répondre cette fois. Renvoie ton message. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
  },
}

/** The causes whose words depend on where the AI runs. */
type PlacedCause = 'unreachable' | 'refused-key' | 'model-missing'

const NOT_FOUND_AFTER_CHANGE: Words = {
  en: 'Sovrium did not find the model set for your AI. Set your AI up again in Settings, or choose another one there, then ask only for what is missing.',
  fr: 'Sovrium n’a pas trouvé le modèle réglé pour ton IA. Configure de nouveau ton IA dans les Réglages, ou choisis-en une autre, puis demande seulement ce qui manque.',
}

/** Why a request stopped after it changed the app, and what to do about it. */
const REASONS_AFTER_CHANGE: Readonly<Record<Exclude<Cause, PlacedCause>, Words>> &
  Readonly<Record<PlacedCause, Readonly<Record<RunsOn, Words>>>> = {
  busy: {
    en: 'It is too busy to answer, or you have reached your usage limit for now. Wait a few minutes, then ask only for what is missing. If it still does not answer, wait until tomorrow or choose another AI in Settings.',
    fr: 'Elle est trop sollicitée pour répondre, ou tu as atteint ta limite d’utilisation pour l’instant. Attends quelques minutes, puis demande seulement ce qui manque. Si elle ne répond toujours pas, attends demain ou choisis une autre IA dans les Réglages.',
  },
  'no-credit': {
    en: 'Your account with this AI has no credit left, or has reached its spending limit. Add credit or raise the limit on the service’s website, or choose another AI in Settings, then ask only for what is missing.',
    fr: 'Ton compte chez cette IA n’a plus de crédit, ou a atteint son plafond de dépenses. Ajoute du crédit ou relève ce plafond sur le site du service, ou choisis une autre IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  unreachable: {
    ollama: {
      en: 'Start Ollama if it is not running, then ask only for what is missing. If it still does not answer, choose another AI in Settings.',
      fr: 'Lance Ollama s’il n’est pas déjà lancé, puis demande seulement ce qui manque. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
    },
    'this-computer': {
      en: 'Start it on this computer if it is not running, then ask only for what is missing. If it still does not answer, choose another AI in Settings.',
      fr: 'Lance-la sur cet ordinateur si elle n’est pas déjà lancée, puis demande seulement ce qui manque. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
    },
    account: {
      en: 'Ask only for what is missing. If it still does not answer, check your internet connection or choose another AI in Settings.',
      fr: 'Demande seulement ce qui manque. Si elle ne répond toujours pas, vérifie ta connexion internet ou choisis une autre IA dans les Réglages.',
    },
  },
  'refused-key': {
    ollama: {
      en: 'Ollama refused to go on. Check that you are signed in to your Ollama account, or choose another AI in Settings, then ask only for what is missing.',
      fr: 'Ollama a refusé de continuer. Vérifie que ton compte Ollama est bien connecté, ou choisis une autre IA dans les Réglages, puis demande seulement ce qui manque.',
    },
    'this-computer': {
      en: 'It refused to go on. Set it up again in Settings, or choose another AI there, then ask only for what is missing.',
      fr: 'Elle a refusé de continuer. Configure-la de nouveau dans les Réglages, ou choisis-y une autre IA, puis demande seulement ce qui manque.',
    },
    account: {
      en: 'It refused access with your key. Enter it again in Settings, or choose another AI there, then ask only for what is missing.',
      fr: 'Elle a refusé l’accès avec ta clé. Saisis-la de nouveau dans les Réglages, ou choisis-y une autre IA, puis demande seulement ce qui manque.',
    },
  },
  'model-missing': {
    ollama: {
      en: 'The chosen model is not installed on this computer. Choose another one in Settings, then ask only for what is missing.',
      fr: 'Le modèle choisi n’est pas installé sur cet ordinateur. Choisis-en un autre dans les Réglages, puis demande seulement ce qui manque.',
    },
    'this-computer': NOT_FOUND_AFTER_CHANGE,
    account: NOT_FOUND_AFTER_CHANGE,
  },
  internal: {
    en: 'Ask only for what is missing. If it still does not answer, choose another AI in Settings.',
    fr: 'Demande seulement ce qui manque. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
  },
  'no-ai': {
    en: 'It can no longer be used for this request. Check your AI in Settings, then ask only for what is missing.',
    fr: 'Elle ne peut plus servir pour cette demande. Vérifie ton IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  'another-user': {
    en: 'It cannot be trusted: another user of this computer may be running it. Nothing more was sent. Choose another AI in Settings, then ask only for what is missing.',
    fr: 'Elle n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  'owner-unnamed': {
    en: 'An AI on this computer cannot be used on this system yet, so nothing more was sent. Choose another AI in Settings, then ask only for what is missing.',
    fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  'name-unverified': {
    en: 'Sovrium could not make sure its address reaches only your AI, so nothing more was sent. In Settings, write 127.0.0.1 in that address instead of localhost, then ask only for what is missing.',
    fr: 'Sovrium n’a pas pu s’assurer que son adresse ne mène qu’à ton IA, donc rien de plus n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans cette adresse à la place de localhost, puis demande seulement ce qui manque.',
  },
}

/** A request Sovrium itself could not go on with: these words are the window's own when the builder ends. */
const OWN_FAILURE: Readonly<Record<'unchanged' | 'changed', Words>> = {
  unchanged: {
    en: 'Sovrium stopped working on your request. Send it again.',
    fr: 'Sovrium n’a pas pu aller au bout de ta demande. Envoie-la de nouveau.',
  },
  changed: {
    en: 'Sovrium stopped working on your request. What was done stays in your app, but something may be missing: ask only for what is missing.',
    fr: 'Sovrium n’a pas pu aller au bout de ta demande. Ce qui a été fait reste dans ton app, mais il manque peut-être quelque chose : demande seulement ce qui manque.',
  },
}

/** What a request did before it stopped, and how many changes a shortened list leaves out. */
const DONE: Readonly<
  Record<
    BuilderLocale,
    { readonly head: (list: string) => string; readonly more: (count: number) => string }
  >
> = {
  en: {
    head: (list) =>
      `This was done and stays in your app: ${list}. Then the AI stopped, so something may be missing.`,
    more: (count) => (count === 1 ? 'And 1 more change' : `And ${String(count)} more changes`),
  },
  fr: {
    head: (list) =>
      `C’est fait et ça reste dans ton app : ${list}. Ensuite, l’IA s’est arrêtée : il manque peut-être quelque chose.`,
    more: (count) =>
      count === 1 ? 'Et 1 autre changement' : `Et ${String(count)} autres changements`,
  },
}

/** The most characters an error frame's text holds. */
const ERROR_TEXT_LIMIT = 500

/**
 * What was done, then why the request stopped, within the frame's limit: the
 * list drops its last changes and closes on their count, never the reason. A
 * first change too long on its own is cut.
 */
const afterChangeWords = (
  locale: BuilderLocale,
  reason: string,
  done: readonly string[]
): string => {
  const { head, more } = DONE[locale]
  const textOf = (kept: readonly string[]): string => {
    const left = done.length - kept.length
    return `${head((left === 0 ? kept : [...kept, more(left)]).join('. '))} ${reason}`
  }
  const fitting = done
    .map((_, dropped) => textOf(done.slice(0, done.length - dropped)))
    .find((text) => text.length <= ERROR_TEXT_LIMIT)
  if (fitting !== undefined) return fitting
  const room = ERROR_TEXT_LIMIT - textOf(['']).length - 1
  return textOf([`${(done[0] ?? '').slice(0, room).trimEnd()}…`])
}

/** Why a request stopped after it changed the app, for an AI that runs where `provider` does. */
const reasonAfterChange = (cause: Cause, provider: ChosenProvider | undefined): Words =>
  cause === 'unreachable' || cause === 'refused-key' || cause === 'model-missing'
    ? REASONS_AFTER_CHANGE[cause][runsOnOf(provider)]
    : REASONS_AFTER_CHANGE[cause]

/** The words of a request that ends having changed nothing. */
const nothingDoneWords = (end: AiEnd, locale: BuilderLocale, sent: boolean): BuilderErrorWords => {
  if (end.kind === 'no-ai') return errorWords('no-provider', locale)
  if (end.kind === 'refused') return refusalWords(end.check, locale, end.provider, sent)
  const cause = causeOf(end)
  const own = OWN_WORDS[cause]
  return own === undefined
    ? errorWords(CODES[cause], locale, end.provider)
    : { code: CODES[cause], text: own[locale] }
}

/** What had already happened of a request when it ended. */
export interface RequestSoFar {
  /** The change cards that request already made, never those of an earlier one. */
  readonly cards: readonly string[]
  /** Whether an AI already received it: "nothing was sent" is never said of it then. */
  readonly sent: boolean
}

/** The one place that words a request ending on an error. */
export const requestEndWords = (
  end: RequestEnd,
  locale: BuilderLocale,
  { cards, sent }: RequestSoFar
): BuilderErrorWords => {
  const done = cards.map(firstSentence).filter((sentence) => sentence !== '')
  if (end.kind === 'own-failure') {
    const words = OWN_FAILURE[done.length === 0 ? 'unchanged' : 'changed']
    return { code: 'internal', text: words[locale] }
  }
  if (done.length === 0) return nothingDoneWords(end, locale, sent)
  const cause = causeOf(end)
  const provider = end.kind === 'no-ai' ? undefined : end.provider
  return {
    code: CODES[cause],
    text: afterChangeWords(locale, reasonAfterChange(cause, provider)[locale], done),
  }
}
