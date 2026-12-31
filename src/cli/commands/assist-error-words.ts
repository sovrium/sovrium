/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of each error code of the builder's channel, in the person's
 * language: for a choice of AI, for `--check` and for a request that changed
 * nothing. In French the person is "tu". How a request words its end, after a
 * change included, is `assist-failure-words.ts`.
 */

import { localEndpointOf, type BuilderLocale, type EndpointRefusal } from './assist-provider'
import type { ChosenProvider } from './assist-session-core'

/** An error frame's code and words. */
export interface BuilderErrorWords {
  readonly code:
    | 'no-provider'
    | 'provider-unreachable'
    | 'provider-refused-key'
    | 'model-missing'
    | 'endpoint-untrusted'
    | 'consent-expired'
    | 'internal'
  readonly text: string
}

/** One sentence, in each language. */
export type Words = Readonly<Record<BuilderLocale, string>>

/** Where an AI runs, as the person can act on it: Ollama or another server on this computer, or a service they have an account with. */
export type RunsOn = 'ollama' | 'this-computer' | 'account'

/** Where the chosen AI runs. */
export const runsOnOf = (provider: ChosenProvider | undefined): RunsOn => {
  if (provider === undefined || localEndpointOf(provider) === undefined) return 'account'
  return provider.kind === 'ollama' ? 'ollama' : 'this-computer'
}

/** The codes whose words depend on where the AI runs. */
type PlacedCode = 'provider-unreachable' | 'provider-refused-key' | 'model-missing'

const WORDS: Readonly<
  Record<Exclude<BuilderErrorWords['code'], PlacedCode | 'endpoint-untrusted'>, Words>
> = {
  'no-provider': {
    en: 'Choose an AI first, in Settings, then send your message again.',
    fr: 'Choisis d’abord une IA, dans les Réglages, puis renvoie ton message.',
  },
  'consent-expired': {
    en: 'That question is no longer open, so this yes did nothing. Ask again if you still want it.',
    fr: 'Cette question n’est plus ouverte : ce oui n’a rien fait. Redemande si tu le veux encore.',
  },
  internal: {
    en: 'Something went wrong on our side. Try again.',
    fr: 'Un problème est survenu de notre côté. Réessaie.',
  },
}

/**
 * Why an AI on this computer may not be trusted: another user may be running
 * it, the owner of its port cannot be named on this system (no other user was
 * seen), or a name in `https` may reach a loopback address the person's server
 * does not hold.
 */
type Untrusted = 'another-user' | 'owner-unnamed' | 'name-unverified'

/** `unsent` when no AI received the request, `sent` when an earlier call already did. */
const UNTRUSTED_WORDS: Readonly<Record<Untrusted, Readonly<Record<'unsent' | 'sent', Words>>>> = {
  'another-user': {
    unsent: {
      en: 'The AI on this computer cannot be trusted: another user of this computer may be running it. Nothing was sent. Choose another AI in Settings.',
      fr: 'L’IA de cet ordinateur n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
    sent: {
      en: 'The AI on this computer cannot be trusted: another user of this computer may be running it. Nothing more was sent. Choose another AI in Settings.',
      fr: 'L’IA de cet ordinateur n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
  },
  'owner-unnamed': {
    unsent: {
      en: 'An AI on this computer cannot be used on this system yet, so nothing was sent. Choose another AI in Settings.',
      fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
    sent: {
      en: 'An AI on this computer cannot be used on this system yet, so nothing more was sent. Choose another AI in Settings.',
      fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
  },
  'name-unverified': {
    unsent: {
      en: 'Sovrium could not make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1 in its address instead of localhost.',
      fr: 'Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost.',
    },
    sent: {
      en: 'Sovrium could not make sure this address reaches only your AI, so nothing more was sent. In Settings, write 127.0.0.1 in its address instead of localhost.',
      fr: 'Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien de plus n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost.',
    },
  },
}

/** Why the refused check does not trust it. */
export const untrustedWhy = (check: EndpointRefusal): Untrusted => {
  if (check.nameUnverified === true) return 'name-unverified'
  return check.ownerUnnamed === true ? 'owner-unnamed' : 'another-user'
}

/** Anywhere but Ollama, a model that is not found can also be a wrong address. */
const NOT_FOUND: Words = {
  en: 'Sovrium did not find the model set for your AI. Set your AI up again in Settings, or choose another one there, then send your message.',
  fr: 'Sovrium n’a pas trouvé le modèle réglé pour ton IA. Configure de nouveau ton IA dans les Réglages, ou choisis-en une autre, puis envoie ton message.',
}

/**
 * They answer a choice of AI and `--check` too, where there may be no earlier
 * message: none asks to send one again.
 */
const PLACED_WORDS: Readonly<Record<PlacedCode, Readonly<Record<RunsOn, Words>>>> = {
  'provider-unreachable': {
    ollama: {
      en: 'The AI on this computer (Ollama) is not answering. Start Ollama if it is not running, then send your message. If it still does not answer, choose another AI in Settings.',
      fr: 'L’IA de cet ordinateur (Ollama) ne répond pas. Lance Ollama s’il n’est pas déjà lancé, puis envoie ton message. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
    },
    'this-computer': {
      en: 'The AI on this computer is not answering. Start it if it is not running, then send your message. If it still does not answer, choose another AI in Settings.',
      fr: 'L’IA de cet ordinateur ne répond pas. Lance-la si elle n’est pas déjà lancée, puis envoie ton message. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
    },
    account: {
      en: 'The AI is not answering. Try again. If it still does not answer, check your internet connection or choose another AI in Settings.',
      fr: 'L’IA ne répond pas. Réessaie. Si elle ne répond toujours pas, vérifie ta connexion internet ou choisis une autre IA dans les Réglages.',
    },
  },
  'provider-refused-key': {
    ollama: {
      en: 'Ollama refused your request. Check that you are signed in to your Ollama account, or choose another AI in Settings, then send your message.',
      fr: 'Ollama a refusé ta demande. Vérifie que ton compte Ollama est bien connecté, ou choisis une autre IA dans les Réglages, puis envoie ton message.',
    },
    'this-computer': {
      en: 'The AI on this computer refused your request. Set it up again in Settings, or choose another AI there, then send your message.',
      fr: 'L’IA de cet ordinateur a refusé ta demande. Configure-la de nouveau dans les Réglages, ou choisis-y une autre IA, puis envoie ton message.',
    },
    account: {
      en: 'The AI refused access with your key. Enter it again in Settings, or choose another AI there, then send your message.',
      fr: 'L’IA a refusé l’accès avec ta clé. Saisis-la de nouveau dans les Réglages, ou choisis-y une autre IA, puis envoie ton message.',
    },
  },
  'model-missing': {
    ollama: {
      en: 'The chosen model is not installed on this computer. Choose another one in Settings, then send your message.',
      fr: 'Le modèle choisi n’est pas installé sur cet ordinateur. Choisis-en un autre dans les Réglages, puis envoie ton message.',
    },
    'this-computer': NOT_FOUND,
    account: NOT_FOUND,
  },
}

/** The sentence of an error code, for an AI that runs where `provider` does. */
const sentenceOf = (
  code: BuilderErrorWords['code'],
  provider: ChosenProvider | undefined
): Words => {
  if (
    code === 'provider-unreachable' ||
    code === 'provider-refused-key' ||
    code === 'model-missing'
  )
    return PLACED_WORDS[code][runsOnOf(provider)]
  return code === 'endpoint-untrusted' ? UNTRUSTED_WORDS['another-user'].unsent : WORDS[code]
}

/**
 * The words of an error code, in the person's language. `provider` is the AI
 * it is about: one on this computer and an account with a service are not put
 * right the same way.
 */
export const errorWords = (
  code: BuilderErrorWords['code'],
  locale: BuilderLocale,
  provider?: ChosenProvider | undefined
): BuilderErrorWords => ({ code, text: sentenceOf(code, provider)[locale] })

/**
 * The words of a refused check, in the person's language. `sent` when an AI
 * already received the request: then only "nothing more was sent" is true.
 */
export const refusalWords = (
  check: EndpointRefusal,
  locale: BuilderLocale,
  provider?: ChosenProvider | undefined,
  sent = false
): BuilderErrorWords =>
  check.code === 'endpoint-untrusted'
    ? {
        code: check.code,
        text: UNTRUSTED_WORDS[untrustedWhy(check)][sent ? 'sent' : 'unsent'][locale],
      }
    : errorWords(check.code, locale, provider)
