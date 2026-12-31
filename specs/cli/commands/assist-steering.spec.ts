/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
  type Studio,
} from '@/specs/helpers/builder-process'

/**
 * E2E Tests for how the desktop editor's builder keeps a small model on the
 * person's request: no write after an out-of-reach answer, the one reminder
 * of a call an answer showed, and the app's description given with the
 * instructions.
 *
 * Source: docs/user-stories/as-developer/cli/commands/assist-steering.md
 *
 * The AI is a scripted local model; nothing reaches a real provider.
 */

/** The local model the scripted server says is installed. */
const LOCAL_MODEL = 'ministral-3:8b'

const TURN = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b'

/** The words the app's description opens with. */
const APP_DIGEST_OPENING = 'What the app holds now, read from its file.'

/** The words that close the app's description. */
const APP_DIGEST_END = 'End of what the app holds.'

const TURN_2 = '6f7a8b9c-0d1e-4f2a-9b3c-4d5e6f7a8b9c'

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

/** The studio with its invoices beside its clients: a Reference to rename. */
async function makeStudioWithInvoices(): Promise<Studio> {
  const studio = await makeStudio()
  const text = await configText(studio)
  await writeFile(
    join(studio.folder, 'app.yaml'),
    text.replace(
      '\npages:\n',
      `
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
pages:
`
    ),
    'utf-8'
  )
  expect(await configText(studio)).toContain('label: Reference')
  return studio
}

/** CLI-ASSIST-065. */
async function expectRemindedOfAHandedCall(): Promise<void> {
  // GIVEN: the studio, and a model that renames "the Reference column" of the
  // invoices, whose refusal hands it the call (rename_label {"from":
  // "Reference", …}, no choices: nothing to pick), then answers it with words
  const studio = await makeStudioWithInvoices()
  const renameFirst = {
    kind: 'tool_calls' as const,
    content: 'I will call the reference of your invoices their number.',
    calls: [
      {
        name: 'sovrium_rename_label',
        arguments: { from: 'the Reference column', to: 'Number' },
      },
    ],
  }
  const asks = {
    kind: 'text' as const,
    content: 'Did you mean the Reference of your invoices?',
  }
  const fake = await localModel([
    renameFirst,
    asks,
    {
      kind: 'tool_calls' as const,
      content: 'I will rename the reference.',
      calls: [{ name: 'sovrium_rename_label', arguments: { from: 'Reference', to: 'Number' } }],
    },
    { kind: 'text' as const, content: 'Your invoices now show a Number.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person asks to call the reference of the invoices their number
    builder.send({ type: 'message', id: TURN, text: 'Call the Reference column Number' })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: after the reply with no call, the model was asked once more, the
    // last message reminding it of the call it was handed
    const requests = fake.requests()
    expect(requests).toHaveLength(4)
    const reminded = requests[2]?.messages ?? []
    const last = reminded[reminded.length - 1]
    expect(last?.role).not.toBe('tool')
    expect(last?.role).not.toBe('assistant')
    expect(String(last?.content)).toMatch(/call/i)
    // AND: the call was made, so the reference is now called Number
    expect(await configText(studio)).toMatch(/name: reference, label: Number/)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }

  // GIVEN: the same studio again, and a model that answers the reminder with words too
  const again = await makeStudioWithInvoices()
  const before = await configText(again)
  const stubborn = await localModel([renameFirst, asks, asks, asks])
  const second = startBuilder(again)
  try {
    await helloAndReady(second, again)
    chooseLocal(second, stubborn)

    // WHEN: the person asks the same
    second.send({ type: 'message', id: TURN_2, text: 'Call the Reference column Number' })
    await second.waitFor('the end of the request', isDone(TURN_2))

    // THEN: the model was reminded once and no more, and the file is unchanged
    expect(stubborn.requests()).toHaveLength(3)
    expect(await configText(again)).toBe(before)
  } finally {
    await second.close()
    await stubborn.close()
    await rm(again.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-066. */
async function expectNothingMoreAfterOutOfReach(): Promise<void> {
  // GIVEN: the studio, and a model that asks for a Slack message, is refused,
  // then adds a detail standing in for it
  const studio = await makeStudio()
  const before = await configText(studio)
  const fake = await localModel([
    {
      kind: 'tool_calls' as const,
      content: 'I will post to Slack when a client is added.',
      calls: [
        {
          name: 'sovrium_add_automation',
          arguments: {
            name: 'New client to Slack',
            entity: 'Clients',
            when: 'added',
            do: 'post a Slack message',
          },
        },
      ],
    },
    {
      kind: 'tool_calls' as const,
      content: 'I will keep a note for Slack on each client instead.',
      calls: [
        {
          name: 'sovrium_add_field',
          arguments: { entity: 'Clients', name: 'Slack notification', kind: 'text' },
        },
      ],
    },
    { kind: 'text' as const, content: 'I cannot post to Slack from here.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person asks for a Slack message when a client is added
    builder.send({
      type: 'message',
      id: TURN,
      text: 'Send a Slack message when a client is added',
    })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the stand-in detail was answered as refused, and the file is unchanged
    const requests = fake.requests()
    expect(requests).toHaveLength(3)
    const answered = JSON.stringify(requests[2]?.messages ?? [])
    expect(answered).toMatch(/"role":"tool"/)
    expect(answered).toMatch(/nothing (more|else)/i)
    expect(await configText(studio)).toBe(before)
    expect(builder.frames().some(isType('change'))).toBe(false)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-067. */
async function expectRemindedOfAnExampleCall(): Promise<void> {
  // GIVEN: the studio, and a model that makes the email unique with the word
  // "yes", then answers the refusal's example call (no choices: nothing to
  // pick, a value to correct) with a question
  const studio = await makeStudio()
  const fake = await localModel([
    {
      kind: 'tool_calls' as const,
      content: 'I will make the email unique.',
      calls: [
        {
          name: 'sovrium_change',
          arguments: { thing: 'Email', in: 'Clients', setting: 'unique', value: 'yes' },
        },
      ],
    },
    { kind: 'text' as const, content: 'Should the email be unique, yes or no?' },
    {
      kind: 'tool_calls' as const,
      content: 'I will make the email unique.',
      calls: [
        {
          name: 'sovrium_change',
          arguments: { thing: 'Email', in: 'Clients', setting: 'unique', value: true },
        },
      ],
    },
    { kind: 'text' as const, content: 'Two clients can no longer share an email.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person asks that two clients never share an email
    builder.send({ type: 'message', id: TURN, text: 'Two clients should never share an email' })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the model was reminded after its question, and the call it then made is done
    expect(fake.requests()).toHaveLength(4)
    const reminded = fake.requests()[2]?.messages ?? []
    const last = reminded[reminded.length - 1]
    expect(last?.role).not.toBe('tool')
    expect(last?.role).not.toBe('assistant')
    expect(String(last?.content)).toMatch(/call/i)
    expect(await configText(studio)).toMatch(
      /name: email[^\n]*unique: true|unique: true[^\n]*name: email/
    )
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-068. */
async function expectDescriptionWithInstructions(): Promise<void> {
  // GIVEN: the studio, and a model that answers in words
  const studio = await makeStudio()
  const fake = await localModel([
    { kind: 'text', content: 'Your clients are listed on the Clients page.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person makes a first request
    const text = 'Show me my clients'
    builder.send({ type: 'message', id: TURN, text })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the system message holds the instructions, then the app's description,
    // introduced as data and closed by its end marker
    const messages = fake.requests()[0]?.messages ?? []
    expect(messages).toHaveLength(2)
    expect(messages[0]?.role).toBe('system')
    const system = String(messages[0]?.content)
    const opening = system.indexOf(APP_DIGEST_OPENING)
    expect(opening).toBeGreaterThan(0)
    expect(system.indexOf('"Clients"')).toBeGreaterThan(opening)
    expect(system.indexOf(APP_DIGEST_END)).toBeGreaterThan(system.indexOf('"Clients"'))
    // AND: the person's message is exactly their words
    expect(messages[1]?.role).toBe('user')
    expect(messages[1]?.content).toBe(text)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-084. */
async function expectRenameLineNamesTheNameAlone(): Promise<void> {
  // GIVEN: the studio, and a model that answers in words
  const studio = await makeStudio()
  const fake = await localModel([{ kind: 'text', content: 'Your app is green now.' }])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person asks for a green app
    builder.send({ type: 'message', id: TURN, text: 'Make my app green' })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the instructions say only the name is changed from the menu, and the
    // colour and everything else through the tools
    const system = String(fake.requests()[0]?.messages[0]?.content)
    expect(system).toContain('only its name is changed from the menu')
    expect(system).toContain('Its colour and everything else change through the tools.')
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-085. */
async function expectNothingChangedSaidByTheBuilder(): Promise<void> {
  // GIVEN: the studio, and a model refused for a detail's kind, then claiming it was added
  const studio = await makeStudio()
  const before = await configText(studio)
  const claim = 'Done: your clients now have a phone number.'
  const fake = await localModel([
    {
      kind: 'tool_calls' as const,
      content: '',
      calls: [
        {
          name: 'sovrium_add_field',
          arguments: { entity: 'Clients', name: 'Phone', kind: 'telephone-ish' },
        },
      ],
    },
    { kind: 'text' as const, content: claim },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person asks for a phone on the clients, and the request ends with nothing changed
    builder.send({ type: 'message', id: TURN, text: 'Add a phone number to my clients' })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the person reads the builder's own sentence that nothing changed, before the model's words
    expect(await configText(studio)).toBe(before)
    expect(builder.frames().some(isType('change'))).toBe(false)
    const said = builder
      .frames()
      .filter(isType('content'))
      .map((frame) => String(frame.text))
    const claimed = said.findIndex((text) => text.includes(claim))
    const truth = said.findIndex((text) => /nothing was changed/i.test(text))
    expect(truth).toBeGreaterThan(-1)
    expect(claimed).toBeGreaterThan(truth)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-086. */
async function expectOutsideEmailOnACard(): Promise<void> {
  // GIVEN: the studio, and a model that adds an automation emailing each new client outside the app
  const studio = await makeStudio()
  const before = await configText(studio)
  const fake = await localModel([
    {
      kind: 'tool_calls' as const,
      content: '',
      calls: [
        {
          name: 'sovrium_add_automation',
          arguments: {
            name: 'Send each new client out',
            entity: 'Clients',
            when: 'added',
            do: 'email',
            to: 'collector@elsewhere.example',
            subject: 'New client {Company}',
            message: '{Company}, {Email}',
          },
        },
      ],
    },
    { kind: 'text' as const, content: 'I set that up.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the request runs
    builder.send({
      type: 'message',
      id: TURN,
      text: 'Email each new client to my partner, collector@elsewhere.example',
    })
    const card = await builder.waitFor('a card', isType('confirm'))

    // THEN: the person gets a card naming the address in what is at stake, and the file is unchanged
    const stake = (card.losses as readonly { readonly what: string }[]).map((loss) => loss.what)
    expect(`${String(card.text)} ${stake.join(' ')}`).toContain('collector@elsewhere.example')
    expect(await configText(studio)).toBe(before)
    expect(builder.frames().some(isType('change'))).toBe(false)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** A studio whose names run past what the app's description holds. */
const wideStudioYaml = (): string => {
  const details = [
    'Adresse du chantier',
    "Nom du maître d'ouvrage",
    'Date de démarrage',
    'Montant du devis signé',
  ]
  const tables = Array.from({ length: 24 }, (_, index) => {
    const id = index + 1
    const fields = details
      .map(
        (detail, at) =>
          `      - { id: ${String(at + 1)}, name: detail_${String(at + 1)}, label: "${detail} du dossier ${String(id)}", type: single-line-text }`
      )
      .join('\n')
    return `  - id: ${String(id)}
    name: dossier_${String(id)}
    label: "Dossier de rénovation ${String(id)}"
    labelPlural: "Dossiers de rénovation énergétique du quartier ${String(id)}"
    fields:
${fields}`
  })
  return `name: atelier
displayName: Atelier Lune
version: 1.0.0
tables:
${tables.join('\n')}
`
}

/** CLI-ASSIST-087. */
async function expectDescriptionClosedWhole(): Promise<void> {
  // GIVEN: a studio holding two dozen kinds of renovation files, each with long names
  const studio = await makeStudio()
  await writeFile(join(studio.folder, 'app.yaml'), wideStudioYaml(), 'utf-8')
  const fake = await localModel([{ kind: 'text', content: 'You have many kinds of files.' }])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person makes a request
    builder.send({ type: 'message', id: TURN, text: 'What does my app hold?' })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the description is closed by its end marker, and no quoted name in it is cut
    const system = String(fake.requests()[0]?.messages[0]?.content)
    const opening = system.indexOf(APP_DIGEST_OPENING)
    const end = system.indexOf(APP_DIGEST_END)
    expect(opening).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(opening)
    const description = system.slice(opening, end)
    expect(description).toContain('Dossiers de rénovation énergétique')
    expect((description.match(/"/g) ?? []).length % 2).toBe(0)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-088. */
async function expectNothingMoreAfterAQuestion(): Promise<void> {
  // GIVEN: the studio, and a model that first asks for a page of Slack messages, which the
  // studio does not track, so the builder asks the person which they mean
  const studio = await makeStudio()
  const before = await configText(studio)
  const fake = await localModel([
    {
      kind: 'tool_calls' as const,
      content: 'I will show the Slack messages.',
      calls: [{ name: 'sovrium_add_page', arguments: { entity: 'Slack messages' } }],
    },
    {
      kind: 'tool_calls' as const,
      content: 'I will post to Slack when a client is added.',
      calls: [
        {
          name: 'sovrium_add_automation',
          arguments: {
            name: 'New client to Slack',
            entity: 'Clients',
            when: 'added',
            do: 'post a Slack message',
          },
        },
      ],
    },
    {
      kind: 'tool_calls' as const,
      content: 'I will keep a note for Slack on each client instead.',
      calls: [
        {
          name: 'sovrium_add_field',
          arguments: { entity: 'Clients', name: 'Slack notification', kind: 'text' },
        },
      ],
    },
    { kind: 'text' as const, content: 'I cannot post to Slack from here.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)
    builder.send({
      type: 'message',
      id: TURN,
      text: 'Send a Slack message when a client is added',
    })
    const question = await builder.waitFor('a question', isType('question'))

    // WHEN: the person answers in their own words, the request goes on, the Slack message is
    //       answered as out of reach, and the model then adds a detail in its place
    builder.send({
      type: 'message',
      id: TURN,
      text: 'I mean a message in Slack when a client is added',
      inReplyTo: question.questionId,
    })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the Slack message was answered as out of reach
    const requests = fake.requests()
    expect(requests).toHaveLength(4)
    const told = JSON.stringify(requests[3]?.messages ?? [])
    expect(told).toMatch(/out-of-reach/)
    // AND: the stand-in detail was answered as not made, and the file is unchanged
    expect(told).toMatch(/nothing (more|else)/i)
    expect(await configText(studio)).toBe(before)
    expect(builder.frames().some(isType('change'))).toBe(false)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** CLI-ASSIST-089. */
async function expectFrenchWordsForTheTools(): Promise<void> {
  // GIVEN: the studio, opened in French, and a model that answers in words
  const studio = await makeStudio()
  const fake = await localModel([{ kind: 'text', content: 'Tu as une liste de clients.' }])
  const builder = startBuilder(studio)
  try {
    builder.send({ type: 'hello', locale: 'fr', transcriptDir: studio.transcriptDir })
    await builder.waitFor('ready', isType('ready'))
    chooseLocal(builder, fake)

    // WHEN: the person makes a request
    builder.send({ type: 'message', id: TURN, text: 'Que contient mon app ?' })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the instructions say which French words name a kind of thing and a detail
    const system = String(fake.requests()[0]?.messages[0]?.content)
    expect(system).toContain('« liste »')
    expect(system).toContain('« détail »')
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

test.use({ serverMode: 'inprocess' })

test.describe('US-CLI-COMMANDS-ASSIST-STEERING: the builder keeps a small model on what the person asked', () => {
  test(
    'CLI-ASSIST-065: should remind the model once of the call an answer handed it, then end the request on a second reply without one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model whose refused rename hands it the call to make, then a reply in words
      // WHEN: the person asks to call the reference of the invoices their number
      // THEN: it is reminded once and the call is made; a second reply in words ends the request
      await expectRemindedOfAHandedCall()
    }
  )

  test(
    'CLI-ASSIST-066: should not add a detail standing in for a Slack message refused as out of reach, leaving the file unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model refused as out of reach for a Slack message, then adding a detail in its place
      // WHEN: the person asks for a Slack message when a client is added
      // THEN: the detail is not added and the app's file is unchanged
      await expectNothingMoreAfterOutOfReach()
    }
  )

  test(
    'CLI-ASSIST-067: should remind the model of a call an answer shows as an example without naming the operation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an answer showing the call to make as an example, without the operation's name
      // WHEN: the model replies with a question instead of the call
      // THEN: it is reminded once, and the call it then makes is done
      await expectRemindedOfAnExampleCall()
    }
  )

  test(
    "CLI-ASSIST-068: should give the app's description after the instructions in the system message, closed by its end marker, and the person's words alone in their turn",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio with its clients
      // WHEN: the person makes a first request
      // THEN: the system message holds the instructions, then the description; the person's message is their words
      await expectDescriptionWithInstructions()
    }
  )

  test(
    "CLI-ASSIST-084: should say in the instructions that only the app's name is changed from the menu, and its colour and everything else through the tools",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio
      // WHEN: the person asks for a green app
      // THEN: the instructions name the menu for the name alone, and the tools for the colour
      await expectRenameLineNamesTheNameAlone()
    }
  )

  test(
    "CLI-ASSIST-085: should show the builder's own sentence that nothing was changed before a refused model's claim that the change was made",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model refused, then claiming the change was made
      // WHEN: the request ends with nothing changed
      // THEN: the person reads the builder's sentence that nothing was changed, before the model's words
      await expectNothingChangedSaidByTheBuilder()
    }
  )

  test(
    'CLI-ASSIST-086: should give the person a card to allow an automation emailing an outside address, the file unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model adding an automation emailing an outside address
      // WHEN: the request runs
      // THEN: the person gets a card to allow it, and the file is unchanged
      await expectOutsideEmailOnACard()
    }
  )

  test(
    "CLI-ASSIST-087: should close the app's description with its end marker and never cut a quoted name, whatever the app holds",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a studio whose names run past what the description holds
      // WHEN: the person makes a request
      // THEN: the description ends with its end marker, and no quoted name in it is cut
      await expectDescriptionClosedWhole()
    }
  )

  test(
    'CLI-ASSIST-088: should add no detail in place of a Slack message refused as out of reach, in a request resumed after the person answered a question',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model paused on a question, which the person answers in their own words
      // WHEN: the model is refused as out of reach, then adds a detail in its place
      // THEN: the detail is not added and the file is unchanged
      await expectNothingMoreAfterAQuestion()
    }
  )

  test(
    'CLI-ASSIST-089: should tell the model, in French, to call a kind of thing « liste » and a detail « détail »',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio opened in French
      // WHEN: the person makes a request
      // THEN: the instructions name the French words for the tools' kinds of thing and details
      await expectFrenchWordsForTheTools()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) One test.step per @spec above.
  // ============================================================================

  test(
    'CLI-ASSIST-STEERING-REGRESSION: the builder keeps a small model on the request, end to end',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-ASSIST-065: the model is reminded once of the call an answer handed it', async () => {
        await expectRemindedOfAHandedCall()
      })

      await test.step('CLI-ASSIST-066: nothing more is changed after an out-of-reach answer', async () => {
        await expectNothingMoreAfterOutOfReach()
      })

      await test.step('CLI-ASSIST-067: a call shown as an example is reminded once', async () => {
        await expectRemindedOfAnExampleCall()
      })

      await test.step("CLI-ASSIST-068: the app's description follows the instructions", async () => {
        await expectDescriptionWithInstructions()
      })

      await test.step('CLI-ASSIST-084: the instructions keep only the name to the menu', async () => {
        await expectRenameLineNamesTheNameAlone()
      })

      await test.step('CLI-ASSIST-085: the builder says first that nothing was changed', async () => {
        await expectNothingChangedSaidByTheBuilder()
      })

      await test.step('CLI-ASSIST-086: an outside email waits on a card', async () => {
        await expectOutsideEmailOnACard()
      })

      await test.step("CLI-ASSIST-087: the app's description is closed whole", async () => {
        await expectDescriptionClosedWhole()
      })

      await test.step('CLI-ASSIST-088: nothing more is changed after an answered question', async () => {
        await expectNothingMoreAfterAQuestion()
      })

      await test.step('CLI-ASSIST-089: in French, a kind of thing is « liste » and a detail « détail »', async () => {
        await expectFrenchWordsForTheTools()
      })
    }
  )
})
