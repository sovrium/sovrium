/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import {
  isType,
  makeStudio as makeSharedStudio,
  startBuilder,
  studioConfigText,
  type Builder,
  type Frame,
  type Studio,
} from '@/specs/helpers/builder-process'
import {
  returnedToolCalls,
  signatureContent,
  startSignedToolCallProvider,
  startStrictSigningProvider,
  type SigningTurn,
} from '@/specs/helpers/signed-tool-call-provider'
import type { WireRefusal } from '@/specs/helpers/chat-completions-provider'

/**
 * E2E Tests for the builder's requests ending (`sovrium assist --apps <list> --app <id>`)
 *
 * Source: docs/user-stories/as-developer/cli/commands/assist-requests-end.md
 * US: US-CLI-COMMANDS-ASSIST-REQUESTS-END
 * Contract: src/domain/models/api/config/builder-channel.ts (the frames, frozen)
 *
 * Each spec plays the desktop app's part for one window: it spawns the builder,
 * sends `hello`, chooses the scripted local model of `fake-llm-server.ts`, sends
 * one request, and reads how that request ends. The app is a two-person design
 * studio's clients and invoices, where people sign in.
 *
 * Every fixture decodes clean with `sovrium validate`.
 */

test.use({ serverMode: 'inprocess' })

const LOCAL_MODEL = 'ministral-3:8b'
const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'

/** Atelier Lune: its clients and its invoices, for people who sign in. */
const STUDIO_YAML = `# Atelier Lune: the clients and invoices of a two-person design studio.
name: atelier
displayName: Atelier Lune
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Reference }
          - { field: amount, label: Amount }
`

/** The blank app `sovrium init` writes: nothing tracked yet, and people sign in. */
const BLANK_WITH_SIGN_IN_YAML = `name: atelier
description: A Sovrium application
auth:
  strategies:
    - type: emailAndPassword
`

/** The studio's folder, its list file and a transcript folder outside it. */
async function makeStudio(): Promise<Studio> {
  const studio = await makeSharedStudio()
  await writeFile(join(studio.folder, 'app.yaml'), STUDIO_YAML, 'utf-8')
  return studio
}

const configText = studioConfigText

/** `hello` in the window's language, then `ready`. */
async function helloAndReady(
  builder: Builder,
  studio: Studio,
  locale: 'en' | 'fr' = 'en'
): Promise<Frame> {
  builder.send({ type: 'hello', locale, transcriptDir: studio.transcriptDir })
  return builder.waitFor('ready', isType('ready'))
}

/** Choose the local model served by `fake`. */
function chooseLocal(builder: Builder, fake: FakeLlmServer): void {
  builder.send({
    type: 'provider',
    provider: { kind: 'ollama', baseUrl: fake.ollamaUrl, model: LOCAL_MODEL },
  })
}

/** A scripted local model with the studio's model installed. */
function localModel(
  script: Parameters<typeof startFakeLlmServer>[0]['script']
): Promise<FakeLlmServer> {
  return startFakeLlmServer({ script, ollama: { installed: [{ name: LOCAL_MODEL }] } })
}

const isDone = (turnId: string) => (frame: Frame) =>
  frame.type === 'done' && frame.turnId === turnId

/** Gemini, when more people ask it than it can serve. */
const GEMINI_OVERLOADED: WireRefusal = {
  status: 503,
  body: [
    {
      error: {
        code: 503,
        message:
          'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
        status: 'UNAVAILABLE',
      },
    },
  ],
}

/** Claude, when an account asks more than its limit for the minute. */
const CLAUDE_RATE_LIMITED: WireRefusal = {
  status: 429,
  body: {
    error: {
      code: 'rate_limit_error',
      message: 'This request would exceed your organization’s rate limit. Please try again later.',
      type: 'rate_limit_error',
      param: null,
    },
  },
}

/** Claude, when the account has no credit: the status says it. */
const CLAUDE_NO_CREDIT: WireRefusal = {
  status: 402,
  body: {
    error: {
      code: 'billing_error',
      message:
        'Your credit balance is too low to access the Claude API. Please go to Plans & Billing to upgrade or purchase credits.',
      type: 'billing_error',
      param: null,
    },
  },
}

/** OpenAI, when the account has no credit: a 429 like a busy one, said only by its code, far into the body. */
const OPENAI_NO_CREDIT: WireRefusal = {
  status: 429,
  body: {
    error: {
      message:
        'You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: https://platform.openai.com/docs/guides/error-codes/api-errors.',
      type: 'insufficient_quota',
      param: null,
      code: 'insufficient_quota',
    },
  },
}

/** A model server on this computer that was started with a key of its own. */
const LOCAL_SERVER_REFUSED: WireRefusal = {
  status: 401,
  body: { error: { code: 401, message: 'Invalid API Key', type: 'authentication_error' } },
}

/** The same server, asked for a model it does not serve, or at an address that is not its own. */
const LOCAL_SERVER_NOT_FOUND: WireRefusal = {
  status: 404,
  body: {
    error: {
      message: 'The model `gemini-3.8-flash` does not exist.',
      type: 'NotFoundError',
      param: null,
      code: 404,
    },
  },
}

const isError = (frame: Frame): boolean => frame.type === 'error' && frame.turnId === TURN

/** One window on the studio, on the person's own account with a provider playing `turns`. */
async function onOwnAccount(
  turns: readonly [SigningTurn, ...SigningTurn[]],
  locale: 'en' | 'fr',
  run: (builder: Builder, studio: Studio) => Promise<void>
): Promise<void> {
  const studio = await makeStudio()
  const provider = await startStrictSigningProvider({ model: 'gemini-3.8-flash', turns })
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio, locale)
    builder.send({
      type: 'provider',
      provider: {
        kind: 'openai-compatible',
        model: 'gemini-3.8-flash',
        apiKey: 'studio-account-key',
        baseUrl: provider.baseUrl,
      },
    })
    await run(builder, studio)
  } finally {
    await builder.close()
    await provider.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** The error a request ends on, asked of a provider that only answers `refusal`. */
async function errorAfter(
  refusal: WireRefusal,
  locale: 'en' | 'fr',
  request: string
): Promise<{ readonly code: string; readonly words: string }> {
  let error: Frame | undefined
  await onOwnAccount([refusal], locale, async (builder) => {
    builder.send({ type: 'message', id: TURN, text: request })
    error = await builder.waitFor('the error', isError)
  })
  return { code: String(error?.code), words: String(error?.text) }
}

/** The words of that error. */
const wordsAfter = async (
  refusal: WireRefusal,
  locale: 'en' | 'fr',
  request: string
): Promise<string> => (await errorAfter(refusal, locale, request)).words

/**
 * A request that made one change and was then cut short: its end quotes the
 * change's own card, says it stays and names the cause, with no invitation to
 * send the message again. Something may be missing: the builder cannot know, so
 * it never says that the rest was not made.
 */
async function expectChangeToldAtTheEnd(builder: Builder, change: RegExp): Promise<void> {
  const end = await builder.waitFor(
    'the end of the request',
    (frame) => isDone(TURN)(frame) || isError(frame)
  )
  const cards = builder.frames().filter(isType('change'))
  expect(cards).toHaveLength(1)
  const made = (String(cards[0]?.text).split(/(?<=[.!?])\s+/)[0] ?? '').replace(/\.$/, '')
  expect(made).toMatch(change)
  const words = String(end.text ?? '')
  expect(words).not.toMatch(/send your message again/i)
  expect(end.type).toBe('error')
  expect(words).toContain(made)
  expect(words).toMatch(/stays|kept/i)
  expect(words).toMatch(/overloaded|busy/i)
  expect(words).not.toMatch(/\bthe rest\b|\bnot made\b/i)
  expect(words).toMatch(/\b(?:may|might) be missing\b/i)
}

/** CLI-ASSIST-093. */
async function expectBusyProviderNamed(): Promise<void> {
  // GIVEN: the person's own account, with a provider that has too much to do
  // WHEN: they send a request
  const overloaded = await wordsAfter(GEMINI_OVERLOADED, 'en', 'Add a due date to invoices')

  // THEN: it ends naming that cause, saying to wait and offering another AI
  expect(overloaded).toMatch(/overloaded|busy/i)
  expect(overloaded).toMatch(/wait/i)
  expect(overloaded).toMatch(/another AI/i)
  // AND: it does not promise that a minute is enough: a limit can last a day or a month
  expect(overloaded).not.toMatch(/\b(?:a|one) minute\b/i)
  expect(overloaded).not.toMatch(/our side/i)

  // AND: a limit reached for now is said the same way, in French to a French window
  const limited = await wordsAfter(
    CLAUDE_RATE_LIMITED,
    'fr',
    'Ajoute une date d’échéance aux factures'
  )
  expect(limited).toMatch(/limite/i)
  expect(limited).toMatch(/attends|patiente/i)
  expect(limited).toMatch(/autre IA/i)
  expect(limited).not.toMatch(/\bune minute\b/i)
  expect(limited).not.toMatch(/notre côté/i)

  // AND: neither sends the person to a payment page
  expect(`${overloaded} ${limited}`).not.toMatch(/credit|crédit/i)
}

/** CLI-ASSIST-094. */
async function expectNoCreditNamed(): Promise<void> {
  // GIVEN: an account with no credit left, at a provider that answers 402
  // WHEN: the person sends a request
  const byStatus = await wordsAfter(CLAUDE_NO_CREDIT, 'en', 'Add a due date to invoices')

  // THEN: it ends saying so, with the two ways out, then to send the message again
  expect(byStatus).toMatch(/no credit/i)
  // AND: it leaves room for a spending limit, which some providers answer the same way
  expect(byStatus).toMatch(/spending limit/i)
  expect(byStatus).toMatch(/add/i)
  expect(byStatus).toMatch(/another AI/i)
  expect(byStatus).toMatch(/send your message again/i)
  expect(byStatus).not.toMatch(/our side/i)

  // AND: a provider that answers 429 and names the credit in its body is read
  // the same way, in French to a French window, and never as one that is busy
  const byAnswer = await wordsAfter(
    OPENAI_NO_CREDIT,
    'fr',
    'Ajoute une date d’échéance aux factures'
  )
  expect(byAnswer).toMatch(/plus de crédit/i)
  expect(byAnswer).toMatch(/plafond/i)
  expect(byAnswer).toMatch(/autre IA/i)
  expect(byAnswer).toMatch(/renvoie ton message/i)
  expect(byAnswer).not.toMatch(/notre côté|attends|patiente/i)
}

/** CLI-ASSIST-097. */
async function expectOwnServerRefusalNamed(): Promise<void> {
  // GIVEN: a server the person runs on this computer, other than Ollama, that refuses the request
  // WHEN: they send a request
  const refused = await errorAfter(LOCAL_SERVER_REFUSED, 'en', 'Add a due date to invoices')

  // THEN: it ends saying the AI on this computer refused, with the two ways out
  expect(refused.code).toBe('provider-refused-key')
  expect(refused.words).toMatch(/this computer/i)
  expect(refused.words).toMatch(/refused/i)
  expect(refused.words).toMatch(/set it up again/i)
  expect(refused.words).toMatch(/another AI/i)
  // AND: it blames no key: such a server can refuse for a reason of its own
  expect(refused.words).not.toMatch(/\bkey\b/i)

  // AND: a server that answers "not found" is said not to have the model, in French to a
  // French window, and never that the model is not installed: the address may be the wrong one
  const missing = await errorAfter(
    LOCAL_SERVER_NOT_FOUND,
    'fr',
    'Ajoute une date d’échéance aux factures'
  )
  expect(missing.code).toBe('model-missing')
  expect(missing.words).toMatch(/pas trouvé le modèle/i)
  expect(missing.words).toMatch(/configure/i)
  expect(missing.words).toMatch(/autre/i)
  expect(missing.words).not.toMatch(/installé/i)
}

/** CLI-ASSIST-095. */
async function expectFailureAfterAChangeTold(): Promise<void> {
  // GIVEN: the person's own account, whose provider makes one change and is then overloaded
  await onOwnAccount(
    [
      {
        calls: [
          {
            name: 'sovrium_add_field',
            arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
          },
        ],
      },
      GEMINI_OVERLOADED,
    ],
    'en',
    async (builder, studio) => {
      // WHEN: they ask for that change
      builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })

      // THEN: the change is there, and the end of the request tells it
      await expectChangeToldAtTheEnd(builder, /due date/i)
      expect(await configText(studio)).toContain('Due date')
    }
  )

  // AND: a change made by a tapped choice, the provider failing right after, is told the same way
  await onOwnAccount(
    [
      { calls: [{ name: 'sovrium_add_page', arguments: { entity: 'Customers' } }] },
      GEMINI_OVERLOADED,
    ],
    'en',
    async (builder, studio) => {
      builder.send({ type: 'message', id: TURN, text: 'Show me my customers' })
      const question = await builder.waitFor('a question', isType('question'))
      const labels = (question.choices as readonly string[]) ?? []
      const label = labels.find((choice) => choice.includes('Customers'))
      expect(label).toBeDefined()
      builder.send({ type: 'message', id: TURN, text: label!, inReplyTo: question.questionId })
      await expectChangeToldAtTheEnd(builder, /customers/i)
      expect(await configText(studio)).toMatch(/labelPlural: Customers|name: customers/)
    }
  )
}

const NEXT_TURN = '6f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5c'

/** CLI-ASSIST-101: a request Sovrium itself cannot go on with ends, and says so. */
async function expectSovriumsOwnFailureEndsTheRequest(): Promise<void> {
  // GIVEN: a window whose conversation can no longer be kept: its folder is gone
  await inWindow(
    [{ kind: 'text', content: 'Your clients are on the Clients page.' }],
    'en',
    async (builder, studio) => {
      await rm(studio.transcriptDir, { recursive: true, force: true })

      // WHEN: the person sends a request
      builder.send({ type: 'message', id: TURN, text: 'Where do I see my clients?' })

      // THEN: it ends, saying that Sovrium stopped and to send it again
      const end = await builder.waitFor('the end of the request', isError, { timeoutMs: 10_000 })
      expect(end.code).toBe('internal')
      expect(String(end.text)).toMatch(/Sovrium stopped/i)
      expect(String(end.text)).toMatch(/send it again/i)
      // AND: it does not blame the AI, which was never asked
      expect(String(end.text)).not.toMatch(/\bAI\b/)

      // WHEN: the folder is back and the person sends it again
      await mkdir(studio.transcriptDir, { recursive: true })
      builder.send({ type: 'message', id: NEXT_TURN, text: 'Where do I see my clients?' })

      // THEN: it is answered: nothing was left waiting
      await builder.waitFor('the end of the next request', isDone(NEXT_TURN))
      // AND: the first request ended once
      expect(builder.frames().filter(isError)).toHaveLength(1)
    }
  )

  // GIVEN: a French window, a request that made a change and then asked a question
  await inWindow(
    [
      {
        kind: 'tool_calls',
        calls: [
          {
            name: 'sovrium_add_field',
            arguments: { entity: 'Invoices', name: 'Échéance', kind: 'date' },
          },
        ],
      },
      {
        kind: 'tool_calls',
        calls: [{ name: 'sovrium_add_page', arguments: { entity: 'Customers' } }],
      },
    ],
    'fr',
    async (builder, studio) => {
      builder.send({
        type: 'message',
        id: TURN,
        text: 'Ajoute une échéance aux factures, puis montre-moi mes clients',
      })
      const question = await builder.waitFor('a question', isType('question'))
      const choice = ((question.choices as readonly string[] | undefined) ?? [])[0]
      expect(choice, 'the question offers no choice').toBeDefined()
      // POSITIVE CONTROL: the change came before the question
      expect(builder.frames().filter(isType('change'))).toHaveLength(1)

      // WHEN: the folder goes away, then the person taps an answer
      await rm(studio.transcriptDir, { recursive: true, force: true })
      builder.send({ type: 'message', id: TURN, text: choice!, inReplyTo: question.questionId })

      // THEN: it ends saying that what was done stays, and to ask only for what is missing
      const end = await builder.waitFor('the end of the request', isError, { timeoutMs: 10_000 })
      expect(end.code).toBe('internal')
      expect(String(end.text)).toMatch(/reste dans ton app/i)
      expect(String(end.text)).toMatch(/seulement ce qui manque/i)
      // AND: it neither blames the AI nor asks for the same message again
      expect(String(end.text)).not.toMatch(/\bIA\b/)
      expect(String(end.text)).not.toMatch(/renvoie|envoie-la/i)
      expect(await configText(studio)).toContain('Échéance')
    }
  )
}

const DUE_DATE_ADDED = [
  {
    kind: 'tool_calls' as const,
    calls: [
      {
        name: 'sovrium_add_field',
        arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
      },
    ],
  },
  { kind: 'text' as const, content: 'Invoices now have a due date.' },
]

/** Ask for a due date on the invoices; the change once the request is over. */
async function addDueDate(builder: Builder): Promise<Frame> {
  builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
  await builder.waitFor('the end of the request', isDone(TURN))
  const made = builder.frames().find(isType('change'))
  expect(made, 'the due date was not added').toBeDefined()
  return made!
}

/** Ask to go back to before the change `id`, as the History tab does; the card. */
async function cardOfGoingBack(builder: Builder, id: unknown): Promise<Frame> {
  const from = builder.frames().length
  builder.send({ type: 'restore', checkpointId: id })
  return builder.waitFor('the card of going back', isType('confirm'), { from })
}

/** The person's yes to `card`, as the desktop app sends it. */
const yesTo = (card: Frame): Record<string, unknown> => ({
  type: 'consent',
  planId: card.planId,
  planHash: card.planHash,
  token: randomBytes(32).toString('hex'),
})

/** CLI-ASSIST-108: a going back that is done says so, in the words of its line in History. */
async function expectGoingBackSaysItIsDone(): Promise<void> {
  for (const [locale, words] of [
    ['en', /^Went back to before: \S/],
    ['fr', /^Retour à avant : \S/],
  ] as const) {
    await inWindow(DUE_DATE_ADDED, locale, async (builder, studio) => {
      // GIVEN: a change made
      const before = await configText(studio)
      const made = await addDueDate(builder)
      expect(await configText(studio)).not.toBe(before)

      // WHEN: the person goes back to before it, and says yes
      const card = await cardOfGoingBack(builder, made.changeId)
      const agreed = builder.frames().length
      builder.send(yesTo(card))
      await builder.waitFor('the app put back', isType('ready'), { from: agreed })
      expect(await configText(studio)).toBe(before)

      // THEN: the window is told so, once, in the person's language, and before the app's name
      const told = builder.frames().slice(agreed)
      expect(told.map((frame) => frame.type)).toEqual(['change', 'ready'])
      expect(told[0]?.turnId).toBeUndefined()
      expect(String(told[0]?.text)).toMatch(words)
      // AND: it does not say again when the change shows: the change is gone
      expect(String(told[0]?.text)).not.toMatch(
        /already live|next time the app starts|déjà visible|prochain démarrage/i
      )

      // AND: it is the newest line of History
      builder.send({ type: 'read', id: randomUUID(), what: 'history' })
      const history = await builder.waitFor('the history', isType('history'), { from: agreed })
      expect((history.entries as readonly Frame[])[0]).toMatchObject({
        id: told[0]?.changeId,
        text: told[0]?.text,
        kind: 'restore',
      })
    })
  }
}

/** CLI-ASSIST-109: a going back, or a yes, that can lead to nothing is answered. */
async function expectNothingLeftUnanswered(): Promise<void> {
  for (const [locale, notInHistory, closed] of [
    ['en', /no longer in History/i, /no longer open/i],
    ['fr', /plus dans l’Historique/i, /plus ouverte/i],
  ] as const) {
    await inWindow(DUE_DATE_ADDED, locale, async (builder, studio) => {
      // GIVEN: a change made
      const made = await addDueDate(builder)
      const changed = await configText(studio)

      // WHEN: a going back names a change that History does not have
      const from = builder.frames().length
      builder.send({ type: 'restore', checkpointId: randomUUID() })

      // THEN: the window is told, as the failure of no request
      const unknown = await builder.waitFor('an answer', isType('error'), { from })
      expect(unknown.turnId).toBeUndefined()
      expect(String(unknown.text)).toMatch(notInHistory)

      // WHEN: a yes comes for a card the person had said no to
      const card = await cardOfGoingBack(builder, made.changeId)
      builder.send({ type: 'decline', planId: card.planId })
      const late = builder.frames().length
      builder.send(yesTo(card))

      // THEN: the window is told that the question is closed
      const answer = await builder.waitFor('an answer to the late yes', isType('error'), {
        from: late,
      })
      expect(answer.code).toBe('consent-expired')
      expect(answer.turnId).toBeUndefined()
      expect(String(answer.text)).toMatch(closed)

      // AND: nothing was written
      expect(await configText(studio)).toBe(changed)
    })
  }
}

/** One window on the studio (or `yaml`), with `script` as its model, for one step. */
async function inWindow(
  script: Parameters<typeof localModel>[0],
  locale: 'en' | 'fr',
  run: (builder: Builder, studio: Studio, fake: FakeLlmServer) => Promise<void>,
  yaml?: string
): Promise<void> {
  const studio = await makeStudio()
  if (yaml !== undefined) await writeFile(join(studio.folder, 'app.yaml'), yaml, 'utf-8')
  const fake = await localModel(script)
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio, locale)
    chooseLocal(builder, fake)
    await run(builder, studio, fake)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-ASSIST-REQUESTS-END: every request the person sends ends', () => {
  test(
    'CLI-ASSIST-051: should end a request whose calls stay malformed with what was understood, what could not be done and one request to try, and keep nothing waiting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model whose call is truncated every time, then an ordinary answer
      const studio = await makeStudio()
      const before = await configText(studio)
      const broken = {
        kind: 'malformed' as const,
        fault: 'arguments-not-json' as const,
        call: {
          name: 'sovrium_add_field',
          arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
        },
      }
      const fake = await localModel([
        broken,
        broken,
        broken,
        broken,
        { kind: 'text', content: 'Your invoices have no due date yet.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for the due date and the retries are spent
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the request ended: no question was sent, and the builder's words came before the end
        expect(builder.frames().some(isType('question'))).toBe(false)
        const words = builder
          .frames()
          .filter((frame) => frame.type === 'content' && frame.turnId === TURN)
          .map((frame) => String(frame.text))
          .join(' ')
        // AND: three parts: what was understood, what could not be done, one request to try
        expect(
          words.split(/(?<=[.!?])\s+/).filter((part) => part.trim() !== '').length
        ).toBeGreaterThanOrEqual(3)
        expect(words).toMatch(/"[^"]{6,}"|“[^”]{6,}”/)
        // AND: in plain words: no operation, argument or tool
        expect(words).not.toMatch(/sovrium_|add_field|argument|json|tool/i)
        expect(await configText(studio)).toBe(before)

        // WHEN: the person writes again
        const next = '6f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5c'
        builder.send({
          type: 'message',
          id: next,
          text: 'Invoices are due 30 days after they are sent',
        })
        await builder.waitFor('the end of the next request', isDone(next))

        // THEN: it is a new request, never the answer to a call held from the first
        const last = JSON.stringify(fake.requests().at(-1)?.messages ?? [])
        expect(last).not.toContain('Not made. The person says')
        // AND: POSITIVE CONTROL: it carries the earlier exchange, so it reads as the follow-up it is
        expect(last).toContain('Add a due date to invoices')
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-052: should answer Stop at once for a request waiting on a confirmation card, with what was kept and what was not done',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request paused on the card that would let anyone see the clients
      const studio = await makeStudio()
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will let anyone see your clients.',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
            },
          ],
        },
        { kind: 'text', content: 'Anyone can now see your clients.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
        await builder.waitFor('a confirmation card', isType('confirm'))
        const before = await configText(studio)

        // WHEN: the person chooses Stop instead of answering the card
        builder.send({ type: 'stop', turnId: TURN })

        // THEN: the builder answers that the request stopped, with nothing kept and what was not done
        const stopped = await builder.waitFor(
          'the stop',
          (frame) => frame.type === 'stopped' && frame.turnId === TURN
        )
        expect(stopped.done).toEqual([])
        expect(stopped.notDone as readonly string[]).toHaveLength(1)
        // AND: nothing was written
        expect(await configText(studio)).toBe(before)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-060: should end a request paused on a confirmation card when the person says no, writing nothing and asking the model nothing more',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request paused on the card that would let anyone see the clients
      const studio = await makeStudio()
      const fake = await localModel([
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
            },
          ],
        },
        { kind: 'text', content: 'Anyone can now see your clients.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
        const confirm = await builder.waitFor('a confirmation card', isType('confirm'))
        expect(confirm.kind).toBe('open-to-anyone')
        const before = await configText(studio)

        // WHEN: the person says no to the card
        builder.send({ type: 'decline', planId: confirm.planId })

        // THEN: the request ends, as an ordinary end and not as a stop
        await builder.waitFor('the end of the request', isDone(TURN))
        expect(builder.frames().some(isType('stopped'))).toBe(false)
        // AND: nothing was written, and no change is reported
        expect(await configText(studio)).toBe(before)
        expect(builder.frames().some(isType('change'))).toBe(false)
        // AND: the model was not asked to go on, so its next words never reach the panel
        expect(fake.requests()).toHaveLength(1)
        expect(
          builder
            .frames()
            .some(
              (frame) => frame.type === 'content' && /Anyone can now see/.test(String(frame.text))
            )
        ).toBe(false)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-053: should turn « a sign-in page, then the suppliers list » on a blank app with sign-in into the suppliers for signed-in people, saying sign-in is already on, in French and in English',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two blank apps where people sign in and nothing is tracked yet, one per language,
      //        and a weak model that first asks for a form page with no kind of thing
      const cases = [
        {
          locale: 'fr' as const,
          text: 'Crée une page de connexion, puis montre-moi la liste des fournisseurs',
          suppliers: 'Fournisseurs',
          title: 'Connexion',
          modelPlan: 'Je crée une page de connexion.',
          already: /connexion[^.]*déjà|déjà[^.]*connect/i,
          done: 'Tu peux maintenant voir tes fournisseurs.',
        },
        {
          locale: 'en' as const,
          text: 'Make a sign-in page, then show me the list of suppliers',
          suppliers: 'Suppliers',
          title: 'Sign in',
          modelPlan: 'I will make a sign-in page.',
          already: /already sign in|sign-in is already on/i,
          done: 'You can now see your suppliers.',
        },
      ]
      for (const scenario of cases) {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), BLANK_WITH_SIGN_IN_YAML, 'utf-8')
        // The calls a small local model can make on this request: a form page for "login", one
        // for a kind of thing it made up, one with none.
        const page = { pattern: 'form', title: scenario.title, who: 'anyone' }
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: scenario.modelPlan,
            calls: [{ name: 'sovrium_add_page', arguments: { ...page, entity: 'login' } }],
          },
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_page',
                arguments: { ...page, entity: 'what they want to see' },
              },
            ],
          },
          { kind: 'tool_calls', calls: [{ name: 'sovrium_add_page', arguments: page }] },
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [
                    { name: scenario.suppliers, fields: [{ name: 'Company', kind: 'text' }] },
                  ],
                },
              },
            ],
          },
          { kind: 'text', content: scenario.done },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio, scenario.locale)
          chooseLocal(builder, fake)

          // WHEN: the person asks for a sign-in page, then the suppliers
          builder.send({ type: 'message', id: TURN, text: scenario.text })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the engine's answer to the mistaken call steered the model: the sign-in page
          //       the app has, and the call that makes a kind of thing
          const answers = (fake.requests().at(-1)?.messages ?? [])
            .filter((message) => message['role'] === 'tool')
            .map((message) => String(message['content']))
          // POSITIVE CONTROL: the three mistaken calls were each answered
          expect(answers.length).toBeGreaterThanOrEqual(3)
          // AND: "login" is answered by the sign-in page the app has
          expect(answers[0]).toContain('/login')
          // AND: the made-up kind of thing by the call that adds one first
          expect(answers[1]).toContain('add_entities')
          // AND: the page with none by the missing argument, never the generic sentence
          expect(answers[2]).toMatch(/entity[^.]*missing|missing[^.]*entity/i)
          expect(answers[2]).not.toMatch(/a value is missing, too long, or of the wrong type/)
          // AND: the suppliers are in the app, and a change card opens their page
          expect(await configText(studio)).toMatch(
            new RegExp(`name: ${scenario.suppliers.toLowerCase()}`)
          )
          const change = builder.frames().find(isType('change'))
          expect(change?.show).toMatchObject({ path: expect.stringMatching(/^\//) })
          // AND: a sentence of the builder says sign-in is already on, in the person's language
          const said = builder
            .frames()
            .filter((frame) => frame.type !== 'content')
            .map((frame) => JSON.stringify(frame))
            .join(' ')
          expect(said).toMatch(scenario.already)
          // AND: no question was asked, and nothing waits
          expect(builder.frames().some(isType('question'))).toBe(false)
          // AND: every step names only what the app has, never the model's made-up names
          const steps = builder
            .frames()
            .filter(isType('progress'))
            .flatMap((frame) =>
              (frame.steps as readonly { readonly text: string }[]).map((step) => step.text)
            )
          expect(steps.length).toBeGreaterThan(0)
          expect(steps.filter((text) => /what they want to see|\blogin\b/i.test(text))).toEqual([])
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      }
    }
  )

  test(
    'CLI-ASSIST-061: should give the model only examples that name real things of a business and never one that adds a page or a kind of thing for signing in, on a blank app with sign-in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a blank app where people sign in and nothing is tracked yet, in each language.
      //        With an example "a page for signed-in people of what they want to see", a small
      //        local model can add a kind of thing called "What they want to sees" and two
      //        pages of it, then say a login form was made.
      const cases = [
        {
          locale: 'en' as const,
          text: 'Create a sign-in page, then show me the list of suppliers',
          answer: 'People already sign in on the app’s own page.',
        },
        {
          locale: 'fr' as const,
          text: 'Crée une page de connexion, puis montre-moi la liste des fournisseurs',
          answer: 'On se connecte déjà sur la page de l’app.',
        },
      ]
      for (const scenario of cases) {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), BLANK_WITH_SIGN_IN_YAML, 'utf-8')
        const fake = await localModel([{ kind: 'text', content: scenario.answer }])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio, scenario.locale)
          chooseLocal(builder, fake)

          // WHEN: the person asks for a sign-in page, then the suppliers
          builder.send({ type: 'message', id: TURN, text: scenario.text })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the model's first request carries the builder's instructions and the app's
          //       description, which says sign-in is already on
          const messages = fake.requests()[0]?.messages ?? []
          const instructions = messages
            .filter((message) => message['role'] === 'system')
            .map((message) => String(message['content']))
            .join(' ')
          const told = messages.map((message) => String(message['content'])).join(' ')
          // POSITIVE CONTROL: the instructions were sent, and the app is described as one
          //                   where people already sign in
          expect(instructions).toContain('tools')
          expect(told).toContain('Sign-in is already on')
          // AND: every example the instructions give is a request in quotes and its answer
          const examples = [...instructions.matchAll(/"([^"]+)":\s*([^"]*)/g)].map((match) => ({
            request: match[1] ?? '',
            answer: match[2] ?? '',
          }))
          // AND: no example holds a stand-in a model can take as the name of a thing
          const standIn =
            /\bwhat (?:they|you|the person|people) (?:want|wants|need|needs)\b|\b(?:something|anything|whatever|stuff)\b|\b[XYZ]\b|<[^>]+>|…/i
          expect(
            examples.filter(
              (example) => `${example.request} ${example.answer}`.search(standIn) !== -1
            )
          ).toEqual([])
          // AND: no example asked for a sign-in page answers with a page to add, or with
          //      turning sign-in on, which the app's description rules out
          expect(
            examples.filter(
              (example) =>
                example.request.search(/\blog ?in\b|\bsign[- ]?in\b/i) !== -1 &&
                example.answer.search(/\b(?:a|an) [^.;]*\bpage\b|\bturns sign-in on\b/i) !== -1
            )
          ).toEqual([])
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      }
    }
  )

  test(
    "CLI-ASSIST-054: should give the panel no plan, its first step in the builder's words and the person's language, and never the plan the model wrote beside its call",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a French window, and a model that writes its own plan, in its own words, beside its call
      const studio = await makeStudio()
      const modelPlan = 'Je vais signer dans l’application et ajouter une échéance.'
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: modelPlan,
          calls: [
            {
              name: 'sovrium_add_field',
              arguments: { entity: 'Invoices', name: 'Échéance', kind: 'date' },
            },
          ],
        },
        { kind: 'text', content: 'Chaque facture a maintenant une échéance.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio, 'fr')
        chooseLocal(builder, fake)

        // WHEN: the person asks for a due date on invoices
        builder.send({ type: 'message', id: TURN, text: 'Ajoute une échéance aux factures' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the panel is given no plan: the steps say what is being done
        expect(builder.frames().some(isType('plan'))).toBe(false)
        // AND: POSITIVE CONTROL: the first step says it, in the builder's French
        const first = builder.frames().find(isType('progress'))
        const steps = (first?.steps ?? []) as readonly { readonly text: string }[]
        expect(steps[0]?.text).toMatch(/^Ajout du détail « Échéance »/)
        // AND: the model's plan text reaches the panel in no frame
        expect(builder.frames().some((frame) => JSON.stringify(frame).includes(modelPlan))).toBe(
          false
        )
        // AND: the model's final words still reach it
        expect(
          builder
            .frames()
            .some((frame) => frame.type === 'content' && String(frame.text).includes('échéance'))
        ).toBe(true)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-055: should answer Stop at once while the model is slow to answer, keep and list the change already made, and cancel the model call',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request whose first call adds a due date to invoices, and a model that then takes
      //        minutes to answer, as a local model of 14 billion parameters can
      const studio = await makeStudio()
      const before = await configText(studio)
      const fake = await localModel([
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_add_field',
              arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
            },
          ],
        },
        {
          kind: 'text',
          content: 'Each invoice now has a due date, and I will also add a reminder.',
          pacing: { chunkDelayMs: 30_000 },
        },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the change', isType('change'))
        // POSITIVE CONTROL: the model's next answer is under way
        await expect.poll(() => fake.requests().length, { timeout: 15_000 }).toBe(2)

        // WHEN: the person chooses Stop while the model is answering
        builder.send({ type: 'stop', turnId: TURN })

        // THEN: the builder answers at once that the request stopped, listing the change it kept
        const stopped = await builder.waitFor(
          'the stop, at once',
          (frame) => frame.type === 'stopped' && frame.turnId === TURN,
          { timeoutMs: 5000 }
        )
        expect(stopped.done as readonly string[]).toHaveLength(1)
        // AND: the change made before the stop stays in the app
        const after = await configText(studio)
        expect(after).not.toBe(before)
        expect(after).toMatch(/due/i)
        // AND: the model's answer in progress was cancelled, and none of it reached the panel
        await expect.poll(() => fake.requests()[1]?.clientAborted, { timeout: 5000 }).toBe(true)
        expect(
          builder
            .frames()
            .some((frame) => JSON.stringify(frame).includes('I will also add a reminder'))
        ).toBe(false)
        // AND: the request is over: no `done` follows the stop
        expect(builder.frames().some(isDone(TURN))).toBe(false)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-056: should end a request that made part of its change by saying what was done and what was not, in the person's language, never that nothing changed",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: in English and in French, a model that adds the suppliers, then keeps truncating the
      //        call that would add their page
      const cases = [
        {
          locale: 'en' as const,
          text: 'Add a list of suppliers with a page that lists them',
          suppliers: 'Suppliers',
          partial: 'I made part of this request:',
          rest: 'I could not make the rest',
          nothing: /nothing changed/i,
        },
        {
          locale: 'fr' as const,
          text: 'Ajoute une liste de fournisseurs avec une page qui les liste',
          suppliers: 'Fournisseurs',
          partial: 'J’ai fait une partie de ta demande :',
          rest: 'Je n’ai pas pu faire le reste',
          nothing: /rien n’a changé/i,
        },
      ]
      for (const scenario of cases) {
        const studio = await makeStudio()
        const broken = {
          kind: 'malformed' as const,
          fault: 'arguments-not-json' as const,
          call: {
            name: 'sovrium_add_page',
            arguments: { pattern: 'list', entity: scenario.suppliers },
          },
        }
        const fake = await localModel([
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [
                    { name: scenario.suppliers, fields: [{ name: 'Company', kind: 'text' }] },
                  ],
                },
              },
            ],
          },
          broken,
          broken,
          broken,
          broken,
          { kind: 'text', content: 'Your suppliers are ready.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio, scenario.locale)
          chooseLocal(builder, fake)

          // WHEN: the person asks for the suppliers and their page, and the retries are spent
          builder.send({ type: 'message', id: TURN, text: scenario.text })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: POSITIVE CONTROL: the suppliers were added
          expect(await configText(studio)).toMatch(
            new RegExp(`name: ${scenario.suppliers.toLowerCase()}`)
          )
          // AND: the request ended in words, with no question
          expect(builder.frames().some(isType('question'))).toBe(false)
          const words = builder
            .frames()
            .filter((frame) => frame.type === 'content' && frame.turnId === TURN)
            .map((frame) => String(frame.text))
            .join(' ')
          // AND: it says what was done, naming the suppliers, then what was not
          expect(words).toContain(scenario.partial)
          expect(words.slice(words.indexOf(scenario.partial))).toContain(scenario.suppliers)
          expect(words).toContain(scenario.rest)
          // AND: never that nothing changed, and one request to try, quoted, in plain words
          expect(words).not.toMatch(scenario.nothing)
          expect(words).toMatch(/“[^”]{6,}”|« [^»]{6,} »/)
          expect(words).not.toMatch(/sovrium_|add_page|argument|json|tool/i)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      }
    }
  )

  test(
    'CLI-ASSIST-090: should give back the signature a provider attached to a tool call, with that call, so the request can go on to its end',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own account, with a provider that signs its tool calls
      const signature = 'EuYBCkQIARgCKkBhdGVsaWVyLWx1bmUtZHVlLWRhdGU='
      const studio = await makeStudio()
      const provider = await startSignedToolCallProvider({
        model: 'gemini-3.8-flash',
        calls: [
          {
            id: 'call_due_date',
            name: 'sovrium_add_field',
            arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
            signature,
          },
        ],
        closing: 'Invoices now have a due date.',
      })
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        builder.send({
          type: 'provider',
          provider: {
            kind: 'openai-compatible',
            model: 'gemini-3.8-flash',
            apiKey: 'studio-account-key',
            baseUrl: provider.baseUrl,
          },
        })

        // WHEN: a request takes a tool call and then the model's closing words
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the change was made and the model was asked twice
        expect(await configText(studio)).toContain('Due date')
        expect(provider.requests()).toHaveLength(2)

        // AND: the second request returned the call with its signature, unchanged
        const [call] = returnedToolCalls(provider.requests()[1])
        expect(call?.function?.name).toBe('sovrium_add_field')
        expect(call?.extra_content).toEqual(signatureContent(signature))
      } finally {
        await builder.close()
        await provider.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-093: should say the AI is too busy or at its limit, to wait or choose another AI, and never that a minute is enough, in the language of the person, when the provider answers so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own account, with a provider that has too much to do, or at its limit
      // WHEN: they send a request
      // THEN: it ends naming that cause, saying to wait or choose another AI, with no promise of a minute
      await expectBusyProviderNamed()
    }
  )

  test(
    'CLI-ASSIST-094: should say the account has no credit left or has reached its spending limit, what to do about it and to send the message again, in the language of the person, whether the provider says so with its status or in its answer',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an account with no credit left
      // WHEN: the person sends a request
      // THEN: it ends saying so and what to do, in the window's language
      await expectNoCreditNamed()
    }
  )

  test(
    'CLI-ASSIST-095: should say what was done, that it stays, that something may be missing and why the request stopped, and never that the rest was not made nor to send the message again, when the provider fails after a change',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a change made by a call, or by a tapped choice
      // WHEN: the provider then fails
      // THEN: the end says what was done and that it stays, that something may be missing, then why it stopped
      await expectFailureAfterAChangeTold()
    }
  )

  test(
    'CLI-ASSIST-097: should say a server on this computer refused, or that its model was not found, and to set it up again or choose another AI, never that a key was refused nor that the model is not installed, in the language of the person',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a server the person runs on this computer, other than Ollama
      // WHEN: it refuses their request, or answers that it does not know the model
      // THEN: the request ends saying which, with what to do, blaming no key and no installation
      await expectOwnServerRefusalNamed()
    }
  )

  test(
    'CLI-ASSIST-101: should end a request Sovrium itself could not go on with, saying so and never blaming the AI, asking for the message again or, after a change, only for what is missing, and take the next request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a window whose conversation can no longer be kept
      // WHEN: the person sends a request, then answers a question after a change
      // THEN: each ends in words, and the next request is answered
      await expectSovriumsOwnFailureEndsTheRequest()
    }
  )

  test(
    'CLI-ASSIST-108: should say that a going back is done, in the words of its line in History',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a change made
      // WHEN: the person goes back to before it, and says yes
      // THEN: the window is told once that it is done
      await expectGoingBackSaysItIsDone()
    }
  )

  test(
    'CLI-ASSIST-109: should answer a going back on a change that History does not have, and a yes to a question that is closed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a change made
      // WHEN: a going back names another one, then a yes comes for a card already declined
      // THEN: each is answered, and nothing is written
      await expectNothingLeftUnanswered()
    }
  )

  test(
    'CLI-ASSIST-REQUESTS-END-REGRESSION: every request ends, in words the person can act on',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-ASSIST-051: the give-up ends the request in words', async () => {
        const broken = {
          kind: 'malformed' as const,
          fault: 'arguments-not-json' as const,
          call: { name: 'sovrium_add_field', arguments: { entity: 'Invoices', name: 'Due date' } },
        }
        await inWindow([broken, broken, broken, broken], 'en', async (builder, studio) => {
          const before = await configText(studio)
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(builder.frames().some(isType('question'))).toBe(false)
          const words = builder
            .frames()
            .filter((frame) => frame.type === 'content' && frame.turnId === TURN)
            .map((frame) => String(frame.text))
            .join(' ')
          expect(words).toMatch(/“[^”]{6,}”/)
          expect(words).not.toMatch(/sovrium_|add_field|argument|json|tool/i)
          expect(await configText(studio)).toBe(before)
        })
      })

      await test.step('CLI-ASSIST-052: Stop on a card answers at once', async () => {
        const open = {
          kind: 'tool_calls' as const,
          content: 'I will let anyone see your clients.',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
            },
          ],
        }
        await inWindow([open], 'en', async (builder) => {
          builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
          await builder.waitFor('a confirmation card', isType('confirm'))
          builder.send({ type: 'stop', turnId: TURN })
          const stopped = await builder.waitFor(
            'the stop',
            (frame) => frame.type === 'stopped' && frame.turnId === TURN
          )
          expect(stopped.done).toEqual([])
          expect(stopped.notDone as readonly string[]).toHaveLength(1)
        })
      })

      await test.step('CLI-ASSIST-060: a no on a card ends the request, writing nothing', async () => {
        const open = {
          kind: 'tool_calls' as const,
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
            },
          ],
        }
        const after = { kind: 'text' as const, content: 'Anyone can now see your clients.' }
        await inWindow([open, after], 'en', async (builder, studio, fake) => {
          builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
          const confirm = await builder.waitFor('a confirmation card', isType('confirm'))
          const before = await configText(studio)
          builder.send({ type: 'decline', planId: confirm.planId })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(builder.frames().some(isType('stopped'))).toBe(false)
          expect(builder.frames().some(isType('change'))).toBe(false)
          expect(await configText(studio)).toBe(before)
          expect(fake.requests()).toHaveLength(1)
        })
      })

      await test.step('CLI-ASSIST-055: Stop while the model answers cancels it at once', async () => {
        const script = [
          {
            kind: 'tool_calls' as const,
            calls: [
              {
                name: 'sovrium_add_field',
                arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
              },
            ],
          },
          {
            kind: 'text' as const,
            content: 'Each invoice now has a due date, and I will also add a reminder.',
            pacing: { chunkDelayMs: 30_000 },
          },
        ]
        await inWindow(script, 'en', async (builder, studio, fake) => {
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the change', isType('change'))
          await expect.poll(() => fake.requests().length, { timeout: 15_000 }).toBe(2)
          builder.send({ type: 'stop', turnId: TURN })
          const stopped = await builder.waitFor(
            'the stop, at once',
            (frame) => frame.type === 'stopped' && frame.turnId === TURN,
            { timeoutMs: 5000 }
          )
          expect(stopped.done as readonly string[]).toHaveLength(1)
          expect(await configText(studio)).toMatch(/due/i)
          await expect.poll(() => fake.requests()[1]?.clientAborted, { timeout: 5000 }).toBe(true)
          expect(builder.frames().some(isDone(TURN))).toBe(false)
        })
      })

      await test.step('CLI-ASSIST-056: a give-up after a change says what was done', async () => {
        const broken = {
          kind: 'malformed' as const,
          fault: 'arguments-not-json' as const,
          call: {
            name: 'sovrium_add_page',
            arguments: { pattern: 'list', entity: 'Fournisseurs' },
          },
        }
        const script = [
          {
            kind: 'tool_calls' as const,
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [{ name: 'Fournisseurs', fields: [{ name: 'Company', kind: 'text' }] }],
                },
              },
            ],
          },
          broken,
          broken,
          broken,
          broken,
        ]
        await inWindow(script, 'fr', async (builder, studio) => {
          builder.send({
            type: 'message',
            id: TURN,
            text: 'Ajoute une liste de fournisseurs avec une page qui les liste',
          })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(await configText(studio)).toMatch(/name: fournisseurs/)
          const words = builder
            .frames()
            .filter((frame) => frame.type === 'content' && frame.turnId === TURN)
            .map((frame) => String(frame.text))
            .join(' ')
          expect(words).toContain('J’ai fait une partie de ta demande :')
          expect(words).toContain('Fournisseurs')
          expect(words).not.toMatch(/rien n’a changé/i)
        })
      })

      await test.step('CLI-ASSIST-053: a sign-in page, then the suppliers, on a blank app with sign-in', async () => {
        const page = { pattern: 'form', title: 'Connexion', who: 'anyone' }
        const script = [
          {
            kind: 'tool_calls' as const,
            content: 'Je crée une page de connexion.',
            calls: [{ name: 'sovrium_add_page', arguments: { ...page, entity: 'login' } }],
          },
          { kind: 'tool_calls' as const, calls: [{ name: 'sovrium_add_page', arguments: page }] },
          {
            kind: 'tool_calls' as const,
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [{ name: 'Fournisseurs', fields: [{ name: 'Company', kind: 'text' }] }],
                },
              },
            ],
          },
          { kind: 'text' as const, content: 'Tu peux maintenant voir tes fournisseurs.' },
        ]
        await inWindow(
          script,
          'fr',
          async (builder, studio, fake) => {
            builder.send({
              type: 'message',
              id: TURN,
              text: 'Crée une page de connexion, puis montre-moi la liste des fournisseurs',
            })
            await builder.waitFor('the end of the request', isDone(TURN))
            const answers = (fake.requests().at(-1)?.messages ?? [])
              .filter((message) => message['role'] === 'tool')
              .map((message) => String(message['content']))
            expect(answers[0]).toContain('/login')
            expect(answers[1]).toMatch(/entity[^.]*missing|missing[^.]*entity/i)
            expect(await configText(studio)).toMatch(/name: fournisseurs/)
            expect(builder.frames().find(isType('change'))?.show).toMatchObject({
              path: expect.stringMatching(/^\//),
            })
            const said = builder
              .frames()
              .filter((frame) => frame.type !== 'content')
              .map((frame) => JSON.stringify(frame))
              .join(' ')
            expect(said).toMatch(/connexion[^.]*déjà|déjà[^.]*connect/i)
            expect(builder.frames().some(isType('question'))).toBe(false)
          },
          BLANK_WITH_SIGN_IN_YAML
        )
      })

      await test.step('CLI-ASSIST-061: the examples name real things and add nothing for signing in', async () => {
        const cases = [
          {
            locale: 'en' as const,
            text: 'Create a sign-in page, then show me the list of suppliers',
            answer: 'People already sign in on the app’s own page.',
          },
          {
            locale: 'fr' as const,
            text: 'Crée une page de connexion, puis montre-moi la liste des fournisseurs',
            answer: 'On se connecte déjà sur la page de l’app.',
          },
        ]
        for (const scenario of cases) {
          await inWindow(
            [{ kind: 'text' as const, content: scenario.answer }],
            scenario.locale,
            async (builder, _studio, fake) => {
              builder.send({ type: 'message', id: TURN, text: scenario.text })
              await builder.waitFor('the end of the request', isDone(TURN))
              const messages = fake.requests()[0]?.messages ?? []
              const instructions = messages
                .filter((message) => message['role'] === 'system')
                .map((message) => String(message['content']))
                .join(' ')
              const told = messages.map((message) => String(message['content'])).join(' ')
              expect(instructions).toContain('tools')
              expect(told).toContain('Sign-in is already on')
              const examples = [...instructions.matchAll(/"([^"]+)":\s*([^"]*)/g)].map((match) => ({
                request: match[1] ?? '',
                answer: match[2] ?? '',
              }))
              const standIn =
                /\bwhat (?:they|you|the person|people) (?:want|wants|need|needs)\b|\b(?:something|anything|whatever|stuff)\b|\b[XYZ]\b|<[^>]+>|…/i
              expect(
                examples.filter(
                  (example) => `${example.request} ${example.answer}`.search(standIn) !== -1
                )
              ).toEqual([])
              expect(
                examples.filter(
                  (example) =>
                    example.request.search(/\blog ?in\b|\bsign[- ]?in\b/i) !== -1 &&
                    example.answer.search(/\b(?:a|an) [^.;]*\bpage\b|\bturns sign-in on\b/i) !== -1
                )
              ).toEqual([])
            },
            BLANK_WITH_SIGN_IN_YAML
          )
        }
      })

      await test.step("CLI-ASSIST-054: no plan frame, and the model's plan reaches the panel in no frame", async () => {
        const modelPlan = 'Je vais signer dans l’application et ajouter une échéance.'
        const script = [
          {
            kind: 'tool_calls' as const,
            content: modelPlan,
            calls: [
              {
                name: 'sovrium_add_field',
                arguments: { entity: 'Invoices', name: 'Échéance', kind: 'date' },
              },
            ],
          },
          { kind: 'text' as const, content: 'Chaque facture a maintenant une échéance.' },
        ]
        await inWindow(script, 'fr', async (builder) => {
          builder.send({ type: 'message', id: TURN, text: 'Ajoute une échéance aux factures' })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(builder.frames().some(isType('plan'))).toBe(false)
          const first = builder.frames().find(isType('progress'))
          const steps = (first?.steps ?? []) as readonly { readonly text: string }[]
          expect(steps[0]?.text).toMatch(/^Ajout du détail « Échéance »/)
          expect(builder.frames().some((frame) => JSON.stringify(frame).includes(modelPlan))).toBe(
            false
          )
        })
      })

      await test.step('CLI-ASSIST-090: what a provider attached to a tool call goes back with that call', async () => {
        const signature = 'EuYBCkQIARgCKkBhdGVsaWVyLWx1bmUtZHVlLWRhdGU='
        const studio = await makeStudio()
        const provider = await startSignedToolCallProvider({
          model: 'gemini-3.8-flash',
          calls: [
            {
              id: 'call_due_date',
              name: 'sovrium_add_field',
              arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
              signature,
            },
          ],
          closing: 'Invoices now have a due date.',
        })
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          builder.send({
            type: 'provider',
            provider: {
              kind: 'openai-compatible',
              model: 'gemini-3.8-flash',
              apiKey: 'studio-account-key',
              baseUrl: provider.baseUrl,
            },
          })
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(await configText(studio)).toContain('Due date')
          expect(provider.requests()).toHaveLength(2)
          const [call] = returnedToolCalls(provider.requests()[1])
          expect(call?.function?.name).toBe('sovrium_add_field')
          expect(call?.extra_content).toEqual(signatureContent(signature))
        } finally {
          await builder.close()
          await provider.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-093: a busy AI, or one at its limit, is named, with a wait of no promised length or another AI', async () => {
        await expectBusyProviderNamed()
      })

      await test.step('CLI-ASSIST-094: an account with no credit is named, with what to do, then to send the message again', async () => {
        await expectNoCreditNamed()
      })

      await test.step('CLI-ASSIST-095: a failure after a change says what was done, that it stays and that something may be missing', async () => {
        await expectFailureAfterAChangeTold()
      })

      await test.step('CLI-ASSIST-097: a server on this computer that refuses, or does not know the model, is named, with setting it up again', async () => {
        await expectOwnServerRefusalNamed()
      })

      await test.step('CLI-ASSIST-101: a request Sovrium itself could not go on with ends once, blaming no AI, and the next one is answered', async () => {
        await expectSovriumsOwnFailureEndsTheRequest()
      })

      await test.step('CLI-ASSIST-108: a going back says that it is done, in the words of its line in History', async () => {
        await expectGoingBackSaysItIsDone()
      })

      await test.step('CLI-ASSIST-109: a going back on a change History does not have, and a yes to a closed question, are answered', async () => {
        await expectNothingLeftUnanswered()
      })
    }
  )
})
