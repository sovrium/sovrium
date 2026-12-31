/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import {
  helloAndReady,
  isType,
  makeStudio,
  startBuilder,
  studioConfigText,
  type Builder,
  type Frame,
  type Studio,
} from '@/specs/helpers/builder-process'

/**
 * E2E Tests for the builder when no AI may be used now
 * (`sovrium assist --apps <list> --app <id>`)
 *
 * Source: docs/user-stories/as-developer/cli/commands/assist-no-ai.md
 * US: US-CLI-COMMANDS-ASSIST-NO-AI
 * Contract: src/domain/models/api/config/builder-channel.ts (the `provider` frame, `null` naming none)
 *
 * Each spec plays the desktop app's part for one window: it spawns the builder,
 * sends `hello`, chooses the person's own account (a scripted server on the
 * OpenAI wire, `fake-llm-server.ts`), then says no AI may be used now with
 * `provider: null`. The account server records every request it receives, so a
 * spec sees that nothing more reached it. The app is the studio's clients.
 */

test.use({ serverMode: 'inprocess' })

const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
const TURN_2 = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
const ACCOUNT_KEY = 'sk-atelier-lune-7f3a9c'

/** The end of a request: an error or `done` carrying its id. */
const endOf = (turnId: string) => (frame: Frame) =>
  frame.turnId === turnId && (frame.type === 'error' || frame.type === 'done')

/** Choose the person's own account, served by `account`, and wait for `ready` naming it. */
async function chooseAccount(builder: Builder, account: FakeLlmServer): Promise<void> {
  builder.send({
    type: 'provider',
    provider: {
      kind: 'openai-compatible',
      model: 'fake-model',
      apiKey: ACCOUNT_KEY,
      baseUrl: account.baseUrl,
    },
  })
  await builder.waitFor(
    'ready naming the account',
    (frame) => frame.type === 'ready' && frame.provider !== null
  )
}

/** CLI-ASSIST-062: `provider: null` drops the account, and the next request is refused. */
async function expectNoAiDropsTheAccount(): Promise<void> {
  // GIVEN: the person's own account in use, which answered a first request
  const studio = await makeStudio()
  const account = await startFakeLlmServer({
    script: [
      { kind: 'text', content: 'Your clients are on the Clients page.' },
      {
        kind: 'tool_calls',
        calls: [
          {
            name: 'sovrium_add_field',
            arguments: { entity: 'Clients', name: 'Phone', kind: 'phone' },
          },
        ],
      },
      { kind: 'text', content: 'Your clients now have a phone number.' },
    ],
  })
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    await chooseAccount(builder, account)
    builder.send({ type: 'message', id: TURN, text: 'Where do I see my clients?' })
    await builder.waitFor('the first request to end', endOf(TURN))
    // POSITIVE CONTROL: the account answered the first request
    expect(account.requests()).toHaveLength(1)
    const named = builder.frames().length

    // WHEN: the desktop says no AI may be used now, then the person sends a request
    builder.send({ type: 'provider', provider: null })
    builder.send({ type: 'message', id: TURN_2, text: 'Add a phone number to my clients' })
    const answer = await builder.waitFor('the answer to the second request', endOf(TURN_2), {
      from: named,
    })

    // THEN: the request is answered that an AI must be chosen first
    expect(answer).toMatchObject({ type: 'error', code: 'no-provider', turnId: TURN_2 })
    // AND: the choice of no AI was answered first, by a ready naming no provider
    const after = builder.frames().slice(named)
    const cleared = after.findIndex((frame) => frame.type === 'ready' && frame.provider === null)
    expect(cleared, 'no ready naming no provider').toBeGreaterThan(-1)
    expect(cleared).toBeLessThan(after.indexOf(answer))
    // AND: nothing more reached the account, and the app was not changed
    expect(account.requests()).toHaveLength(1)
    expect(await studioConfigText(studio)).not.toMatch(/Phone/)
  } finally {
    await builder.close()
    await account.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-063: a request running when `provider: null` arrives stops at once. */
async function expectNoAiStopsTheRunningRequest(): Promise<void> {
  // GIVEN: a request of two changes running with the person's own account, which made
  //        the first change and takes long to send the second
  const studio = await makeStudio()
  const account = await startFakeLlmServer({
    script: [
      {
        kind: 'tool_calls',
        content: 'I will add a phone number, then the city of each client.',
        calls: [
          {
            name: 'sovrium_add_field',
            arguments: { entity: 'Clients', name: 'Phone', kind: 'phone' },
          },
        ],
      },
      {
        kind: 'tool_calls',
        calls: [
          {
            name: 'sovrium_add_field',
            arguments: { entity: 'Clients', name: 'City', kind: 'text' },
          },
        ],
        pacing: { chunkDelayMs: 30_000 },
      },
      { kind: 'text', content: 'Your clients now have a phone number and a city.' },
    ],
  })
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    await chooseAccount(builder, account)
    builder.send({
      type: 'message',
      id: TURN,
      text: 'Add a phone number and a city to my clients',
    })
    await builder.waitFor('the first change', isType('change'))
    // POSITIVE CONTROL: the account's second answer is under way
    await expect.poll(() => account.requests().length, { timeout: 15_000 }).toBe(2)

    // WHEN: the desktop says no AI may be used now
    builder.send({ type: 'provider', provider: null })

    // THEN: the request ends at once, saying an AI must be chosen first
    const end = await builder.waitFor(
      'the request to end at once',
      (frame) => frame.turnId === TURN && ['error', 'done', 'stopped'].includes(String(frame.type)),
      { timeoutMs: 5000 }
    )
    expect(end).toMatchObject({ type: 'error', code: 'no-provider', turnId: TURN })
    // AND: the answer under way was cancelled
    await expect.poll(() => account.requests()[1]?.clientAborted, { timeout: 5000 }).toBe(true)
    // AND: the phone number made before stays, and the city is not added
    const after = await studioConfigText(studio)
    expect(after).toMatch(/Phone/)
    expect(after).not.toMatch(/City/)

    // WHEN: the person sends another request
    builder.send({ type: 'message', id: TURN_2, text: 'Add a city to my clients' })
    const next = await builder.waitFor('the answer to the next request', endOf(TURN_2))

    // THEN: it is answered that an AI must be chosen first, and nothing more reached the account
    expect(next).toMatchObject({ type: 'error', code: 'no-provider', turnId: TURN_2 })
    expect(account.requests()).toHaveLength(2)
  } finally {
    await builder.close()
    await account.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-098: the check words a refused address on this computer as a request does. */
async function expectCheckAccusesNobody(): Promise<void> {
  // GIVEN: a server of the person's own, listening on 127.0.0.1 alone, kept as
  //        https://localhost: that name may also reach an address nobody holds
  const studio = await makeStudio()
  const account = await startFakeLlmServer({ script: [], models: ['atelier-model'] })
  const checker = startBuilder(studio, ['assist', '--check'])
  try {
    checker.send({ type: 'hello', locale: 'en', transcriptDir: studio.transcriptDir })
    checker.send({
      type: 'provider',
      provider: {
        kind: 'openai-compatible',
        model: 'atelier-model',
        apiKey: ACCOUNT_KEY,
        baseUrl: account.baseUrl.replace('http://127.0.0.1', 'https://localhost'),
      },
    })

    // WHEN: the desktop checks that AI before keeping it
    checker.send({ type: 'check', id: TURN })
    const checked = await checker.waitFor('the check', isType('checked'))

    // THEN: it is refused, and nothing was sent to it
    expect(checked).toMatchObject({ id: TURN, ok: false, code: 'endpoint-untrusted' })
    expect(account.requests()).toHaveLength(0)
    // AND: no other user is accused, since none was seen
    expect(String(checked.text)).not.toMatch(/another user/i)
    // AND: it says what puts it right, as the answer to a request does
    expect(String(checked.text)).toMatch(/\b127\.0\.0\.1\b/)
  } finally {
    await checker.close()
    await account.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** The first change of a request: a phone number on each client. */
const ADDS_A_PHONE = {
  kind: 'tool_calls',
  calls: [
    { name: 'sovrium_add_field', arguments: { entity: 'Clients', name: 'Phone', kind: 'phone' } },
  ],
} as const

/** A second change the AI takes so long to send that the request is still running. */
const TAKES_LONG = {
  kind: 'tool_calls',
  calls: [
    { name: 'sovrium_add_field', arguments: { entity: 'Clients', name: 'City', kind: 'text' } },
  ],
  pacing: { chunkDelayMs: 30_000 },
} as const

type Script = Parameters<typeof startFakeLlmServer>[0]['script']

/** Play `play` in a window using the person's own account, which answers with `script`. */
async function onAccount(
  script: Script,
  locale: 'en' | 'fr',
  play: (builder: Builder, account: FakeLlmServer, studio: Studio) => Promise<void>
): Promise<void> {
  const studio = await makeStudio()
  const account = await startFakeLlmServer({ script })
  const builder = startBuilder(studio)
  try {
    builder.send({ type: 'hello', locale, transcriptDir: studio.transcriptDir })
    await builder.waitFor('ready', isType('ready'))
    await chooseAccount(builder, account)
    await play(builder, account, studio)
  } finally {
    await builder.close()
    await account.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** The error the request ends with once no AI may be used, and nothing else ends it. */
async function wordsOfTheEnd(builder: Builder): Promise<string> {
  const end = await builder.waitFor('the request to end', endOf(TURN), { timeoutMs: 10_000 })
  expect(end).toMatchObject({ type: 'error', code: 'no-provider', turnId: TURN })
  return String(end.text)
}

/** CLI-ASSIST-099: a request that changed the app never asks for the same message again. */
async function expectChangeToldWhenTheAiIsRemoved(): Promise<void> {
  // GIVEN: a request that made its first change and is waiting on the AI for the second
  await onAccount([ADDS_A_PHONE, TAKES_LONG], 'en', async (builder, account, studio) => {
    builder.send({ type: 'message', id: TURN, text: 'Add a phone number and a city to my clients' })
    await builder.waitFor('the first change', isType('change'))
    await expect.poll(() => account.requests().length, { timeout: 15_000 }).toBe(2)

    // WHEN: the desktop says no AI may be used now
    builder.send({ type: 'provider', provider: null })

    // THEN: the end says what was done, that it stays, and to ask only for what is missing
    const words = await wordsOfTheEnd(builder)
    expect(words).toMatch(/phone/i)
    expect(words).toMatch(/stays|kept/i)
    expect(words).toMatch(/only for what is missing/i)
    // AND: it says where an AI is chosen, and never to send the same message again
    expect(words).toMatch(/Settings/)
    expect(words).not.toMatch(/send your message/i)
    expect(await studioConfigText(studio)).toMatch(/Phone/)
  })

  // GIVEN: a request that made its first change, then asked a question, in a French window
  await onAccount(
    [
      ADDS_A_PHONE,
      {
        kind: 'tool_calls',
        calls: [{ name: 'sovrium_add_page', arguments: { entity: 'Customers' } }],
      },
    ],
    'fr',
    async (builder) => {
      builder.send({
        type: 'message',
        id: TURN,
        text: 'Ajoute un téléphone à mes clients, puis montre-les-moi',
      })
      const question = await builder.waitFor('a question', isType('question'))
      const choice = ((question.choices as readonly string[] | undefined) ?? [])[0]
      expect(choice, 'the question offers no choice').toBeDefined()
      // POSITIVE CONTROL: the change came before the question
      expect(builder.frames().filter(isType('change'))).toHaveLength(1)

      // WHEN: the AI is removed while the question waits, then the person taps an answer
      builder.send({ type: 'provider', provider: null })
      builder.send({
        type: 'message',
        id: TURN,
        text: choice!,
        inReplyTo: question.questionId,
      })

      // THEN: the same is said, in French
      const words = await wordsOfTheEnd(builder)
      expect(words).toMatch(/reste dans ton app/i)
      expect(words).toMatch(/seulement ce qui manque/i)
      expect(words).toMatch(/Réglages/)
      expect(words).not.toMatch(/renvoie ton message/i)
    }
  )
}

/** CLI-ASSIST-100: a request that changed nothing is to be sent again, and is told no change. */
async function expectNothingDoneIsSentAgain(): Promise<void> {
  // GIVEN: a request waiting on the AI for its first change
  await onAccount([TAKES_LONG], 'en', async (builder, account, studio) => {
    builder.send({ type: 'message', id: TURN, text: 'Add a city to my clients' })
    await expect.poll(() => account.requests().length, { timeout: 15_000 }).toBe(1)

    // WHEN: the desktop says no AI may be used now
    builder.send({ type: 'provider', provider: null })

    // THEN: the end says to choose an AI, then to send the message again
    const words = await wordsOfTheEnd(builder)
    expect(words).toMatch(/choose an AI/i)
    expect(words).toMatch(/send your message again/i)
    // AND: it names no change, since none was made
    expect(words).not.toMatch(/was done|stays in your app|what is missing/i)
    expect(builder.frames().filter(isType('change'))).toHaveLength(0)
    expect(await studioConfigText(studio)).not.toMatch(/City/)
  })
}

const LOCAL_MODEL = 'ministral-3:8b'

/** CLI-ASSIST-102: a call that fails is worded for the AI it was made to, not the one chosen since. */
async function expectFailureNamesTheAiThatFailed(): Promise<void> {
  // GIVEN: a request waiting on the person's own server
  const ollama = await startFakeLlmServer({
    script: [],
    ollama: { installed: [{ name: LOCAL_MODEL }] },
  })
  try {
    await onAccount([TAKES_LONG], 'en', async (builder, account) => {
      builder.send({ type: 'message', id: TURN, text: 'Add a city to my clients' })
      await expect.poll(() => account.requests().length, { timeout: 15_000 }).toBe(1)

      // WHEN: the person chooses Ollama meanwhile, then their own server goes away
      const from = builder.frames().length
      builder.send({
        type: 'provider',
        provider: { kind: 'ollama', baseUrl: ollama.ollamaUrl, model: LOCAL_MODEL },
      })
      await builder.waitFor('ready naming Ollama', isType('ready'), { from })
      // POSITIVE CONTROL: the request is still waiting on their own server
      expect(builder.frames().some(endOf(TURN))).toBe(false)
      await account.close()

      // THEN: the request ends saying that server is not answering
      const end = await builder.waitFor('the request to end', endOf(TURN), { timeoutMs: 15_000 })
      expect(end).toMatchObject({ type: 'error', code: 'provider-unreachable', turnId: TURN })
      // AND: Ollama, which was asked nothing, is not the one named
      expect(String(end.text)).not.toMatch(/Ollama/)
      expect(String(end.text)).toMatch(/on this computer is not answering/i)
      expect(ollama.requests()).toHaveLength(0)
    })
  } finally {
    await ollama.close()
  }
}

/** CLI-ASSIST-103: a request already sent to an AI is never said not to have been sent. */
async function expectNothingMoreWasSentSaid(): Promise<void> {
  // GIVEN: a request sent to the person's own server, which asked a question and changed nothing
  await onAccount(
    [
      {
        kind: 'tool_calls',
        calls: [{ name: 'sovrium_add_page', arguments: { entity: 'Customers' } }],
      },
    ],
    'en',
    async (builder, account) => {
      builder.send({ type: 'message', id: TURN, text: 'Show me my customers' })
      const question = await builder.waitFor('a question', isType('question'))
      const choice = ((question.choices as readonly string[] | undefined) ?? [])[0]
      expect(choice, 'the question offers no choice').toBeDefined()
      // POSITIVE CONTROL: the request reached that server, and changed nothing
      expect(account.requests()).toHaveLength(1)
      expect(builder.frames().filter(isType('change'))).toHaveLength(0)

      // WHEN: the person chooses an address Sovrium cannot verify, then taps an answer
      const from = builder.frames().length
      builder.send({
        type: 'provider',
        provider: {
          kind: 'openai-compatible',
          model: 'fake-model',
          apiKey: ACCOUNT_KEY,
          baseUrl: account.baseUrl.replace('http://127.0.0.1', 'https://localhost'),
        },
      })
      await builder.waitFor('the choice to be refused', isType('error'), { from })
      builder.send({ type: 'message', id: TURN, text: choice!, inReplyTo: question.questionId })

      // THEN: the request ends saying that nothing more was sent
      const end = await builder.waitFor('the request to end', endOf(TURN), { timeoutMs: 10_000 })
      expect(end).toMatchObject({ type: 'error', code: 'endpoint-untrusted', turnId: TURN })
      expect(String(end.text)).toMatch(/nothing more was sent/i)
      // AND: it was so
      expect(account.requests()).toHaveLength(1)

      // WHEN: the person sends a new request, which reaches no AI
      builder.send({ type: 'message', id: TURN_2, text: 'Add a city to my clients' })

      // THEN: that one is still said not to have been sent
      const next = await builder.waitFor('the new request to end', endOf(TURN_2))
      expect(String(next.text)).toMatch(/nothing was sent/i)
    }
  )
}

test.describe('US-CLI-COMMANDS-ASSIST-NO-AI: the builder when no AI may be used now', () => {
  test(
    'CLI-ASSIST-062: should drop the AI in use when the desktop says no AI may be used, and send it nothing more',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own account in use, which answered a first request
      // WHEN: the desktop says no AI may be used now, then the person sends a request
      // THEN: a ready names no provider, the request is refused no-provider, and the account gets nothing
      await expectNoAiDropsTheAccount()
    }
  )

  test(
    'CLI-ASSIST-063: should stop a running request at once when the desktop says no AI may be used, keep what it did, and send that AI nothing more',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request of two changes running with the person's own account, past its first change
      // WHEN: the desktop says no AI may be used now
      // THEN: the request ends at once no-provider, the first change stays, the account gets nothing more
      await expectNoAiStopsTheRunningRequest()
    }
  )

  test.fixme(
    'CLI-ASSIST-098: should say of an AI on this computer whose address could not be verified, when it is checked, what a request would say, and never that another user runs it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own server, kept at a name Sovrium cannot verify
      // WHEN: the desktop checks it before keeping it
      // THEN: the refusal says what puts it right, and accuses no other user
      await expectCheckAccusesNobody()
    }
  )

  test(
    'CLI-ASSIST-099: should say what was done, that it stays and to ask only for what is missing, when no AI may be used any more during a request that had already changed the app, in the language of the person',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request past its first change, waiting on its AI or on the person's answer
      // WHEN: the desktop says no AI may be used now
      // THEN: the end names the change and asks only for what is missing, never for the same message
      await expectChangeToldWhenTheAiIsRemoved()
    }
  )

  test(
    'CLI-ASSIST-100: should ask for the message again when no AI may be used any more during a request that had changed nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request waiting on its AI, before any change
      // WHEN: the desktop says no AI may be used now
      // THEN: the end says to choose an AI, then to send the message again
      await expectNothingDoneIsSentAgain()
    }
  )

  test(
    'CLI-ASSIST-102: should word a call that failed for the AI it was made to, when the person chose another AI meanwhile',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request waiting on the person's own server
      // WHEN: they choose Ollama, then that server goes away
      // THEN: the end says that server is not answering, and does not name Ollama
      await expectFailureNamesTheAiThatFailed()
    }
  )

  test(
    'CLI-ASSIST-103: should say that nothing more was sent, never that nothing was, when an AI is refused for a request an earlier AI already received',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request sent to an AI, which asked a question before any change
      // WHEN: the person chooses an AI that is refused, then answers
      // THEN: the end says nothing more was sent; a new request is still said not to have been sent
      await expectNothingMoreWasSentSaid()
    }
  )

  test(
    'CLI-ASSIST-NO-AI-REGRESSION: the builder drops the AI in use and stops its request when no AI may be used',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-ASSIST-062: no AI drops the account, and the next request is refused', async () => {
        await expectNoAiDropsTheAccount()
      })

      await test.step('CLI-ASSIST-063: no AI stops the running request at once, keeping what it did', async () => {
        await expectNoAiStopsTheRunningRequest()
      })

      await test.step('CLI-ASSIST-099: a request that had changed the app says what was done, and asks only for what is missing', async () => {
        await expectChangeToldWhenTheAiIsRemoved()
      })

      await test.step('CLI-ASSIST-100: a request that had changed nothing is to be sent again', async () => {
        await expectNothingDoneIsSentAgain()
      })

      await test.step('CLI-ASSIST-102: a call that failed is worded for the AI it was made to, not the one chosen since', async () => {
        await expectFailureNamesTheAiThatFailed()
      })

      await test.step('CLI-ASSIST-103: a request an AI already received is said to have been sent nothing more', async () => {
        await expectNothingMoreWasSentSaid()
      })
    }
  )
})
