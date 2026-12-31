/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AiProviderError, AiTimeoutError } from '@/application/ports/services/ai-service'
import { requestEndWords, type RequestEnd } from './assist-failure-words'
import type { EndpointRefusal } from './assist-provider'
import type { ChosenProvider } from './assist-session-core'

/** How a request whose model call failed words its end. */
const failureWords = (
  error: Extract<RequestEnd, { kind: 'failed' }>['error'],
  locale: 'en' | 'fr',
  provider: ChosenProvider,
  cards: readonly string[] = []
) => requestEndWords({ kind: 'failed', error, provider }, locale, { cards, sent: true })

const ACCOUNT: ChosenProvider = { kind: 'openai', model: 'any-model', apiKey: 'test-key' }
const ONLINE_SERVER: ChosenProvider = {
  kind: 'openai-compatible',
  model: 'any-model',
  apiKey: 'test-key',
  baseUrl: 'https://models.example/v1',
}
const OLLAMA: ChosenProvider = {
  kind: 'ollama',
  model: 'any-model',
  baseUrl: 'http://127.0.0.1:11434',
}
const LOCAL_SERVER: ChosenProvider = {
  kind: 'openai-compatible',
  model: 'any-model',
  apiKey: 'test-key',
  baseUrl: 'http://localhost:1234/v1',
}
const ONLINE = [ACCOUNT, ONLINE_SERVER]
const ON_THIS_COMPUTER = [OLLAMA, LOCAL_SERVER]
const LOCALES = ['en', 'fr'] as const

const refusal = (statusCode: number, message = 'refused', noCredit = false) =>
  new AiProviderError({ statusCode, message, ...(noCredit && { noCredit: true as const }) })

const LATE = new AiTimeoutError({ message: 'late', timeoutMs: 1000 })

/** One failure per cause, and both ways of not answering. */
const FAILURES = [
  refusal(429),
  refusal(503),
  refusal(402, '', true),
  refusal(401),
  refusal(404),
  refusal(400),
  refusal(500),
  refusal(502),
  LATE,
]

/** Every failure, wherever the AI runs, in both languages, before and after a change. */
const EVERY_CASE = FAILURES.flatMap((error) =>
  [...ONLINE, ...ON_THIS_COMPUTER].flatMap((provider) =>
    LOCALES.map((locale) => ({ error, provider, locale }))
  )
)

const CARD = 'Added a due date to Invoices. You see it now.'
const HEAD_END = {
  en: 'Then the AI stopped, so something may be missing. ',
  fr: 'Ensuite, l’IA s’est arrêtée : il manque peut-être quelque chose. ',
} as const

/** Why the request stopped, as a request with one short change says it. */
const reasonOf = ({ error, provider, locale }: (typeof EVERY_CASE)[number]): string =>
  failureWords(error, locale, provider, [CARD]).text.split(HEAD_END[locale])[1] ?? ''

describe('a failed model call: a request that changed nothing', () => {
  test.each([429, 503, 529])('HTTP %d is an AI with too much to do: wait', (status) => {
    const words = failureWords(refusal(status, 'upstream connect error'), 'en', ACCOUNT)
    expect(words.code).toBe('internal')
    expect(words.text).toContain('too busy')
    expect(words.text).toContain('Wait a few minutes')
    expect(failureWords(refusal(status), 'fr', ACCOUNT).text).toContain('Attends quelques minutes')
  })

  test('an account with no credit is said so, whatever the status', () => {
    for (const status of [400, 402, 429]) {
      const words = failureWords(refusal(status, 'refused', true), 'en', ACCOUNT)
      expect(words.code).toBe('internal')
      expect(words.text).toContain('no credit left')
      expect(words.text).not.toContain('Wait')
    }
    expect(failureWords(refusal(402, '', true), 'fr', ACCOUNT).text).toContain('plus de crédit')
  })

  test('the other failures keep their code', () => {
    expect(failureWords(refusal(401), 'en', ACCOUNT).code).toBe('provider-refused-key')
    expect(failureWords(refusal(404), 'en', ACCOUNT).code).toBe('model-missing')
    expect(failureWords(refusal(502), 'en', ACCOUNT).code).toBe('provider-unreachable')
    expect(failureWords(LATE, 'en', OLLAMA).code).toBe('provider-unreachable')
    expect(failureWords(refusal(500), 'en', ACCOUNT).code).toBe('internal')
  })

  test.each([400, 500])('HTTP %d from the provider is never said to be on our side', (status) => {
    for (const provider of [ACCOUNT, OLLAMA]) {
      expect(failureWords(refusal(status), 'en', provider).text).toStartWith(
        'The AI could not answer this time.'
      )
      expect(failureWords(refusal(status), 'fr', provider).text).toStartWith(
        'L’IA n’a pas pu répondre cette fois.'
      )
    }
  })
})

/** What each failure says for `provider`, after the changes `cards` tell. */
const saidBy =
  (provider: ChosenProvider, cards: readonly string[]) =>
  (error: Parameters<typeof failureWords>[0], locale: 'en' | 'fr') =>
    failureWords(error, locale, provider, cards).text

describe('a failed model call: where the AI runs, before and after a change', () => {
  test.each([[[]], [[CARD]]])('an account with a service, cards %j', (cards) => {
    for (const provider of ONLINE) {
      const said = saidBy(provider, cards)
      expect(said(refusal(401), 'en')).toContain('refused access with your key')
      expect(said(refusal(401), 'fr')).toContain('refusé l’accès avec ta clé')
      for (const error of [refusal(502), LATE]) {
        // The connection is not the first thing to doubt: it comes after trying again.
        expect(said(error, 'en')).toMatch(
          /(Try again|Ask only for what is missing)\. If it still does not answer, check your internet connection/
        )
        expect(said(error, 'fr')).toMatch(
          /(Réessaie|Demande seulement ce qui manque)\. Si elle ne répond toujours pas, vérifie ta connexion internet/
        )
      }
      for (const error of FAILURES) {
        expect(said(error, 'en')).not.toMatch(/running|on this computer/i)
        expect(said(error, 'fr')).not.toMatch(/lancée?\b|cet ordinateur/i)
      }
    }
  })

  test.each([[[]], [[CARD]]])('an AI on this computer, cards %j', (cards) => {
    for (const provider of ON_THIS_COMPUTER) {
      const said = saidBy(provider, cards)
      const [start, lance, refused, refuse] =
        provider === OLLAMA
          ? [
              'Start Ollama if it is not running',
              'Lance Ollama s’il n’est pas déjà lancé',
              'signed in to your Ollama account',
              'ton compte Ollama est bien connecté',
            ]
          : [
              'if it is not running',
              'si elle n’est pas déjà lancée',
              'Set it up again in Settings',
              'Configure-la de nouveau dans les Réglages',
            ]
      expect(said(refusal(401), 'en')).toContain(refused)
      expect(said(refusal(403), 'fr')).toContain(refuse)
      for (const error of [refusal(502), LATE]) {
        expect(said(error, 'en')).toContain(start)
        expect(said(error, 'fr')).toContain(lance)
      }
      for (const error of FAILURES) {
        expect(said(error, 'en')).not.toMatch(/internet|\bkey\b/i)
        expect(said(error, 'fr')).not.toMatch(/internet|(?<!\p{L})clé(?!\p{L})/iu)
      }
    }
  })

  test.each([[[]], [[CARD]]])('only Ollama reads "installed", cards %j', (cards) => {
    const ollama = saidBy(OLLAMA, cards)
    expect(ollama(refusal(404), 'en')).toContain('not installed on this computer')
    expect(ollama(refusal(404), 'fr')).toContain('pas installé sur cet ordinateur')
    for (const provider of [...ONLINE, LOCAL_SERVER]) {
      const said = saidBy(provider, cards)
      expect(said(refusal(404), 'en')).toContain('did not find the model set for your AI')
      expect(said(refusal(404), 'fr')).toContain('pas trouvé le modèle réglé pour ton IA')
      for (const error of FAILURES) {
        expect(said(error, 'en')).not.toMatch(/installed|Ollama/i)
        expect(said(error, 'fr')).not.toMatch(/installé|Ollama/i)
      }
    }
  })
})

describe('a failed model call: what no sentence claims', () => {
  test('no promise of a minute, no failure of ours, no rest that was not made', () => {
    for (const { error, provider, locale } of EVERY_CASE) {
      for (const cards of [[], [CARD]]) {
        const { text } = failureWords(error, locale, provider, cards)
        expect(text).not.toMatch(/\b(a|one) minute\b|\bune minute\b/i)
        expect(text).not.toMatch(/our side|notre côté/i)
        expect(text).not.toMatch(/the rest|not made|le reste|pas été fait/i)
      }
    }
  })
})

describe('a failed model call: a request that had changed the app', () => {
  test('says what was done and that it stays, and never asks to send the message again', () => {
    for (const { error, provider, locale } of EVERY_CASE) {
      const { text } = failureWords(error, locale, provider, [CARD])
      expect(text).toStartWith(
        locale === 'en'
          ? `This was done and stays in your app: Added a due date to Invoices. ${HEAD_END.en}`
          : `C’est fait et ça reste dans ton app : Added a due date to Invoices. ${HEAD_END.fr}`
      )
      expect(text).toMatch(/ask only for what is missing|demande seulement ce qui manque/i)
      expect(text).not.toMatch(/send your message|renvoie/i)
    }
  })

  test('says several changes as sentences of their own', () => {
    const { text } = failureWords(refusal(500), 'en', ACCOUNT, [CARD, 'Added the page Clients.'])
    expect(text).toContain(
      'in your app: Added a due date to Invoices. Added the page Clients. Then the AI stopped'
    )
  })

  test('after many changes, stays within 500 characters, names the first and keeps the whole reason', () => {
    const many = Array.from(
      { length: 12 },
      (_, index) => `Added the page number ${index} of things. You see it now.`
    )
    for (const one of EVERY_CASE) {
      const { text } = failureWords(one.error, one.locale, one.provider, many)
      const reason = reasonOf(one)
      expect(reason).not.toBe('')
      expect(text.length).toBeLessThanOrEqual(500)
      expect(text).toContain('Added the page number 0 of things. ')
      expect(text).toEndWith(`${HEAD_END[one.locale]}${reason}`)
      const named = text.match(/Added the page number/g)?.length ?? 0
      expect(text).toContain(
        one.locale === 'en'
          ? `. And ${12 - named} more changes. Then`
          : `. Et ${12 - named} autres changements. Ensuite`
      )
    }
  })

  test('counts a single change left out in the singular', () => {
    const two = ['Added the page Clients.', `Added the page ${'x'.repeat(400)}.`]
    expect(failureWords(refusal(503), 'en', ACCOUNT, two).text).toContain(
      'Added the page Clients. And 1 more change. Then'
    )
    expect(failureWords(refusal(503), 'fr', ACCOUNT, two).text).toContain(
      'Added the page Clients. Et 1 autre changement. Ensuite'
    )
  })

  test('cuts a first change that is too long on its own, and still counts the others', () => {
    for (const one of EVERY_CASE) {
      const alone = failureWords(one.error, one.locale, one.provider, ['x'.repeat(900)]).text
      expect(alone.length).toBeLessThanOrEqual(500)
      expect(alone).toContain('x…. ')
      expect(alone).toEndWith(`${HEAD_END[one.locale]}${reasonOf(one)}`)
      const more = failureWords(one.error, one.locale, one.provider, ['x'.repeat(900), CARD]).text
      expect(more.length).toBeLessThanOrEqual(500)
      expect(more).toMatch(/x…\. (And 1 more change|Et 1 autre changement)\. /)
      expect(more).toEndWith(`${HEAD_END[one.locale]}${reasonOf(one)}`)
    }
  })
})

const refusedBy = (check: Omit<EndpointRefusal, 'kind'>, provider: ChosenProvider): RequestEnd => ({
  kind: 'refused',
  check: { kind: 'refused', ...check },
  provider,
})

/** Every end that is no failed call, with its code and the ending signed for it after a change. */
const OTHER_ENDS = [
  {
    end: { kind: 'no-ai' },
    code: 'no-provider',
    en: 'It can no longer be used for this request. Check your AI in Settings, then ask only for what is missing.',
    fr: 'Elle ne peut plus servir pour cette demande. Vérifie ton IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  {
    end: refusedBy({ code: 'endpoint-untrusted' }, LOCAL_SERVER),
    code: 'endpoint-untrusted',
    en: 'It cannot be trusted: another user of this computer may be running it. Nothing more was sent. Choose another AI in Settings, then ask only for what is missing.',
    fr: 'Elle n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  {
    end: refusedBy({ code: 'endpoint-untrusted', ownerUnnamed: true }, OLLAMA),
    code: 'endpoint-untrusted',
    en: 'An AI on this computer cannot be used on this system yet, so nothing more was sent. Choose another AI in Settings, then ask only for what is missing.',
    fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages, puis demande seulement ce qui manque.',
  },
  {
    end: refusedBy({ code: 'endpoint-untrusted', nameUnverified: true }, LOCAL_SERVER),
    code: 'endpoint-untrusted',
    en: 'Sovrium could not make sure its address reaches only your AI, so nothing more was sent. In Settings, write 127.0.0.1 in that address instead of localhost, then ask only for what is missing.',
    fr: 'Sovrium n’a pas pu s’assurer que son adresse ne mène qu’à ton IA, donc rien de plus n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans cette adresse à la place de localhost, puis demande seulement ce qui manque.',
  },
  {
    end: refusedBy({ code: 'provider-unreachable' }, OLLAMA),
    code: 'provider-unreachable',
    en: 'Start Ollama if it is not running, then ask only for what is missing. If it still does not answer, choose another AI in Settings.',
    fr: 'Lance Ollama s’il n’est pas déjà lancé, puis demande seulement ce qui manque. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
  },
  {
    end: refusedBy({ code: 'provider-unreachable' }, LOCAL_SERVER),
    code: 'provider-unreachable',
    en: 'Start it on this computer if it is not running, then ask only for what is missing. If it still does not answer, choose another AI in Settings.',
    fr: 'Lance-la sur cet ordinateur si elle n’est pas déjà lancée, puis demande seulement ce qui manque. Si elle ne répond toujours pas, choisis une autre IA dans les Réglages.',
  },
] as const satisfies readonly {
  readonly end: RequestEnd
  readonly code: string
  readonly en: string
  readonly fr: string
}[]

describe('a request that ends with no AI, or on an AI its check refused', () => {
  test('after a change: what was done, then the signed ending, never the message again', () => {
    for (const { end, code, ...endings } of OTHER_ENDS) {
      for (const locale of LOCALES) {
        const words = requestEndWords(end, locale, { cards: [CARD], sent: true })
        const head =
          locale === 'en'
            ? 'This was done and stays in your app: Added a due date to Invoices. '
            : 'C’est fait et ça reste dans ton app : Added a due date to Invoices. '
        expect(words).toEqual({ code, text: `${head}${HEAD_END[locale]}${endings[locale]}` })
        expect(words.text).toMatch(/ask only for what is missing|demande seulement ce qui manque/)
        expect(words.text).not.toMatch(/send your message|(?:renvoie|envoie) ton message/i)
        // Something was sent before the change: only "nothing more" is true.
        expect(words.text).not.toMatch(/nothing was sent|rien n’a été envoyé/i)
      }
    }
  })

  test('after a change too long to say whole, the ending is kept, within 500 characters', () => {
    for (const { end, ...endings } of OTHER_ENDS) {
      for (const locale of LOCALES) {
        const { text } = requestEndWords(end, locale, {
          cards: ['x'.repeat(900), CARD],
          sent: true,
        })
        expect(text.length).toBeLessThanOrEqual(500)
        expect(text).toEndWith(`${HEAD_END[locale]}${endings[locale]}`)
      }
    }
  })

  test('having changed nothing: today’s words, with no change named', () => {
    for (const { end, code } of OTHER_ENDS) {
      for (const locale of LOCALES) {
        const words = requestEndWords(end, locale, { cards: [], sent: false })
        expect(words.code).toBe(code)
        expect(words.text).not.toMatch(/was done|C’est fait|what is missing|ce qui manque/)
      }
    }
    expect(requestEndWords({ kind: 'no-ai' }, 'en', { cards: [], sent: false }).text).toBe(
      'Choose an AI first, in Settings, then send your message again.'
    )
  })
})

/** The three refusals of an AI on this computer, as a request that changed nothing says them. */
const REFUSALS = [
  {
    end: refusedBy({ code: 'endpoint-untrusted' }, LOCAL_SERVER),
    unsent: {
      en: 'The AI on this computer cannot be trusted: another user of this computer may be running it. Nothing was sent. Choose another AI in Settings.',
      fr: 'L’IA de cet ordinateur n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
    sent: {
      en: 'The AI on this computer cannot be trusted: another user of this computer may be running it. Nothing more was sent. Choose another AI in Settings.',
      fr: 'L’IA de cet ordinateur n’est pas sûre : un autre utilisateur de cet ordinateur l’a peut-être lancée. Rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
  },
  {
    end: refusedBy({ code: 'endpoint-untrusted', ownerUnnamed: true }, OLLAMA),
    unsent: {
      en: 'An AI on this computer cannot be used on this system yet, so nothing was sent. Choose another AI in Settings.',
      fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
    sent: {
      en: 'An AI on this computer cannot be used on this system yet, so nothing more was sent. Choose another AI in Settings.',
      fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien de plus n’a été envoyé. Choisis une autre IA dans les Réglages.',
    },
  },
  {
    end: refusedBy({ code: 'endpoint-untrusted', nameUnverified: true }, LOCAL_SERVER),
    unsent: {
      en: 'Sovrium could not make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1 in its address instead of localhost.',
      fr: 'Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost.',
    },
    sent: {
      en: 'Sovrium could not make sure this address reaches only your AI, so nothing more was sent. In Settings, write 127.0.0.1 in its address instead of localhost.',
      fr: 'Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien de plus n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost.',
    },
  },
] as const

describe('an AI refused for a request that changed nothing', () => {
  test('"nothing was sent" is said only when no AI received the request', () => {
    for (const { end, unsent, sent } of REFUSALS) {
      for (const locale of LOCALES) {
        const code = 'endpoint-untrusted'
        expect(requestEndWords(end, locale, { cards: [], sent: false })).toEqual({
          code,
          text: unsent[locale],
        })
        expect(requestEndWords(end, locale, { cards: [], sent: true })).toEqual({
          code,
          text: sent[locale],
        })
      }
    }
  })
})

describe('a request Sovrium itself could not go on with', () => {
  test.each([
    [
      'en',
      'Sovrium stopped working on your request. Send it again.',
      'Sovrium stopped working on your request. What was done stays in your app, but something may be missing: ask only for what is missing.',
    ],
    [
      'fr',
      'Sovrium n’a pas pu aller au bout de ta demande. Envoie-la de nouveau.',
      'Sovrium n’a pas pu aller au bout de ta demande. Ce qui a été fait reste dans ton app, mais il manque peut-être quelque chose : demande seulement ce qui manque.',
    ],
  ] as const)('never blames the AI, before and after a change (%s)', (locale, before, after) => {
    const end = { kind: 'own-failure' } as const
    for (const sent of [false, true]) {
      expect(requestEndWords(end, locale, { cards: [], sent })).toEqual({
        code: 'internal',
        text: before,
      })
      expect(requestEndWords(end, locale, { cards: [CARD], sent })).toEqual({
        code: 'internal',
        text: after,
      })
    }
  })
})
