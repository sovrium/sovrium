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
  studioConfigText as configText,
  type Builder,
  type Frame,
} from '@/specs/helpers/builder-process'
import {
  signatureContent,
  startStrictSigningProvider,
} from '@/specs/helpers/signed-tool-call-provider'

/**
 * E2E Tests for the guided mode of the desktop editor's builder: an operation's
 * choices become a question with the window's chips, and the person's tap
 * makes the call, not the model.
 *
 * Source: docs/user-stories/as-developer/cli/commands/assist-guided.md
 * The operations' choices: specs/ai/edit-operations-choices.spec.ts
 *
 * The AI is a scripted local model; nothing reaches a real provider.
 */

/** The local model the scripted server says is installed. */
const LOCAL_MODEL = 'ministral-3:8b'

const TURN = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b'

const isDone = (turnId: string) => (frame: Frame) =>
  frame.type === 'done' && frame.turnId === turnId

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

/** The model asks for a page of customers in the studio, which keeps clients only. */
const PAGE_OF_CUSTOMERS = {
  kind: 'tool_calls' as const,
  content: '',
  calls: [{ name: 'sovrium_add_page', arguments: { entity: 'Customers' } }],
}

const asksCustomers = (builder: Builder): void =>
  builder.send({ type: 'message', id: TURN, text: 'Show me my customers' })

const labelsOf = (question: Frame): readonly string[] =>
  Array.isArray(question.choices) ? question.choices.map(String) : []

/** CLI-ASSIST-080. */
async function expectChoicesBecomeAQuestion(): Promise<void> {
  // GIVEN: the studio, and a model that asks for a page of customers
  const studio = await makeStudio()
  const before = await configText(studio)
  const fake = await localModel([PAGE_OF_CUSTOMERS])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the operation answers with the clients and adding customers as new
    asksCustomers(builder)
    const question = await builder.waitFor('a question', isType('question'))

    // THEN: the window gets a question with those two choices; nothing changed;
    // the model is not asked again
    expect(question.turnId).toBe(TURN)
    const labels = labelsOf(question)
    expect(labels).toHaveLength(2)
    expect(labels[0]).toBe('Clients')
    expect(labels[1]).toContain('Customers')
    expect(await configText(studio)).toBe(before)
    expect(fake.requests()).toHaveLength(1)
    expect(builder.frames().some(isType('change'))).toBe(false)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-081. */
async function expectTapMakesTheCall(): Promise<void> {
  // GIVEN: the question offering the clients and adding customers as new
  const studio = await makeStudio()
  const fake = await localModel([
    PAGE_OF_CUSTOMERS,
    { kind: 'text' as const, content: 'Your customers are now kept in the app.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)
    asksCustomers(builder)
    const question = await builder.waitFor('a question', isType('question'))
    const label = labelsOf(question).find((choice) => choice.includes('Customers'))
    expect(label).toBeDefined()

    // WHEN: the person taps adding customers as new
    builder.send({ type: 'message', id: TURN, text: label!, inReplyTo: question.questionId })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: customers are added, a change is shown, and the model was asked once
    // more, reading that call and its answer
    expect(await configText(studio)).toMatch(/labelPlural: Customers|name: customers/)
    expect(builder.frames().some(isType('change'))).toBe(true)
    expect(fake.requests()).toHaveLength(2)
    const read = JSON.stringify(fake.requests()[1]?.messages ?? [])
    expect(read).toContain('add_entities')
    expect(read).toMatch(/"role":"tool"/)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** The request over, whether it reached its end or was cut short by an error. */
const isOver = (frame: Frame): boolean =>
  (frame.type === 'done' || frame.type === 'error') && frame.turnId === TURN

/** CLI-ASSIST-092. */
async function expectTapGoesOnWithSignedCalls(): Promise<void> {
  // GIVEN: the person's own Gemini account, which signs its calls and refuses one
  // that comes back unsigned, and the same question
  const studio = await makeStudio()
  const gemini = await startStrictSigningProvider({
    model: 'gemini-3.8-flash',
    turns: [
      { calls: PAGE_OF_CUSTOMERS.calls },
      { text: 'Your customers are now kept in the app.' },
    ],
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
        baseUrl: gemini.baseUrl,
      },
    })
    asksCustomers(builder)
    const question = await builder.waitFor('a question', isType('question'))
    const label = labelsOf(question).find((choice) => choice.includes('Customers'))
    expect(label).toBeDefined()

    // WHEN: the person taps adding customers as new
    builder.send({ type: 'message', id: TURN, text: label!, inReplyTo: question.questionId })
    const end = await builder.waitFor('the end of the request', isOver)

    // THEN: the choice was made once, and the request went on to its end
    expect(builder.frames().filter(isType('change'))).toHaveLength(1)
    expect(await configText(studio)).toMatch(/labelPlural: Customers|name: customers/)
    expect(end).toMatchObject({ type: 'done' })

    // AND: the model was asked once more, reading what the person chose and what
    // was done, in the answer to the one call it made
    expect(gemini.requests()).toHaveLength(2)
    const sent = gemini.requests()[1]?.messages ?? []
    const calls = sent.flatMap((message) => message.tool_calls ?? [])
    expect(calls.map((call) => call.function?.name)).toEqual(['sovrium_add_page'])
    expect(calls[0]?.extra_content).toEqual(signatureContent(`signed:${String(calls[0]?.id)}`))
    const answers = JSON.stringify(sent.filter((message) => message.role === 'tool'))
    expect(answers).toContain(label!)
    expect(answers).toContain('add_entities')
  } finally {
    await builder.close()
    await gemini.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-082 and CLI-ASSIST-083. */
async function expectWordsGoToTheModel(late: boolean): Promise<void> {
  // GIVEN: the question offering the clients and adding customers as new
  const studio = await makeStudio()
  const before = await configText(studio)
  const fake = await localModel([
    PAGE_OF_CUSTOMERS,
    { kind: 'text' as const, content: 'Which suppliers do you mean?' },
    { kind: 'text' as const, content: 'Tell me which one you mean.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)
    asksCustomers(builder)
    const question = await builder.waitFor('a question', isType('question'))
    const label = labelsOf(question).find((choice) => choice.includes('Customers'))
    expect(label).toBeDefined()

    // WHEN: the person writes words that are not one of the choices
    const words = 'No, I meant the people who supply my paper'
    builder.send({ type: 'message', id: TURN, text: words, inReplyTo: question.questionId })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the builder made nothing itself, and the model read those words
    expect(fake.requests()).toHaveLength(2)
    expect(JSON.stringify(fake.requests()[1]?.messages ?? [])).toContain(words)
    expect(await configText(studio)).toBe(before)

    if (late) {
      // WHEN: a choice's label is sent for the question after it closed
      const doneFrames = builder.frames().filter(isDone(TURN)).length
      builder.send({ type: 'message', id: TURN, text: label!, inReplyTo: question.questionId })
      await builder.waitFor(
        'the end of the late answer',
        (frame) => isDone(TURN)(frame) && builder.frames().filter(isDone(TURN)).length > doneFrames
      )

      // THEN: the builder made nothing itself, and the file is unchanged
      expect(fake.requests()).toHaveLength(3)
      expect(await configText(studio)).toBe(before)
    }
    expect(builder.frames().some(isType('change'))).toBe(false)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

test.use({ serverMode: 'inprocess' })

test.describe('US-CLI-COMMANDS-ASSIST-GUIDED: the builder asks the person with choices, and the tap makes the call', () => {
  test(
    'CLI-ASSIST-080: should send the window a question with the offered choices, the file unchanged, without asking the model again',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model that asks for a page of a kind the app does not have
      // WHEN: the answer offers the kinds it has and adding it as new
      // THEN: the window gets a question with those choices; the file is unchanged; the model is not asked again
      await expectChoicesBecomeAQuestion()
    }
  )

  test(
    'CLI-ASSIST-081: should make the call of the choice the person taps, show a change, and ask the model once with that call and its answer',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: that question
      // WHEN: the person taps one choice
      // THEN: its call is made, a change is shown, and the model is asked once with the call and its answer
      await expectTapMakesTheCall()
    }
  )

  test(
    'CLI-ASSIST-082: should make nothing itself when the person writes words that are not one of the choices, the model reading those words',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: that question
      // WHEN: the person writes words that are not one of the choices
      // THEN: the builder makes nothing itself and the model reads those words
      await expectWordsGoToTheModel(false)
    }
  )

  test(
    "CLI-ASSIST-083: should make nothing itself when a choice's label is sent for a question that has closed, the file unchanged",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request whose question has closed
      // WHEN: a choice's label is sent for it
      // THEN: the builder makes nothing itself and the file is unchanged
      await expectWordsGoToTheModel(true)
    }
  )

  test(
    'CLI-ASSIST-092: should make the choice once and go on to the end of the request when the provider refuses a call it did not sign, sending back only calls the model made',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: that question, asked by a provider that signs its calls
      // WHEN: the person taps one choice
      // THEN: it is made once, the request ends, and the only call sent back is the model's own, signed
      await expectTapGoesOnWithSignedCalls()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) One test.step per @spec above.
  // ============================================================================

  test(
    'CLI-ASSIST-GUIDED-REGRESSION: choices become a question, and the tap makes the call',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-ASSIST-080: the choices become a question', async () => {
        await expectChoicesBecomeAQuestion()
      })

      await test.step("CLI-ASSIST-081: the tap makes the choice's call", async () => {
        await expectTapMakesTheCall()
      })

      await test.step('CLI-ASSIST-082: other words go to the model', async () => {
        await expectWordsGoToTheModel(false)
      })

      await test.step('CLI-ASSIST-083: a label for a closed question makes nothing', async () => {
        await expectWordsGoToTheModel(true)
      })

      await test.step('CLI-ASSIST-092: on a provider that signs its calls, the tap goes on with the calls the model made', async () => {
        await expectTapGoesOnWithSignedCalls()
      })
    }
  )
})
