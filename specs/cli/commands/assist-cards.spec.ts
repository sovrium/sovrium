/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startFakeLlmServer, type FakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import {
  ADD_DUE_DATE,
  goBackWithYes,
  isType,
  makeStudio as makeSharedStudio,
  startBuilder,
  studioConfigText,
  type Builder,
  type Frame,
  type Studio,
} from '@/specs/helpers/builder-process'

/**
 * E2E Tests for the builder's cards about what the app keeps, what it would send out and
 * what going back in History takes with it
 * (`sovrium assist --apps <list> --app <id>`)
 *
 * Source: docs/user-stories/as-developer/cli/commands/assist-cards.md
 * US: US-CLI-COMMANDS-ASSIST-CARDS
 * Contract: src/domain/models/api/config/builder-channel.ts (the frames, frozen)
 *
 * Each spec plays the desktop app's part for one window: it spawns the builder,
 * sends `hello`, chooses the scripted local model of `fake-llm-server.ts`, sends
 * one request, and reads the card the builder answers with. The app is a
 * two-person design studio's clients and invoices, where people sign in.
 */

test.use({ serverMode: 'inprocess' })

const LOCAL_MODEL = 'ministral-3:8b'
const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
const TURN_2 = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
const READ_ID = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'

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

/** The studio's accountant, an address no account of the app signs in with. */
const ACCOUNTANT = 'compta@cabinet-morel.example'

/** Record two of the studio's invoices in the app's own database. */
async function seedInvoices(studio: Studio): Promise<void> {
  const seedDir = join(studio.folder, 'seed')
  await mkdir(seedDir, { recursive: true })
  await writeFile(
    join(seedDir, 'invoices.yaml'),
    `records:
  - { key: f041, fields: { reference: F-2026-041, amount: 1800 } }
  - { key: f042, fields: { reference: F-2026-042, amount: 650 } }
`,
    'utf-8'
  )
  const dataDir = join(studio.folder, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand(
    'seed',
    [join(studio.folder, 'app.yaml'), '--table', 'invoices'],
    {
      env: {
        DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
        SOVRIUM_DATA_DIR: dataDir,
        AUTH_SECRET: 'atelier-lune-spec-secret-0001',
      },
    }
  )
  expect(seeded.exitCode, `seeding the invoices failed: ${seeded.stderr}`).toBe(0)
}

/** A word kept in an English window: the remembered card, then the same card replayed. */
async function expectWordKeptAsRememberedCard(): Promise<void> {
  // GIVEN: the studio in English, and a model that keeps the owner's word "Job" for the invoices
  const studio = await makeStudio()
  const fake = await localModel([
    {
      kind: 'tool_calls',
      calls: [
        {
          name: 'sovrium_remember',
          arguments: {
            term: 'Job',
            meaning: 'an invoice over 1,000 euros',
            for: 'Invoices',
          },
        },
      ],
    },
    { kind: 'text', content: 'Noted: a job is an invoice over 1,000 euros.' },
  ])
  const card =
    'Remembered: “Job” means an invoice over 1,000 euros.\nYou find it in the Context tab.'
  const first = startBuilder(studio)
  try {
    await helloAndReady(first, studio)
    chooseLocal(first, fake)

    // WHEN: the owner states the word while asking for something else
    first.send({
      type: 'message',
      id: TURN,
      text: 'A job is an invoice over 1,000 euros. How many jobs did we send this month?',
    })
    const change = await first.waitFor('the change card', isType('change'))
    await first.waitFor('the end of the request', isDone(TURN))

    // THEN: the card is the remembered line, then where to find it, on its own line
    expect(change.text).toBe(card)
    // AND: it offers no undo, has no page to show, and touched no record
    expect(change).not.toHaveProperty('undoable')
    expect(change.show).toBeUndefined()
    expect(change.touchedData).toBe(false)
  } finally {
    await first.close()
  }
  const again = startBuilder(studio)
  try {
    // WHEN: the window opens again and asks for the conversation
    await helloAndReady(again, studio)
    again.send({ type: 'read', id: READ_ID, what: 'conversation' })
    const replay = await again.waitFor('the conversation', isType('conversation'))

    // THEN: the same card is there, word for word
    const entries = (replay.entries ?? []) as ReadonlyArray<Frame>
    expect(entries.filter((entry) => entry.kind === 'change').map((entry) => entry.text)).toEqual([
      card,
    ])
  } finally {
    await again.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** A rule kept in a French window: the Retenu card. */
async function expectRuleKeptAsRetenuCard(): Promise<void> {
  // GIVEN: the studio in a French window, and a model that keeps a rule about the invoices
  const studio = await makeStudio()
  const fake = await localModel([
    {
      kind: 'tool_calls',
      calls: [
        {
          name: 'sovrium_remember',
          arguments: { rule: 'On n’envoie jamais de facture le dimanche', for: 'Invoices' },
        },
      ],
    },
    { kind: 'text', content: 'C’est noté : jamais de facture le dimanche.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio, 'fr')
    chooseLocal(builder, fake)

    // WHEN: the owner states the rule
    builder.send({
      type: 'message',
      id: TURN,
      text: 'On n’envoie jamais de facture le dimanche, retiens-le',
    })
    const change = await builder.waitFor('the change card', isType('change'))

    // THEN: the card is the rule as said, then where to find it, in French, as tu
    expect(change.text).toBe(
      'Retenu : On n’envoie jamais de facture le dimanche\nTu le retrouves dans l’onglet Contexte.'
    )
    // AND: it offers no undo and has no page to show
    expect(change).not.toHaveProperty('undoable')
    expect(change.show).toBeUndefined()
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** An automation emailing invoices to the accountant: the send-outside card, then a no. */
async function expectSendOutsideCardThenNothingOnNo(): Promise<void> {
  // GIVEN: two invoices, and a model that emails the accountant each new invoice
  const studio = await makeStudio()
  await seedInvoices(studio)
  const before = await configText(studio)
  const fake = await localModel([
    {
      kind: 'tool_calls',
      calls: [
        {
          name: 'sovrium_add_automation',
          arguments: {
            name: 'Tell the accountant',
            entity: 'Invoices',
            when: 'added',
            do: 'email',
            to: ACCOUNTANT,
            subject: 'New invoice {Reference}',
            message: 'Amount: {Amount}',
          },
        },
      ],
    },
    { kind: 'text', content: 'Your accountant will get each new invoice by email.' },
  ])
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)

    // WHEN: the person asks for it, and the engine holds the automation
    builder.send({
      type: 'message',
      id: TURN,
      text: 'Email my accountant each new invoice, at compta@cabinet-morel.example',
    })
    const confirm = await builder.waitFor('a confirmation card', isType('confirm'))

    // THEN: the card is the send-outside one, saying it starts only after a yes
    expect(confirm.kind).toBe('send-outside')
    expect(confirm.text).toBe(
      'This automation would email details of your records to an address outside your app, each time it runs. It starts only once you say yes.'
    )
    // AND: it counts the two invoices, with the address they would go to
    expect(confirm.losses).toEqual([
      expect.objectContaining({ what: expect.stringContaining(ACCOUNTANT), count: 2 }),
    ])
    // AND: nothing is written before the answer
    expect(await configText(studio)).toBe(before)

    // WHEN: the person says not now
    builder.send({ type: 'decline', planId: confirm.planId })
    await builder.waitFor('the end of the request', isDone(TURN))

    // THEN: the automation was not added, and nothing was written
    expect(await configText(studio)).toBe(before)
    expect(builder.frames().some((frame) => frame.type === 'change')).toBe(false)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** The scripted add of a calendar of the invoices: one call, then the summary. */
const ADD_CALENDAR = [
  {
    kind: 'tool_calls' as const,
    calls: [
      {
        name: 'sovrium_add_page',
        arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
      },
    ],
  },
  { kind: 'text' as const, content: 'Invoices now have a due date and a calendar.' },
]

/**
 * CLI-ASSIST-107: going back asks first even when no record would go, and says how many of the
 * later changes go with the chosen one; it says none for the last change.
 */
async function expectLaterChangesSaid(): Promise<void> {
  for (const { locale, one, later } of [
    { locale: 'en', one: /The change made after it goes too/, later: /made after it/ },
    { locale: 'fr', one: /Le changement fait après part aussi/, later: /faits? après/ },
  ] as const) {
    // GIVEN: a due date added, then a calendar, and no record since
    const studio = await makeStudio()
    const fake = await localModel([...ADD_DUE_DATE, ...ADD_CALENDAR])
    const builder = startBuilder(studio)
    try {
      await helloAndReady(builder, studio, locale)
      chooseLocal(builder, fake)
      for (const [id, text] of [
        [TURN, 'Add a due date to invoices'],
        [TURN_2, 'Add a calendar of them'],
      ] as const) {
        builder.send({ type: 'message', id, text })
        await builder.waitFor('the end of the request', isDone(id))
      }
      const both = await configText(studio)
      builder.send({ type: 'read', id: READ_ID, what: 'history' })
      const history = await builder.waitFor('the history', isType('history'))
      const [last, first] = history.entries as ReadonlyArray<Frame>

      // WHEN: the person goes back to before the last change, then to before the first
      const cards: Frame[] = []
      for (const line of [last, first]) {
        const from = builder.frames().length
        builder.send({ type: 'restore', checkpointId: line?.id })
        cards.push(await builder.waitFor('a card for going back', isType('confirm'), { from }))
      }

      // THEN: both ask, with nothing recorded to lose; only the second says a later change goes too
      for (const card of cards) {
        expect(card.kind).toBe('restore')
        expect(card.losses).toEqual([])
      }
      expect(String(cards[0]?.text)).not.toMatch(later)
      expect(String(cards[1]?.text)).toMatch(one)

      // AND: nothing changed before a yes
      expect(await configText(studio)).toBe(both)
    } finally {
      await builder.close()
      await fake.close()
      await rm(studio.root, { recursive: true, force: true })
    }
  }
}

/**
 * CLI-ASSIST-106: History holds one line for each change, each with its own way back, and no
 * other line; going back is a line of its own, which can itself be gone back on.
 */
async function expectOneWayBackPerChange(): Promise<void> {
  // GIVEN: one request that made two changes, a due date then a calendar
  const studio = await makeStudio()
  const fake = await localModel([...ADD_DUE_DATE.slice(0, 1), ...ADD_CALENDAR])
  const builder = startBuilder(studio)
  const readHistory = async (): Promise<ReadonlyArray<Frame>> => {
    const from = builder.frames().length
    builder.send({ type: 'read', id: READ_ID, what: 'history' })
    const history = await builder.waitFor('the history', isType('history'), { from })
    return history.entries as ReadonlyArray<Frame>
  }
  try {
    await helloAndReady(builder, studio)
    chooseLocal(builder, fake)
    builder.send({
      type: 'message',
      id: TURN,
      text: 'Add a due date to invoices and a calendar of them',
    })
    await builder.waitFor('the end of the request', isDone(TURN))
    const both = await configText(studio)
    expect(both).toMatch(/calendar/i)

    // WHEN: the person opens History
    const made = await readHistory()

    // THEN: it holds the two changes, newest first, each with its way back, and no other line
    expect(made.map((entry) => [entry.kind, entry.canGoBack])).toEqual([
      ['change', true],
      ['change', true],
    ])
    expect(String(made[0]?.text)).toMatch(/calendar/i)
    expect(String(made[1]?.text)).toMatch(/due date/i)

    // WHEN: the person goes back to before the calendar
    await goBackWithYes(builder, made[0]?.id)

    // THEN: the calendar is gone and the due date is kept
    await expect.poll(() => configText(studio), { timeout: 15_000 }).not.toMatch(/calendar/i)
    expect(await configText(studio)).toMatch(/Due date/)

    // AND: the going back is on top, nothing is erased, and it can itself be gone back on
    const after = await readHistory()
    expect(after.map((entry) => entry.kind)).toEqual(['restore', 'change', 'change'])
    expect(after.slice(1).map((entry) => entry.id)).toEqual(made.map((entry) => entry.id))
    expect(after[0]?.canGoBack).toBe(true)
    await goBackWithYes(builder, after[0]?.id)
    await expect.poll(() => configText(studio), { timeout: 15_000 }).toBe(both)
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

test.describe("US-CLI-COMMANDS-ASSIST-CARDS: the builder's cards for what the app keeps, what it would send out and what going back takes with it", () => {
  test(
    'CLI-ASSIST-057: should word a kept word as a Remembered change card pointing to the Context tab, and replay it the same',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio in English, and a model that keeps the word "Job" for the invoices
      // WHEN: the owner states it while asking for something else, then the window opens again
      // THEN: the change card reads "Remembered: …" then the Context line, with no undo and no page, and replays the same
      await expectWordKeptAsRememberedCard()
    }
  )

  test(
    'CLI-ASSIST-058: should word a kept rule in French as a Retenu change card pointing to the Contexte tab',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio in a French window, and a model that keeps a rule about the invoices
      // WHEN: the owner states the rule
      // THEN: the change card reads "Retenu : …" then the Contexte line, with no undo and no page
      await expectRuleKeptAsRetenuCard()
    }
  )

  test(
    "CLI-ASSIST-059: should ask on a send-outside card, counting the invoices with the accountant's address, and write nothing when declined",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two invoices, and a model that emails the accountant each new invoice
      // WHEN: the engine holds the automation, then the person declines
      // THEN: the card is the send-outside one, counting the two with the address, and nothing is written
      await expectSendOutsideCardThenNothingOnNo()
    }
  )

  test(
    'CLI-ASSIST-106: should hold in History one line for each change, each with its own way back, and a going back that can itself be gone back on',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one request that made two changes
      // WHEN: the person goes back to before the second, then to before that going back
      // THEN: only the second is gone, then both are there again, and no line was erased
      await expectOneWayBackPerChange()
    }
  )

  test(
    'CLI-ASSIST-107: should ask before every going back, and say how many later changes go with the chosen one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two changes, and no record since
      // WHEN: the person goes back to before the last, then to before the first
      // THEN: both ask, and the second says that one later change goes too
      await expectLaterChangesSaid()
    }
  )

  test(
    'CLI-ASSIST-CARDS-REGRESSION: the builder words what the app keeps, and asks before it sends outside or goes back',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-ASSIST-057: a kept word is a Remembered card, replayed the same', async () => {
        await expectWordKeptAsRememberedCard()
      })

      await test.step('CLI-ASSIST-058: a kept rule is a Retenu card in French', async () => {
        await expectRuleKeptAsRetenuCard()
      })

      await test.step('CLI-ASSIST-059: a send-outside card counts, and a no writes nothing', async () => {
        await expectSendOutsideCardThenNothingOnNo()
      })

      await test.step('CLI-ASSIST-106: one line for each change, each with its own way back', async () => {
        await expectOneWayBackPerChange()
      })

      await test.step('CLI-ASSIST-107: going back asks first and counts the later changes', async () => {
        await expectLaterChangesSaid()
      })
    }
  )
})
