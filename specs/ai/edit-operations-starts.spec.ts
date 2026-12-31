/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { legacyInitializeRequest, runMcpStdioSession } from '@/specs/fixtures/cli'
import { generateTestDatabaseName, getTemplateManager } from '@/specs/fixtures/server'
import { readAppText } from '@/specs/helpers/app-layout'
import { isType, type Frame } from '@/specs/helpers/builder-process'
import { DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'
import {
  changeRows,
  expectStarts,
  inWindow,
  openWindow,
  rowsOf,
  runOp,
  seedProject,
  whileRecordsAreHeld,
  whileRunning,
  whileRunningLive,
  withProject,
  yesTo,
  type OpResult,
  type Window,
} from '@/specs/helpers/edit-operation-project'

/**
 * E2E Tests for what a change does to the records an app already holds
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-starts.md
 *         (US-AI-EDIT-OPERATIONS-STARTS)
 * The operations themselves: specs/ai/edit-operations-coverage.spec.ts
 * What a migration does alone: specs/migrations/schema-evolution/
 *
 * Every app here holds records before it is changed, and is started after:
 * "done" is only true of an app that starts. A yes is given in the desktop
 * app's window, the one place it can be.
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A prospecting studio's steps, each kind of detail a person can change. */
const STEPS_YAML = `# Atelier Lune: the steps the studio takes to win a client.
name: atelier
version: 1.0.0
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: steps
    label: Step
    labelPlural: Steps
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: kind, label: Kind, type: single-select, options: [Email, Call, By hand] }
      - { id: 3, name: channel, label: Channel, type: single-select, options: [Post, Phone, Visit], required: true }
      - { id: 4, name: stage, label: Stage, type: single-select, options: [New, Won, Lost], required: true, default: New }
      - { id: 5, name: tags, label: Tags, type: multi-select, options: [Red, Blue] }
      - { id: 6, name: note, label: Note, type: long-text }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  - name: steps
    path: /steps
    components:
      - type: table
        dataSource: { table: steps }
        columns:
          - { field: title }
          - { field: kind }
          - { field: note }
`

/** Two steps, which between them hold every choice a spec drops. */
const TWO_STEPS = `records:
  - { key: first, fields: { title: Ring the owner, kind: Call, channel: Phone, stage: Won, tags: [Red, Blue], note: hello } }
  - { key: second, fields: { title: Send the leaflet, kind: Email, channel: Post, stage: New, tags: [Blue], note: '42' } }
`

/** The same two steps, the second one's note a day. */
const TWO_DATED_STEPS = TWO_STEPS.replace("note: '42'", "note: '2026-12-01'")

/** What the card of a going back says of the values nothing can bring back. */
const CANNOT_COME_BACK = 'Values that cannot come back'

/** A hundred thousand more steps, each with a note: with the two others, two more than a change keeps. */
const MANY_MORE_STEPS = `
  WITH RECURSIVE more(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM more WHERE n < 100000)
  INSERT INTO steps (title, channel, stage, note)
  SELECT 'Step ' || n, 'Post', 'New', 'Note ' || n FROM more`

/** Orders whose total is worked out from the price, which a page, a form and an automation use. */
const ORDERS_YAML = `# Atelier Lune's shop: what customers order.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: orders
    label: Order
    labelPlural: Orders
    fields:
      - { id: 1, name: customer, label: Customer, type: single-line-text, required: true }
      - { id: 2, name: price, label: Price, type: decimal }
      - { id: 3, name: quantity, label: Quantity, type: integer }
      - { id: 4, name: total, label: Total, type: formula, formula: price * quantity, resultType: number }
      - { id: 5, name: gift_note, label: Gift note, type: single-line-text }
      - { id: 6, name: wrapped, label: Wrapped, type: checkbox, default: false }
    permissions: { read: all, create: all, update: all, delete: all }
pages:
  - name: orders
    path: /orders
    components:
      - type: table
        dataSource: { table: orders }
        columns:
          - { field: customer }
          - { field: gift_note }
          - { field: total }
forms:
  - id: 1
    name: new-order
    path: /order
    title: Order a print
    submitTo: { table: orders }
    fields:
      - { kind: table-field, column: customer }
      - { kind: table-field, column: gift_note }
automations:
  - name: tidy-each-order
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: tidy
        type: record
        operator: update
        props:
          table: orders
          id: '{{trigger.data.record.id}}'
          data:
            gift_note: ''
            wrapped: false
`

const TWO_ORDERS = `records:
  - { key: martin, fields: { customer: Jean Martin, price: 40, quantity: 2, gift_note: For Lise } }
  - { key: diallo, fields: { customer: Awa Diallo, price: 25, quantity: 1 } }
`

const change = (thing: string, setting: string, value: unknown) => ({
  thing,
  in: 'Steps',
  setting,
  value,
})

const appText = readAppText

/** A change made in the window with the person's yes, which must have been asked. */
async function changeWithYes(
  root: string,
  name: string,
  args: Record<string, unknown>,
  count: number
): Promise<void> {
  await inWindow(root, async (window) => {
    const { card } = await window.ask(name, args)
    expect(card, 'the person was not asked').toBeDefined()
    expect(card?.losses).toEqual([expect.objectContaining({ count })])
    await window.yes(card!)
  })
}

const steps = (root: string, column: string): readonly unknown[] =>
  rowsOf(root, `SELECT ${column} FROM steps ORDER BY id`).map((row) => row[column])

const listed = (value: unknown): unknown =>
  typeof value === 'string' && value.startsWith('[') ? JSON.parse(value) : value

/** What an AI tool connected to the app is answered when it writes the whole file. */
async function writeWholeFile(root: string, before: string, content: string): Promise<string> {
  const session = await runMcpStdioSession({
    args: ['--project', root],
    env: { MCP_CONFIG_WRITE: '1' },
    send: [
      legacyInitializeRequest(1),
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'atelier_config_write_file',
          arguments: {
            path: 'app.yaml',
            content,
            expectedSha: createHash('sha256').update(before, 'utf-8').digest('hex'),
          },
        },
      },
    ],
  })
  const answer = session.messages.find((message) => message.id === 3)
  expect(answer, 'the write was not answered').toBeDefined()
  return JSON.stringify(answer).replaceAll('\\"', '"')
}

/** Refused before any question, the file untouched. */
async function expectRefusedUnasked(root: string, before: string, result: OpResult): Promise<void> {
  expect(result.status).toBe('refused')
  expect(result.losses).toBeUndefined()
  expect(await appText(root)).toBe(before)
}

// ---------------------------------------------------------------------------
// The behaviours
// ---------------------------------------------------------------------------

async function expectDroppedChoiceEmptied(): Promise<void> {
  // GIVEN: two steps, one of kind Call
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: Call is dropped from the kinds, and the person says yes
    await changeWithYes(root, 'change', change('Kind', 'choices', ['Email', 'By hand']), 1)

    // THEN: the app starts, that step has no kind and the other keeps its own
    await expectStarts(root, 'a choice was dropped')
    expect(steps(root, 'kind')).toEqual([null, 'Email'])
    expect(steps(root, 'title')).toEqual(['Ring the owner', 'Send the leaflet'])
  })

  // GIVEN: the same two steps, one of kind Call and one of kind Email
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: both kinds are dropped at once, and the person says yes once, to both
    await changeWithYes(root, 'change', change('Kind', 'choices', ['By hand']), 2)

    // THEN: the app starts, and neither step has a kind
    await expectStarts(root, 'every choice in use was dropped at once')
    expect(steps(root, 'kind')).toEqual([null, null])
    expect(steps(root, 'title')).toEqual(['Ring the owner', 'Send the leaflet'])
  })
}

async function expectDroppedChoiceTakesTheStart(): Promise<void> {
  // GIVEN: a stage every step must have, starting at New, and a step that is Won
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: Won is dropped, and the person says yes
    await changeWithYes(root, 'change', change('Stage', 'choices', ['New', 'Lost']), 1)

    // THEN: the app starts and that step is New
    await expectStarts(root, 'a choice of a detail that must be filled was dropped')
    expect(steps(root, 'stage')).toEqual(['New', 'New'])
  })
}

async function expectNoStartRefused(): Promise<void> {
  // GIVEN: a channel every step must have, with no starting choice, and a step by Phone
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)

    // WHEN: Phone is dropped from the channels
    const result = await runOp(root, 'change', change('Channel', 'choices', ['Post', 'Visit']))

    // THEN: refused without a question, saying which record to change first
    await expectRefusedUnasked(root, before, result)
    expect(result.summary).toContain('Phone')
    expect(result.summary).toMatch(/\b1\b|\bone\b/i)
    // AND: a choice nobody holds goes at once, so it is the record that held it back
    const unused = await runOp(root, 'change', change('Channel', 'choices', ['Post', 'Phone']))
    expect(unused.status).toBe('done')
  })
}

async function expectDroppedTagCounted(): Promise<void> {
  // GIVEN: a step tagged Red and Blue, and one tagged Blue
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: Red is dropped from the tags; one record is counted, and the person says yes
    await changeWithYes(root, 'change', change('Tags', 'choices', ['Blue']), 1)

    // THEN: the app starts and both steps are tagged Blue alone
    await expectStarts(root, 'a tag was dropped')
    expect(steps(root, 'tags').map(listed)).toEqual([['Blue'], ['Blue']])
  })
}

async function expectRewordedChoiceFollowed(): Promise<void> {
  // GIVEN: a step of kind Call and one of kind Email
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: the same choices are sent with other capitals
    const result = await runOp(
      root,
      'change',
      change('Kind', 'choices', ['email', 'CALL', 'By hand'])
    )

    // THEN: nothing was asked, the app starts and the records follow
    expect(result.status).toBe('done')
    await expectStarts(root, 'choices were written with other capitals')
    expect(steps(root, 'kind')).toEqual(['CALL', 'email'])
  })
}

async function expectNumberKeepsNumbers(): Promise<void> {
  // GIVEN: a note holding "hello" and one holding "42"
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: the note becomes a number; only "hello" is counted, and the person says yes
    await changeWithYes(root, 'change', change('Note', 'kind', 'number'), 1)

    // THEN: the app starts, 42 is kept and the other is empty
    await expectStarts(root, 'a text became a number')
    expect(steps(root, 'note').map((note) => (note === null ? null : Number(note)))).toEqual([
      null,
      42,
    ])
  })
}

async function expectDateKeepsDays(): Promise<void> {
  // GIVEN: a note holding "hello" and one holding a day
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_DATED_STEPS })

    // WHEN: the note becomes a date; only "hello" is counted, and the person says yes
    await changeWithYes(root, 'change', change('Note', 'kind', 'date'), 1)

    // THEN: the app starts, the day is kept and the other is empty
    await expectStarts(root, 'a text became a date')
    const [cleared, kept] = steps(root, 'note')
    expect(cleared).toBeNull()
    expect(String(kept)).toContain('2026-12-01')
  })
}

/** The moment a stored value names, in milliseconds. */
const instant = (value: unknown): number =>
  typeof value === 'number' ? value : Date.parse(String(value))

async function expectRecordedDatesShown(): Promise<void> {
  // GIVEN: two steps already recorded, the first one long ago
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    const recorded = rowsOf(root, 'SELECT created_at, updated_at FROM steps ORDER BY id')
    expect(recorded.every((row) => row.created_at !== null)).toBe(true)

    // WHEN: "added on", then "changed on" are added
    const added = await runOp(root, 'add_field', {
      entity: 'Steps',
      name: 'Added on',
      kind: 'added-on',
    })
    const changed = await runOp(root, 'add_field', {
      entity: 'Steps',
      name: 'Changed on',
      kind: 'changed-on',
    })
    expect([added.status, changed.status]).toEqual(['done', 'done'])

    // THEN: the app starts, and each step shows the moment it was recorded
    await expectStarts(root, '"added on" was added')
    const shown = rowsOf(root, 'SELECT added_on, changed_on FROM steps ORDER BY id')
    expect(shown.map((row) => instant(row.added_on))).toEqual(
      recorded.map((row) => instant(row.created_at))
    )
    expect(shown.map((row) => instant(row.changed_on))).toEqual(
      recorded.map((row) => instant(row.updated_at))
    )
  })
}

async function expectAddedByUnknown(): Promise<void> {
  // GIVEN: two steps recorded before anyone asked who adds them
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: "added by" is added
    const result = await runOp(root, 'add_field', {
      entity: 'Steps',
      name: 'Added by',
      kind: 'added-by',
    })
    expect(result.status).toBe('done')

    // THEN: the app starts; a member records a step
    await whileRunning(root, async (url) => {
      const origin = new URL(url).origin
      const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          email: 'lise@atelier-lune.example',
          password: 'Atelier-Lune-2026',
          name: 'Lise',
        }),
      })
      expect(signUp.status, await signUp.clone().text()).toBe(200)
      const cookie = signUp.headers
        .getSetCookie()
        .map((one) => one.split(';')[0])
        .join('; ')
      const created = await fetch(`${url}/api/tables/steps/records`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, cookie },
        body: JSON.stringify({ fields: { title: 'Visit the shop', channel: 'Visit' } }),
      })
      expect(created.status, await created.clone().text()).toBe(201)
    })

    // AND: the older steps name nobody, the new one names who added it
    const [first, second, third] = steps(root, 'added_by')
    expect([first, second]).toEqual([null, null])
    expect(third).toBeTruthy()
  })
}

/** The steps, whose stage may be left empty. */
const FREE_STAGE_YAML = STEPS_YAML.replace(
  'options: [New, Won, Lost], required: true, default: New',
  'options: [New, Won, Lost], default: New'
)

async function expectEveryChoiceThatLeftNamed(): Promise<void> {
  // GIVEN: stages starting at New, which one step holds, Won, which the other holds, and Lost, which none does
  await withProject(FREE_STAGE_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    await inWindow(root, async (window) => {
      // WHEN: New and Lost are dropped, and the person says yes
      const { card } = await window.ask('change', change('Stage', 'choices', ['Won']))
      expect(card, 'the person was not asked').toBeDefined()
      const made = String((await window.yes(card!))?.text)

      // THEN: the answer names both, and says that a new step starts with no stage
      expect(made).toMatch(/\bNew\b/)
      expect(made).toMatch(/\bLost\b/)
      expect(made).toMatch(/starts? with no Stage\b/i)
    })
  })
}

async function expectGoingBackBringsValuesBack(): Promise<void> {
  for (const [asked, column, kept, back] of [
    [change('Kind', 'choices', ['Email', 'By hand']), 'kind', [null, 'Email'], ['Call', 'Email']],
    [{ name: 'remove', thing: 'Note', in: 'Steps' }, 'note', undefined, ['hello', '42']],
  ] as const) {
    // GIVEN: a choice, then a detail, that went with the person's yes, on an app started since
    await withProject(STEPS_YAML, async (root) => {
      await seedProject(root, { steps: TWO_STEPS })
      const before = await appText(root)
      await inWindow(root, async (window) => {
        const { name = 'change', ...sent } = asked as Record<string, unknown>
        const { card } = await window.ask(String(name), sent)
        expect(card, 'the person was not asked').toBeDefined()
        expect(await window.yes(card!), 'nothing was changed').toBeDefined()
        await expectStarts(root, `the ${column} lost values`)
        if (kept !== undefined) expect(steps(root, column)).toEqual(kept)

        // WHEN: she goes back in History to before that change
        const asks = await window.goBack(0)
        expect(asks?.type).not.toBe('error')
        if (asks !== undefined) await window.yes(asks)
      })

      // THEN: the app is what it was and starts, and each step holds its value again
      expect(await appText(root)).toBe(before)
      await expectStarts(root, 'the person went back')
      expect(steps(root, column)).toEqual(back)
    })
  }
}

/** One more change, which takes nothing: a kind of step added to those the app has. */
const addAKind = async (window: Window, extra: number): Promise<void> => {
  const kinds = Array.from({ length: extra }, (_, index) => `Kind ${String(index + 1)}`)
  const added = await window.ask(
    'change',
    change('Kind', 'choices', ['Email', 'Call', 'By hand', ...kinds])
  )
  expect(added.card, 'a change that takes nothing asked').toBeUndefined()
  expect(added.change, `change ${String(extra)} was not made`).toBeDefined()
}

/** Remove the note of every step, with the person's yes; the card she said it to. */
const removeTheNote = async (window: Window): Promise<Frame> => {
  const { card } = await window.ask('remove', { thing: 'Note', in: 'Steps' })
  expect(card, 'the person was not asked').toBeDefined()
  expect(await window.yes(card!), 'nothing was changed').toBeDefined()
  return card!
}

async function expectValuesBackManyChangesLater(): Promise<void> {
  await withProject(STEPS_YAML, async (root) => {
    // GIVEN: a detail that went with the person's yes, then more changes than the app keeps
    // versions of its files, and the app started since
    await seedProject(root, { steps: TWO_STEPS })
    await inWindow(root, async (window) => {
      await removeTheNote(window)
      for (let extra = 1; extra <= 24; extra += 1) await addAKind(window, extra)
    })
    await expectStarts(root, 'twenty-five changes')

    // WHEN: she opens the window again and goes back in History to before the detail went
    await inWindow(root, async (window) => {
      const card = await window.goBack(0)
      expect(card?.type).toBe('confirm')
      expect(String(card?.text)).toContain('24 changes')
      expect(String(card?.text)).not.toContain(CANNOT_COME_BACK)
      await window.yes(card!)
    })

    // THEN: the app starts, and each step holds its note again
    await expectStarts(root, 'the person went back over twenty-five changes')
    expect(steps(root, 'note')).toEqual(['hello', '42'])
  })
}

async function expectCardSaysWhatCannotComeBack(): Promise<void> {
  for (const [locale, sentence] of [
    ['en', `${CANNOT_COME_BACK}: 2 note of steps.`],
    ['fr', 'Valeurs qui ne peuvent pas revenir : 2 note of steps.'],
  ] as const) {
    await withProject(STEPS_YAML, async (root) => {
      // GIVEN: two more notes than a change keeps, which went with the person's yes
      await seedProject(root, { steps: TWO_STEPS })
      changeRows(root, MANY_MORE_STEPS)
      await inWindow(
        root,
        async (window) => {
          await removeTheNote(window)
          await expectStarts(root, 'the note went')

          // WHEN: she asks to go back to before that change
          const card = await window.goBack(0)

          // THEN: before any yes, the card counts the notes that cannot come back
          expect(card?.type).toBe('confirm')
          expect(String(card?.text)).toContain(sentence)
          await window.yes(card!)
        },
        locale
      )

      // THEN: the others are back
      await expectStarts(root, 'the person went back')
      expect(rowsOf(root, 'SELECT count(note) AS held FROM steps')).toEqual([{ held: 100_000 }])
    })
  }
}

async function expectInterruptedGoingBackFinished(): Promise<void> {
  // GIVEN: a detail that went with the person's yes, then a going back that stopped half way:
  // the app's files are as they were before the change, the values are not back
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)
    await inWindow(root, async (window) => {
      await removeTheNote(window)
    })
    await expectStarts(root, 'the note went')
    await writeFile(join(root, 'app.yaml'), before, 'utf-8')
    await expectStarts(root, 'the files were put back')
    expect(steps(root, 'note')).toEqual([null, null])

    // WHEN: she goes back in History on that same change
    await inWindow(root, async (window) => {
      const card = await window.goBack(0)
      expect(card?.type).toBe('confirm')
      await window.yes(card!)
    })

    // THEN: the app is what it was and starts, and each step holds its note again
    expect(await appText(root)).toBe(before)
    await expectStarts(root, 'the person went back once more')
    expect(steps(root, 'note')).toEqual(['hello', '42'])
  })
}

async function expectValuesNotBackYetTold(): Promise<void> {
  for (const [locale, notYet] of [
    ['en', /Not back yet: 2 note of steps\..*once more/],
    ['fr', /Pas encore revenu : 2 note of steps\..*encore une fois/],
  ] as const) {
    await withProject(STEPS_YAML, async (root) => {
      await seedProject(root, { steps: TWO_STEPS })
      await inWindow(
        root,
        async (window) => {
          await removeTheNote(window)
          await expectStarts(root, 'the note went')

          // GIVEN: the app runs, and takes a saved change only when it is started again
          // The window knows that it runs from the lock it leaves in the app's own folder.
          await whileRunning(
            root,
            async () => {
              // WHEN: she goes back to before the note went, and says yes
              const card = await window.goBack(0)
              const from = window.builder.frames().length
              await window.yes(card!)

              // THEN: she is told that it went back, and that the notes are not back yet
              const told = window.builder.frames().slice(from).find(isType('change'))
              expect(String(told?.text)).toMatch(notYet)
            },
            { SOVRIUM_LOCK_DIR: '' }
          )

          // WHEN: the app was started again, and she goes back on the same change once more
          await expectStarts(root, 'the files were put back')
          const again = await window.goBack(0)
          const from = window.builder.frames().length
          await window.yes(again!)

          // THEN: each step holds its note again, and nothing is said to be missing
          const told = window.builder.frames().slice(from).find(isType('change'))
          expect(told, 'nothing said that it is done').toBeDefined()
          expect(String(told?.text)).not.toMatch(notYet)
        },
        locale
      )
      expect(steps(root, 'note')).toEqual(['hello', '42'])
    })
  }
}

async function expectCutShortGoingBackKeepsAll(): Promise<void> {
  for (const [locale, onTheWay] of [
    ['en', /^Going back stopped on the way: .*Mobile.*once more/],
    ['fr', /^Retour arrêté en chemin : .*Mobile.*encore une fois/],
  ] as const) {
    await withProject(STEPS_YAML, async (root) => {
      // GIVEN: a mobile number, added to the steps by a change and filled in since, then a
      // change that took the notes
      await seedProject(root, { steps: TWO_STEPS })
      const during = async (use: (window: Window) => Promise<void>): Promise<void> => {
        await inWindow(root, use, locale)
      }
      await during(async (window) => {
        const { change: added } = await window.ask('add_field', {
          entity: 'Steps',
          name: 'Mobile',
          kind: 'text',
        })
        expect(added, 'the mobile was not added').toBeDefined()
      })
      await expectStarts(root, 'the mobile was added')
      changeRows(root, "UPDATE steps SET mobile = '06 39 98 56 78' WHERE title = 'Ring the owner'")
      await during(async (window) => {
        await removeTheNote(window)
      })
      await expectStarts(root, 'the note went')

      // WHEN: she goes back to before the first change, which deletes the number and brings the
      // notes, and Sovrium is ended once the files are back, before the records are
      const cut = await openWindow(root, locale)
      const card = await cut.goBack(0)
      expect(card?.type).toBe('confirm')
      await whileRecordsAreHeld(root, async () => {
        cut.builder.send(yesTo(card!))
        await expect
          .poll(() => appText(root), { message: 'the files are not back' })
          .not.toContain('Mobile')
        await cut.builder.kill()
      })
      await cut.fake.close()
      await expectStarts(root, 'Sovrium was ended on the way back')

      // THEN: History has a line on top for it, and going back on that line brings the number back
      await during(async (window) => {
        const lines = await window.lines()
        expect(lines.map((line) => line.canGoBack)).toEqual([true, true, true])
        expect(String(lines[0]?.text)).toMatch(onTheWay)
        const asked = await window.goBack(2)
        expect(asked?.type).toBe('confirm')
        await window.yes(asked!)
      })
      await expectStarts(root, 'the person went back on the going back')
      expect(steps(root, 'mobile')).toEqual(['06 39 98 56 78', null])

      // THEN: the notes are not lost either: the change that took them still gives them back
      await during(async (window) => {
        const asked = await window.goBack(1)
        await window.yes(asked!)
      })
      await expectStarts(root, 'the person went back to before the note went')
      expect(steps(root, 'note')).toEqual(['hello', '42'])
    })
  }
}

async function expectAddedDetailStartsEmpty(): Promise<void> {
  await withProject(STEPS_YAML, async (root) => {
    // GIVEN: the last detail of the steps, which goes with the person's yes
    await seedProject(root, { steps: TWO_STEPS })
    await inWindow(root, async (window) => {
      await removeTheNote(window)

      // WHEN: another detail is added before the app starts again
      const added = await window.ask('add_field', { entity: 'Steps', name: 'Remark', kind: 'text' })
      expect(added.change, 'the detail was not added').toBeDefined()
    })

    // THEN: the app starts, and the new detail is empty
    await expectStarts(root, 'a detail went and another came')
    expect(steps(root, 'remark')).toEqual([null, null])
  })
}

async function expectGoingBackKeepsTwoDetailsApart(): Promise<void> {
  await withProject(STEPS_YAML, async (root) => {
    // GIVEN: a detail that went with a yes, another added since, and a remark on the first step
    await seedProject(root, { steps: TWO_STEPS })
    await inWindow(root, async (window) => {
      await removeTheNote(window)
      await expectStarts(root, 'the note went')
      await window.ask('add_field', { entity: 'Steps', name: 'Remark', kind: 'text' })
      await expectStarts(root, 'the remark came')
      changeRows(root, "UPDATE steps SET remark = 'Ask for Paul' WHERE title = 'Ring the owner'")

      // WHEN: she goes back in History to before the first change
      const card = await window.goBack(0)

      // THEN: the card counts the remark that goes, and the notes return without it
      expect(card?.kind).toBe('data-loss')
      expect(card?.losses).toEqual([{ what: 'remark of steps', count: 1 }])
      await window.yes(card!)
    })
    await expectStarts(root, 'the person went back')
    expect(steps(root, 'note')).toEqual(['hello', '42'])
  })
}

/** The orders alone: anyone can read and change them. */
const PLAIN_ORDERS_YAML = ORDERS_YAML.slice(0, ORDERS_YAML.indexOf('pages:'))

/** Run `use` on the orders, on a new database of `engine` the project itself names. */
async function withOrdersOn(
  engine: DbEngine,
  use: (root: string, env: Record<string, string>) => Promise<void>
): Promise<void> {
  const databases = engine === 'postgres' ? await getTemplateManager() : undefined
  const name = generateTestDatabaseName(test.info())
  const url = await databases?.duplicateTemplate(name)
  try {
    await withProject(PLAIN_ORDERS_YAML, async (root) => {
      const env = { DATABASE_URL: url ?? `file:${join(root, '.sovrium', 'database.db')}` }
      await writeFile(join(root, '.env'), `DATABASE_URL=${env.DATABASE_URL}\n`, 'utf-8')
      await use(root, env)
    })
  } finally {
    await databases?.dropTestDatabase(name)
  }
}

interface OrderRecord {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

/** The orders of the running app at `url`, by customer. */
async function ordersAt(url: string): Promise<ReadonlyMap<unknown, OrderRecord>> {
  const listed = await fetch(`${url}/api/tables/orders/records`)
  expect(listed.status).toBe(200)
  const { records } = (await listed.json()) as { readonly records: readonly OrderRecord[] }
  return new Map(records.map((record) => [record.fields['customer'], record]))
}

/** Send `fields` to the running app, as a person who works in it does. */
async function sendTo(url: string, method: string, fields: object): Promise<void> {
  const sent = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  expect(sent.ok, await sent.text()).toBe(true)
}

async function expectTypedSinceKept(
  engine: DbEngine,
  goneBack: 'one change' | 'two changes, the last one first'
): Promise<void> {
  const two = goneBack !== 'one change'
  await withOrdersOn(engine, async (root, env) => {
    const before = await appText(root)
    await inWindow(root, async (window) => {
      // GIVEN: an app that takes a change once started again, and holds three gift notes
      await whileRunning(
        root,
        async (url) => {
          const orders = `${url}/api/tables/orders/records`
          for (const customer of ['Jean Martin', 'Awa Diallo', 'Lea Petit'])
            await sendTo(orders, 'POST', { customer, gift_note: 'For Lise' })

          // GIVEN: the gift note removed with the person's yes; before the app starts again,
          // a colleague writes another one and empties a second
          const { card } = await window.ask('remove', { thing: 'Gift note', in: 'Orders' })
          expect(card, 'the person was not asked').toBeDefined()
          expect(await window.yes(card!), 'nothing was changed').toBeDefined()
          if (two) {
            const colour = { entity: 'Orders', name: 'Colour', kind: 'text' }
            expect((await window.ask('add_field', colour)).change).toBeDefined()
          }
          const held = await ordersAt(url)
          await sendTo(`${orders}/${String(held.get('Jean Martin')?.id)}`, 'PATCH', {
            gift_note: 'For Paul',
          })
          await sendTo(`${orders}/${String(held.get('Awa Diallo')?.id)}`, 'PATCH', {
            gift_note: null,
          })
        },
        { ...env, SOVRIUM_LOCK_DIR: '' }
      )

      // WHEN: the app is stopped, and she goes back in History to before the removal, in one
      // step, or over the change made after it first
      for (const index of two ? [1, 0] : [0]) {
        const card = await window.goBack(index)
        expect(card?.type).toBe('confirm')
        expect(card?.losses, 'the card counts values that stay').toEqual([])
        expect(String(card?.text)).not.toContain(CANNOT_COME_BACK)
        const from = window.builder.frames().length
        await window.yes(card!)

        // THEN: she is told that it is done, and of nothing still to come back
        const told = window.builder.frames().slice(from).find(isType('change'))
        expect(told, 'nothing said that it is done').toBeDefined()
        expect(String(told?.text)).not.toContain('Not back yet')
      }
    })

    // THEN: the app is what it was, and each order holds what was typed last
    expect(await appText(root)).toBe(before)
    await whileRunning(
      root,
      async (url) => {
        const held = await ordersAt(url)
        const notes = ['Jean Martin', 'Awa Diallo', 'Lea Petit'].map(
          (customer) => held.get(customer)?.fields['gift_note'] ?? null
        )
        expect(notes, `${goneBack}, on ${engine}`).toEqual(['For Paul', null, 'For Lise'])
      },
      env
    )
  })
}

async function expectBlankTextNotCounted(): Promise<void> {
  await withProject(STEPS_YAML, async (root) => {
    // GIVEN: a step whose note was emptied by hand, which kept a blank text, beside one with a note
    await seedProject(root, { steps: TWO_STEPS })
    changeRows(root, "UPDATE steps SET note = '  ' WHERE note = '42'")
    await inWindow(root, async (window) => {
      // WHEN: the note is to go
      // THEN: the card counts the one note she wrote
      const card = await removeTheNote(window)
      expect(card.losses).toEqual([expect.objectContaining({ count: 1 })])
    })
  })
}

async function expectCardSaysAskingAgainDoesNotHelp(): Promise<void> {
  for (const [locale, notByAsking, undoOrForGood] of [
    ['en', /asking again does not bring (it|them) back/i, /\bundo(ne)?\b|for good|permanent/i],
    ['fr', /redemander ne (le|la|les) fera pas revenir/i, /\bannul|définitif|irréversible/i],
  ] as const) {
    await withProject(STEPS_YAML, async (root) => {
      // GIVEN: two steps with a kind and a note
      await seedProject(root, { steps: TWO_STEPS })
      await inWindow(
        root,
        async (window) => {
          for (const args of [
            change('Kind', 'choices', ['By hand']),
            change('Note', 'kind', 'number'),
            { name: 'remove', thing: 'Note', in: 'Steps' },
          ] as ReadonlyArray<Record<string, unknown>>) {
            const { name = 'change', ...sent } = args

            // WHEN: a choice, a kind of detail or a detail that holds values is to go
            const { card } = await window.ask(String(name), sent)

            // THEN: the card says that asking again does not bring the values back, names no
            //       undo, and does not say that they are lost for good
            expect(card, `the person was not asked: ${JSON.stringify(args)}`).toBeDefined()
            expect(String(card?.text)).toMatch(notByAsking)
            expect(String(card?.text)).not.toMatch(undoOrForGood)
          }
        },
        locale
      )
    })
  }
}

async function expectStoppedAppAsked(): Promise<void> {
  // GIVEN: a stopped app whose steps have no due date
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)

    // WHEN: the whole file is written with a due date each step must have
    const written = before.replace(
      '      - { id: 6, name: note, label: Note, type: long-text }\n',
      '      - { id: 6, name: note, label: Note, type: long-text }\n      - { id: 7, name: due_on, label: Due on, type: date, required: true }\n'
    )
    expect(written).not.toBe(before)
    const result = await writeWholeFile(root, before, written)

    // THEN: it is refused, naming the detail, and the file is what it was
    expect(result).toMatch(/due.on/i)
    expect(result).not.toMatch(/"status":"done"/)
    expect(await appText(root)).toBe(before)
  })
}

async function expectWorkedOutFromRefused(): Promise<void> {
  // GIVEN: orders whose total is worked out from the price
  await withProject(ORDERS_YAML, async (root) => {
    await seedProject(root, { orders: TWO_ORDERS })

    // WHEN: the price is removed
    const result = await runOp(root, 'remove', { thing: 'Price', in: 'Orders' })

    // THEN: refused without a question, naming the total
    await expectRefusedUnasked(root, ORDERS_YAML, result)
    expect(result.summary).toContain('Total')
  })
}

async function expectRemovedEverywhere(): Promise<void> {
  // GIVEN: a gift note a page lists, a form asks and an automation sets
  await withProject(ORDERS_YAML, async (root) => {
    await seedProject(root, { orders: TWO_ORDERS })

    // WHEN: it is removed, and the person says yes to the one order that holds it
    await changeWithYes(root, 'remove', { thing: 'Gift note', in: 'Orders' }, 1)

    // THEN: nothing names it, and the page, the form and the automation keep the rest
    const text = await appText(root)
    expect(text).not.toContain('gift_note')
    expect(text).toContain('- { field: customer }')
    expect(text).toContain('- { field: total }')
    expect(text).toContain('column: customer')
    expect(text).toContain('wrapped: false')
    await expectStarts(root, 'a detail used by a page, a form and an automation was removed')
  })
}

/** Orders with a rule of their own for the quantity and the gift note, each on its line. */
const RULED_ORDERS_YAML = ORDERS_YAML.replace(
  '    permissions: { read: all, create: all, update: all, delete: all }',
  `    permissions:
      read: all
      create: all
      update: all
      delete: all
      fields:
        - { field: quantity, read: all, write: [admin] }
        - { field: gift_note, read: [admin], write: [admin] }`
)

/** The same orders, the gift note alone having a rule. */
const ONE_RULED_ORDERS_YAML = RULED_ORDERS_YAML.replace(
  '        - { field: quantity, read: all, write: [admin] }\n',
  ''
)

async function expectOwnRuleLeavesWithItsDetail(): Promise<void> {
  // GIVEN: a gift note, the only detail of an order with a rule of its own
  await withProject(ONE_RULED_ORDERS_YAML, async (root) => {
    // WHEN: it is removed
    const result = await runOp(root, 'remove', { thing: 'Gift note', in: 'Orders' })

    // THEN: done; its rule went with it, no empty list of rules stays, and the app starts
    expect(result.status, result.summary).toBe('done')
    const text = await appText(root)
    expect(text).not.toContain('gift_note')
    expect(text).toMatch(
      /permissions:\n {6}read: all\n {6}create: all\n {6}update: all\n {6}delete: all\npages:/
    )
    await expectStarts(root, 'the only detail with a rule of its own was removed')
  })

  // GIVEN: the same orders, their quantity having a rule as well
  await withProject(RULED_ORDERS_YAML, async (root) => {
    // WHEN: the gift note is removed
    const result = await runOp(root, 'remove', { thing: 'Gift note', in: 'Orders' })

    // THEN: done; the rule of the quantity stays word for word, and the app starts
    expect(result.status, result.summary).toBe('done')
    const text = await appText(root)
    expect(text).not.toContain('gift_note')
    expect(text).toContain(
      '      fields:\n        - { field: quantity, read: all, write: [admin] }\npages:'
    )
    await expectStarts(root, 'one of two details with a rule of their own was removed')
  })
}

/** The studio's steps with the details a starting value in words does not fit. */
const DATED_STEPS_YAML = STEPS_YAML.replace(
  '    permissions:\n',
  `      - { id: 7, name: due, label: Due, type: date }
      - { id: 8, name: rings_at, label: Rings at, type: datetime }
      - { id: 9, name: effort, label: Effort, type: rating, max: 5 }
    permissions:\n`
)

async function expectUnreadableStartRefused(): Promise<void> {
  await withProject(DATED_STEPS_YAML, async (root) => {
    // GIVEN: steps with a day, a moment and a rating
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)

    // WHEN: each is asked to start with words it cannot hold
    for (const thing of ['Due', 'Rings at', 'Effort']) {
      const result = await runOp(root, 'change', change(thing, 'default', 'the day after the fair'))

      // THEN: refused without a question, naming the detail, the file unchanged
      await expectRefusedUnasked(root, before, result)
      expect(result.reason).toBe('invalid-arguments')
      expect(result.summary).toContain(thing)
      // AND: a day says how to be written, in words the person's assistant can use at once
      if (thing !== 'Effort') expect(result.summary).toMatch(/"today".*\b\d{4}-\d{2}-\d{2}\b/)
    }

    // AND: the day it is asked for in its own words is taken, and a new step starts with it
    const today = await runOp(root, 'change', change('Due', 'default', 'Today'))
    expect(today.status, today.summary).toBe('done')
    await expectStarts(root, 'a day starts today')
    changeRows(root, "INSERT INTO steps (title, channel) VALUES ('Visit the shop', 'Visit')")
    expect(steps(root, 'due').at(-1)).toMatch(/^\d{4}-\d{2}-\d{2}/)
  })
}

const marking = (value: string) => ({
  name: 'Mark each step',
  entity: 'Steps',
  when: 'added',
  do: 'set',
  set: { detail: 'Stage', value },
})

async function expectUnofferedChoiceNotSet(): Promise<void> {
  await withProject(STEPS_YAML, async (root) => {
    // GIVEN: steps whose stage offers New, Won and Lost
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)

    // WHEN: an automation is asked to set it to a choice it does not offer
    const result = await runOp(root, 'add_automation', marking('Sold'))

    // THEN: refused, naming the choices there are, and nothing was written
    await expectRefusedUnasked(root, before, result)
    expect(result.reason).toBe('invalid-arguments')
    for (const word of ['Sold', 'New', 'Won', 'Lost']) expect(result.summary).toContain(word)

    // AND: one it offers, said in other capitals, is written as the app writes it
    const offered = await runOp(root, 'add_automation', marking('won'))
    expect(offered.status, offered.summary).toBe('done')
    expect(offered.summary).toContain('sets Stage to Won')
    await expectStarts(root, 'an automation sets a stage')
  })
}

/** The studio's steps as a person writes them by hand: no detail has a number. */
const NUMBERLESS_STEPS_YAML = STEPS_YAML.replaceAll(/\{ id: \d+, name/g, '{ name')

async function expectMiddleDetailRemoved(): Promise<void> {
  await withProject(NUMBERLESS_STEPS_YAML, async (root) => {
    // GIVEN: details without numbers, one of which stands between two others
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)
    await inWindow(root, async (window) => {
      // WHEN: it is removed, and the person says yes
      const { card } = await window.ask('remove', { thing: 'Kind', in: 'Steps' })
      expect(card?.losses).toEqual([expect.objectContaining({ count: 2 })])
      expect(await window.yes(card!), 'nothing was changed').toBeDefined()

      // THEN: the app starts, and every other detail keeps its own values
      await expectStarts(root, 'a detail between two others was removed')
      expect(steps(root, 'channel')).toEqual(['Phone', 'Post'])
      expect(steps(root, 'stage')).toEqual(['Won', 'New'])
      expect(steps(root, 'note')).toEqual(['hello', '42'])

      // AND: going back in History puts it where it stood, with its values
      const asks = await window.goBack(0)
      if (asks !== undefined) await window.yes(asks)
    })
    expect(await appText(root)).toBe(before)
    await expectStarts(root, 'the person went back')
    expect(steps(root, 'kind')).toEqual(['Call', 'Email'])
    expect(steps(root, 'channel')).toEqual(['Phone', 'Post'])
  })
}

async function expectRenamedWhileStoppedAsked(): Promise<void> {
  await withProject(STEPS_YAML, async (root) => {
    // GIVEN: steps a person renamed in the app's file while the app was stopped
    await seedProject(root, { steps: TWO_STEPS })
    await writeFile(join(root, 'app.yaml'), STEPS_YAML.replaceAll(/\bsteps\b/g, 'moves'))

    await inWindow(root, async (window) => {
      // WHEN: a detail its records still hold is removed
      const { card } = await window.ask('remove', { thing: 'Note', in: 'Steps' })

      // THEN: the person is asked first, the number of records being unknown
      expect(card, 'the person was not asked').toBeDefined()
      expect(card?.losses).toEqual([expect.objectContaining({ count: null })])
      expect(await window.yes(card!), 'nothing was changed').toBeDefined()
    })

    // AND: after the yes the app starts, with both steps under the new name
    await expectStarts(root, 'a detail of a renamed kind of thing was removed')
    expect(rowsOf(root, 'SELECT title FROM moves ORDER BY id').map((row) => row.title)).toEqual([
      'Ring the owner',
      'Send the leaflet',
    ])
  })
}

/** The call an answer shows, as an AI would send it. */
const shownCall = (summary: string): Record<string, unknown> =>
  JSON.parse(/\{.*\}/.exec(summary)?.[0] ?? '{}') as Record<string, unknown>

async function expectAddingAChoiceKeepsTheOthers(): Promise<void> {
  // GIVEN: a running app with a step of kind Call and one of kind Email
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    const before = await appText(root)
    await whileRunningLive(root, async () => {
      // WHEN: Letter is sent as the only kind
      const alone = await runOp(root, 'change', change('Kind', 'choices', ['Letter']))

      // THEN: nothing is written or asked, and the answer holds the call with every kind
      await expectRefusedUnasked(root, before, alone)
      expect(steps(root, 'kind')).toEqual(['Call', 'Email'])
      const call = shownCall(alone.summary)
      expect(call).toEqual(change('Kind', 'choices', ['Email', 'Call', 'By hand', 'Letter']))

      // AND: that call, sent as it is, adds Letter, and each step keeps its kind
      const whole = await runOp(root, 'change', call)
      expect(whole.status, whole.summary).toBe('done')
      expect(steps(root, 'kind')).toEqual(['Call', 'Email'])

      // AND: a kind sent beside another stays beside it in the list the answer holds
      const beside = await runOp(root, 'change', change('Kind', 'choices', ['Email', 'Visit']))
      expect(beside.status).toBe('refused')
      expect(shownCall(beside.summary)).toEqual(
        change('Kind', 'choices', ['Email', 'Visit', 'Call', 'By hand', 'Letter'])
      )
    })

    // AND: the app starts with every kind it had
    await expectStarts(root, 'a choice was added')
    expect(steps(root, 'kind')).toEqual(['Call', 'Email'])
  })
}

async function expectOnlyHeldChoicesHoldBack(): Promise<void> {
  // GIVEN: a step of kind Call in the trash, one of kind Email, and none of kind By hand
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    trashFirstStep(root)
    const before = await appText(root)

    // WHEN: a list adds Letter and leaves Call out
    const held = await runOp(
      root,
      'change',
      change('Kind', 'choices', ['Email', 'By hand', 'Letter'])
    )

    // THEN: it is refused without any question
    await expectRefusedUnasked(root, before, held)

    // WHEN: a list adds Letter and leaves By hand out
    const free = await runOp(root, 'change', change('Kind', 'choices', ['Email', 'Call', 'Letter']))

    // THEN: it is done without any question, the app starts and every step keeps its kind
    expect(free.status, free.summary).toBe('done')
    await expectStarts(root, 'a choice nothing held gave way to a new one')
    expect(steps(root, 'kind')).toEqual(['Call', 'Email'])
  })
}

async function expectReservedNameTaken(): Promise<void> {
  // GIVEN: steps
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: a detail called Order is added
    const result = await runOp(root, 'add_field', {
      entity: 'Steps',
      name: 'Order',
      kind: 'number',
    })

    // THEN: done; it is shown as Order, and the app starts
    expect(result.status).toBe('done')
    expect(await appText(root)).toMatch(/label: '?Order'?\b/)
    await expectStarts(root, 'a detail called Order was added')
  })
}

/** The first of the two steps goes to the trash, where an admin can still restore it. */
const trashFirstStep = (root: string): void =>
  changeRows(root, "UPDATE steps SET deleted_at = created_at WHERE title = 'Ring the owner'")

async function expectTrashFollows(): Promise<void> {
  // GIVEN: a step in the trash, the only one holding Call, Won, Red and "hello"
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    trashFirstStep(root)

    // WHEN: each choice it holds is dropped, its note becomes a number, and its channel is removed
    for (const [name, args, count] of [
      ['change', change('Kind', 'choices', ['Email', 'By hand']), 1],
      ['change', change('Stage', 'choices', ['New', 'Lost']), 1],
      ['change', change('Tags', 'choices', ['Blue']), 1],
      ['change', change('Note', 'kind', 'number'), 1],
      ['remove', { thing: 'Channel', in: 'Steps' }, 2],
    ] as const) {
      // THEN: it is counted as any other, and the app starts after the yes
      await changeWithYes(root, name, args, count)
      await expectStarts(root, `${name} ${JSON.stringify(args)}, with a step in the trash`)
    }

    // AND: what needs no question is made on it too
    for (const [name, args] of [
      ['change', change('Kind', 'choices', ['EMAIL', 'By hand'])],
      ['change', change('Title', 'unique', true)],
      ['add_field', { entity: 'Steps', name: 'Added on', kind: 'added-on' }],
      ['add_field', { entity: 'Steps', name: 'Added by', kind: 'added-by' }],
    ] as const) {
      const result = await runOp(root, name, args)
      expect(result.status, result.summary).toBe('done')
      await expectStarts(root, `${name} ${JSON.stringify(args)}, with a step in the trash`)
    }

    // AND: the step is still in the trash, holding what the app now takes
    const [trashed] = rowsOf(root, 'SELECT * FROM steps ORDER BY id')
    expect(trashed).toMatchObject({ title: 'Ring the owner', kind: null, stage: 'New', note: null })
    expect(trashed?.deleted_at).not.toBeNull()
    expect(listed(trashed?.tags)).toEqual(['Blue'])
  })

  // GIVEN: a step in the trash whose note is no day, and another whose note is one
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_DATED_STEPS })
    trashFirstStep(root)

    // WHEN: the note becomes a date, and the person says yes to the one that is no day
    await changeWithYes(root, 'change', change('Note', 'kind', 'date'), 1)

    // THEN: the app starts, the day is kept, and the note in the trash is empty
    await expectStarts(root, 'a note became a date, with a step in the trash')
    expect(steps(root, 'note')).toEqual([null, '2026-12-01'])
  })
}

async function expectTrashHoldsBack(): Promise<void> {
  // GIVEN: a step in the trash, the only one by Phone, whose note is empty
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    trashFirstStep(root)
    changeRows(root, 'UPDATE steps SET note = NULL WHERE deleted_at IS NOT NULL')
    const before = await appText(root)

    // WHEN: Phone is dropped with nothing to start with, or each step must have a note
    for (const args of [
      change('Channel', 'choices', ['Post', 'Visit']),
      change('Note', 'required', true),
    ]) {
      const result = await runOp(root, 'change', args)

      // THEN: refused without a question, counting it and saying that it is in the trash
      await expectRefusedUnasked(root, before, result)
      expect(result.summary).toMatch(/\b1\b|\bone\b/i)
      expect(result.summary).toContain('in the trash')
    }

    // AND: steps cannot go while only the trash holds any
    changeRows(root, 'DELETE FROM steps WHERE deleted_at IS NULL')
    const page = await runOp(root, 'remove', { thing: '/steps' })
    expect(page.status).toBe('done')
    const withoutPage = await appText(root)
    const kind = await runOp(root, 'remove', { thing: 'Steps' })
    await expectRefusedUnasked(root, withoutPage, kind)
    expect(kind.summary).toContain('trash')
  })
}

async function expectStartFollowsItsWording(): Promise<void> {
  // GIVEN: a stage each new step starts at, New
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })

    // WHEN: the same stages are sent with other capitals
    const result = await runOp(root, 'change', change('Stage', 'choices', ['NEW', 'WON', 'LOST']))
    expect(result.status).toBe('done')

    // THEN: the app starts, the steps follow, and a new one starts at NEW
    expect(await appText(root)).toMatch(/default: '?"?NEW\b/)
    await expectStarts(root, 'the starting choice was written with other capitals')
    expect(steps(root, 'stage')).toEqual(['WON', 'NEW'])
    changeRows(root, "INSERT INTO steps (title, channel) VALUES ('Visit the shop', 'Visit')")
    expect(steps(root, 'stage')).toEqual(['WON', 'NEW', 'NEW'])
  })
}

/** One call of each kind of operation, in an order each can be made in. */
const EVERY_OPERATION: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  [
    'add_field',
    { entity: 'Steps', name: 'Area', kind: 'choice', choices: ['North', 'South'], required: true },
  ],
  ['add_field', { entity: 'Steps', name: 'Added on', kind: 'added-on' }],
  ['change', change('Kind', 'choices', ['Email', 'By hand'])],
  ['change', change('Note', 'kind', 'number')],
  ['change', change('Title', 'unique', true)],
  ['change', change('Channel', 'required', false)],
  ['change', change('Stage', 'default', 'Lost')],
  ['add_entities', { entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }] }],
  ['add_page', { entity: 'Steps', pattern: 'board', by: 'Stage' }],
  ['add_summary', { entity: 'Steps', page: 'Steps', show: 'count' }],
  ['set_access', { entity: 'Steps', can: 'delete', who: 'signed-in' }],
  [
    'add_automation',
    {
      name: 'Tell me of each win',
      entity: 'Steps',
      when: 'schedule',
      schedule: 'every monday at 9:00',
      if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
      do: 'email',
      to: 'lise@atelier-lune.example',
      subject: 'Won: {Title}',
      message: 'Well done.',
    },
  ],
  ['rename_label', { from: 'Steps', to: 'Moves' }],
  ['remove', { thing: 'Tags', in: 'Moves' }],
  // The page first: both are called Suppliers, and the name alone is refused.
  ['remove', { thing: '/suppliers' }],
  ['remove', { thing: 'Suppliers' }],
]

async function expectStartsAfterEveryOperation(): Promise<void> {
  // GIVEN: an app holding records
  await withProject(STEPS_YAML, async (root) => {
    await seedProject(root, { steps: TWO_STEPS })
    await inWindow(root, async (window) => {
      for (const [name, args] of EVERY_OPERATION) {
        // WHEN: one operation of each kind is made, with a yes where one is asked
        const { card, change: made } = await window.ask(
          name,
          args,
          // An address is taken only from the person's own words.
          args.do === 'email' ? 'Email lise@atelier-lune.example each win' : undefined
        )
        const done = card === undefined ? made : await window.yes(card)
        expect(done, `${name} ${JSON.stringify(args)} was not made`).toBeDefined()

        // THEN: the app starts after it
        await expectStarts(root, `${name} ${JSON.stringify(args)}`)
      }
    })
    // AND: both steps are still there
    expect(rowsOf(root, 'SELECT title FROM steps ORDER BY id').map((row) => row.title)).toEqual([
      'Ring the owner',
      'Send the leaflet',
    ])
  })
}

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS-STARTS: an app I changed always starts', () => {
  test(
    'CLI-OP-STARTS-001: should start with no kind on the step whose kind is dropped, and keep the kind of the other step',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two steps, one of kind Call
      // WHEN: Call is dropped with the person's yes
      // THEN: the app starts and only that step lost its kind
      await expectDroppedChoiceEmptied()
    }
  )

  test(
    'CLI-OP-STARTS-002: should give the starting choice to a record that held a dropped one when the detail must be filled',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a stage that must be filled and starts at New
      // WHEN: Won is dropped with the person's yes
      // THEN: the step that was Won is New
      await expectDroppedChoiceTakesTheStart()
    }
  )

  test(
    'CLI-OP-STARTS-003: should refuse without a question to drop a choice a record must keep, saying what to change first',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a channel that must be filled, with no starting choice
      // WHEN: a channel a step holds is dropped
      // THEN: refused, naming it and the one record
      await expectNoStartRefused()
    }
  )

  test(
    'CLI-OP-STARTS-004: should ask about one record when a tag is dropped, and keep its other tag after the yes',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a step tagged Red and Blue
      // WHEN: Red is dropped with the person's yes
      // THEN: it is tagged Blue
      await expectDroppedTagCounted()
    }
  )

  test(
    'CLI-OP-STARTS-005: should ask nothing and keep the record of kind Call when choices are sent with other capitals',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a step of kind Call
      // WHEN: the choices are sent as "email", "CALL" and "By hand"
      // THEN: nothing is asked and that step is of kind CALL
      await expectRewordedChoiceFollowed()
    }
  )

  test(
    'CLI-OP-STARTS-006: should keep 42 and count one record when a note holding it becomes a number',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a note holding "42" and one holding "hello"
      // WHEN: the note becomes a number with the person's yes
      // THEN: 42 is kept and the other is empty
      await expectNumberKeepsNumbers()
    }
  )

  test(
    'CLI-OP-STARTS-007: should keep the days and empty the other values when a text becomes a date',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a note holding a day and one holding "hello"
      // WHEN: the note becomes a date with the person's yes
      // THEN: the day is kept and the other is empty
      await expectDateKeepsDays()
    }
  )

  test(
    'CLI-OP-STARTS-008: should show the moment each record was recorded when "added on" is added later',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two steps already recorded
      // WHEN: "added on" and "changed on" are added
      // THEN: each step shows its own moments
      await expectRecordedDatesShown()
    }
  )

  test(
    'CLI-OP-STARTS-009: should name nobody on the records from before "added by", and who adds the next one',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two steps already recorded
      // WHEN: "added by" is added and a member records a third
      // THEN: only the third names someone
      await expectAddedByUnknown()
    }
  )

  test(
    'CLI-OP-STARTS-011: should refuse a whole file the records of a stopped app do not fit',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a stopped app holding records
      // WHEN: a file is written with a due date each must have
      // THEN: refused, naming it, and nothing is written
      await expectStoppedAppAsked()
    }
  )

  test(
    'CLI-OP-STARTS-012: should refuse without a question to remove a detail another is worked out from, naming that one',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a total worked out from the price
      // WHEN: the price is removed
      // THEN: refused, naming the total
      await expectWorkedOutFromRefused()
    }
  )

  test(
    'CLI-OP-STARTS-013: should take a removed detail off the page, the form and the automation that name it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a gift note a page lists, a form asks and an automation sets
      // WHEN: it is removed with the person's yes
      // THEN: none names it, each keeps the rest, and the app starts
      await expectRemovedEverywhere()
    }
  )

  test(
    'CLI-OP-STARTS-014: should add a detail called Order to tasks, and start and show it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: steps
      // WHEN: a detail called Order is added
      // THEN: done, shown as Order, and the app starts
      await expectReservedNameTaken()
    }
  )

  test(
    'CLI-OP-STARTS-015: should start after every kind of operation that answers done, on an app holding records',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: an app holding records
      // WHEN: each kind of operation is made, one after the other
      // THEN: the app starts after each one
      await expectStartsAfterEveryOperation()
    }
  )

  test(
    'CLI-OP-STARTS-016: should count a record in the trash as any other when a choice, a kind or a detail goes, and start after each',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the only step holding a value is in the trash
      // WHEN: that choice, that kind or that detail goes
      // THEN: it is counted, and the app starts after each change
      await expectTrashFollows()
    }
  )

  test(
    'CLI-OP-STARTS-017: should refuse what a record in the trash holds back, saying that it is there',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a step in the trash by Phone, with no note
      // WHEN: Phone is dropped, the note must be filled, or steps are removed
      // THEN: each is refused unasked, naming the trash
      await expectTrashHoldsBack()
    }
  )

  test(
    'CLI-OP-STARTS-018: should start the app and a new record at NEW, its records following, when choices starting at New are sent in capitals',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a stage starting at New
      // WHEN: the stages are sent in capitals
      // THEN: the records and the starting choice follow
      await expectStartFollowsItsWording()
    }
  )

  test(
    'CLI-OP-STARTS-019: should name both stages dropped, held by a step or by none, and say that a new step starts with no stage',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a starting stage one step holds, and a stage no step holds
      // WHEN: both are dropped, and the person says yes
      // THEN: the answer names both, and says that a new step starts with no stage
      await expectEveryChoiceThatLeftNamed()
    }
  )

  test(
    'CLI-OP-STARTS-020: should count on the card the values to go, and say that asking again does not bring them back',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: steps holding values, in an English window then a French one
      // WHEN: a choice, a kind or a detail is to go
      // THEN: the card says that asking again does not bring them back, and names no undo
      await expectCardSaysAskingAgainDoesNotHelp()
    }
  )

  test(
    'CLI-OP-STARTS-022: should give back the values a change took when the person goes back in History to before it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a choice that went with a yes, then a detail, each held by steps
      // WHEN: she goes back in History to before the change
      // THEN: the app is what it was, it starts, and the steps hold their values again
      await expectGoingBackBringsValuesBack()
    }
  )

  test(
    'CLI-OP-STARTS-023: should give back the values of a detail that went when the person goes back in History to before it, with more changes made since than the app keeps versions of its files',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail that went with a yes, then two dozen changes, and a start of the app
      // WHEN: she goes back in History to before the first
      // THEN: the app starts, and the steps hold their notes again
      await expectValuesBackManyChangesLater()
    }
  )

  test(
    'CLI-OP-STARTS-024: should say on the card of going back how many values cannot come back',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two more notes than a change keeps, gone with a yes, in English then in French
      // WHEN: she asks to go back
      // THEN: the card counts the two that cannot come back, before the yes, and the others return
      await expectCardSaysWhatCannotComeBack()
    }
  )

  test(
    'CLI-OP-STARTS-025: should not count blank text among the values to go',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: one step with a note, one with a blank text
      // WHEN: the note is to go
      // THEN: the card counts one
      await expectBlankTextNotCounted()
    }
  )

  test(
    'CLI-OP-STARTS-026: should start a new detail empty after another was removed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail that went with a yes
      // WHEN: another is added before the app starts again
      // THEN: the new one is empty
      await expectAddedDetailStartsEmpty()
    }
  )

  test(
    'CLI-OP-STARTS-027: should keep the values of a detail that went apart from those of one added since when going back',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail that went, and one added since that holds a value
      // WHEN: she goes back to before the first change
      // THEN: the card counts the value that goes, and the first detail holds its own again
      await expectGoingBackKeepsTwoDetailsApart()
    }
  )

  test(
    'CLI-OP-STARTS-028: should give the values back when a going back that stopped half way is asked again',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a going back that put the files back and stopped before the values
      // WHEN: the person goes back on that same change again
      // THEN: the app starts and each step holds its value again
      await expectInterruptedGoingBackFinished()
    }
  )

  test(
    'CLI-OP-STARTS-029: should say which values are not back yet, and bring them back when asked once more',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app that runs and does not take the files put back until it is started again
      // WHEN: the person goes back, then once more after that start
      // THEN: she is told what is not back yet, then has it again
      await expectValuesNotBackYetTold()
    }
  )

  test(
    'CLI-OP-STARTS-030: should keep what a going back takes when Sovrium is ended on the way',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a going back that deletes a value
      // WHEN: Sovrium is ended once the files are back
      // THEN: History has a line for it, and going back on that line brings the value back
      await expectCutShortGoingBackKeepsAll()
    }
  )

  test(
    'CLI-OP-STARTS-031: should remove a detail with the only rule of its own, and leave the rule of another one as it is',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: orders where the gift note alone, or the gift note and the quantity, have a rule
      // WHEN: the gift note is removed
      // THEN: its rule goes with it, any other rule stays, and the app starts
      await expectOwnRuleLeavesWithItsDetail()
    }
  )

  test(
    'CLI-OP-STARTS-032: should refuse a starting value a day, a moment or a rating cannot hold',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: steps with a day, a moment and a rating
      // WHEN: each is asked to start with words it cannot hold
      // THEN: it is refused, saying how to write one, and "Today" is taken
      await expectUnreadableStartRefused()
    }
  )

  test(
    'CLI-OP-STARTS-033: should refuse an automation that sets a choice the detail does not offer',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: steps whose stage offers New, Won and Lost
      // WHEN: an automation is asked to set it to Sold
      // THEN: it is refused naming the three, and "won" sets Won
      await expectUnofferedChoiceNotSet()
    }
  )

  test(
    'CLI-OP-STARTS-034: should remove a detail between two others in an app whose details have no numbers',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: details without numbers
      // WHEN: the one between two others is removed, then gone back on
      // THEN: the others keep their values, and it comes back with its own
      await expectMiddleDetailRemoved()
    }
  )

  test(
    'CLI-OP-STARTS-035: should ask before a detail goes when its kind of thing was renamed while the app was stopped',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind of thing renamed in the file while the app was stopped
      // WHEN: a detail its records hold is removed
      // THEN: the person is asked first, and after the yes the app starts
      await expectRenamedWhileStoppedAsked()
    }
  )

  test(
    'CLI-OP-STARTS-036: should write and ask nothing when Letter is sent as the only kind, answering with the call that holds every kind and Letter',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a running app whose steps are of kind Email and Call
      // WHEN: Letter is sent as the only kind
      // THEN: refused without a question, with the call that adds it; that call keeps every kind
      await expectAddingAChoiceKeepsTheOthers()
    }
  )

  test(
    'CLI-OP-STARTS-037: should refuse a list that adds a kind and leaves out one held in the trash, and take one that leaves out a kind nothing holds',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind only a step in the trash holds, and a kind no step holds
      // WHEN: each is left out by a list that adds a kind
      // THEN: the first is refused without a question, the second is done without one
      await expectOnlyHeldChoicesHoldBack()
    }
  )

  for (const engine of DB_ENGINES) {
    test(
      `CLI-OP-STARTS-039: should keep what was typed since when going back over a detail the app has not let go (${engine})`,
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: a detail that went with a yes, then one of its values written again and one
        // emptied, the app not started since
        // WHEN: she goes back in History to before the change, at once or one change at a time
        // THEN: the records hold what was typed last, and nothing is said to be missing
        await expectTypedSinceKept(engine, 'one change')
        await expectTypedSinceKept(engine, 'two changes, the last one first')
      }
    )
  }

  test(
    'CLI-OP-STARTS-REGRESSION: a changed app starts, with every record it was not asked to lose',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      test.setTimeout(600_000)

      await test.step('CLI-OP-STARTS-001: a dropped choice is emptied', async () => {
        await expectDroppedChoiceEmptied()
      })

      await test.step('CLI-OP-STARTS-002: the starting choice takes over', async () => {
        await expectDroppedChoiceTakesTheStart()
      })

      await test.step('CLI-OP-STARTS-003: no starting choice is refused unasked', async () => {
        await expectNoStartRefused()
      })

      await test.step('CLI-OP-STARTS-004: a dropped tag is counted', async () => {
        await expectDroppedTagCounted()
      })

      await test.step('CLI-OP-STARTS-005: other capitals carry the records', async () => {
        await expectRewordedChoiceFollowed()
      })

      await test.step('CLI-OP-STARTS-006: numbers are kept', async () => {
        await expectNumberKeepsNumbers()
      })

      await test.step('CLI-OP-STARTS-007: days are kept', async () => {
        await expectDateKeepsDays()
      })

      await test.step('CLI-OP-STARTS-008: recorded moments are shown', async () => {
        await expectRecordedDatesShown()
      })

      await test.step('CLI-OP-STARTS-009: nobody added the older ones', async () => {
        await expectAddedByUnknown()
      })

      await test.step('CLI-OP-STARTS-011: a stopped app is asked', async () => {
        await expectStoppedAppAsked()
      })

      await test.step('CLI-OP-STARTS-012: a source is refused', async () => {
        await expectWorkedOutFromRefused()
      })

      await test.step('CLI-OP-STARTS-013: a removed detail leaves everywhere', async () => {
        await expectRemovedEverywhere()
      })

      await test.step('CLI-OP-STARTS-014: Order is a name', async () => {
        await expectReservedNameTaken()
      })

      await test.step('CLI-OP-STARTS-015: every operation starts', async () => {
        await expectStartsAfterEveryOperation()
      })

      await test.step('CLI-OP-STARTS-016: the trash follows', async () => {
        await expectTrashFollows()
      })

      await test.step('CLI-OP-STARTS-017: the trash holds back, and is named', async () => {
        await expectTrashHoldsBack()
      })

      await test.step('CLI-OP-STARTS-018: the starting choice follows', async () => {
        await expectStartFollowsItsWording()
      })

      await test.step('CLI-OP-STARTS-019: every choice that left is named', async () => {
        await expectEveryChoiceThatLeftNamed()
      })

      await test.step('CLI-OP-STARTS-020: the card counts the values to go', async () => {
        await expectCardSaysAskingAgainDoesNotHelp()
      })

      await test.step('CLI-OP-STARTS-022: going back gives the values back', async () => {
        await expectGoingBackBringsValuesBack()
      })

      await test.step('CLI-OP-STARTS-023: however many changes were made since', async () => {
        await expectValuesBackManyChangesLater()
      })

      await test.step('CLI-OP-STARTS-024: the card names what cannot come back', async () => {
        await expectCardSaysWhatCannotComeBack()
      })

      await test.step('CLI-OP-STARTS-025: blank text is not counted', async () => {
        await expectBlankTextNotCounted()
      })

      await test.step('CLI-OP-STARTS-026: a detail added after another went starts empty', async () => {
        await expectAddedDetailStartsEmpty()
      })

      await test.step('CLI-OP-STARTS-027: going back keeps the two details apart', async () => {
        await expectGoingBackKeepsTwoDetailsApart()
      })

      await test.step('CLI-OP-STARTS-028: a going back that stopped before the values is finished by the next one', async () => {
        await expectInterruptedGoingBackFinished()
      })

      await test.step('CLI-OP-STARTS-029: values that are not back yet are said, and come back after the next start', async () => {
        await expectValuesNotBackYetTold()
      })

      await test.step('CLI-OP-STARTS-030: what a going back takes is kept, wherever it is stopped', async () => {
        await expectCutShortGoingBackKeepsAll()
      })

      await test.step('CLI-OP-STARTS-031: the rule of a removed detail goes with it', async () => {
        await expectOwnRuleLeavesWithItsDetail()
      })

      await test.step('CLI-OP-STARTS-032: a day starts with a day', async () => {
        await expectUnreadableStartRefused()
      })

      await test.step('CLI-OP-STARTS-033: an automation sets a choice the app offers', async () => {
        await expectUnofferedChoiceNotSet()
      })

      await test.step('CLI-OP-STARTS-034: a detail without a number goes from the middle', async () => {
        await expectMiddleDetailRemoved()
      })

      await test.step('CLI-OP-STARTS-035: a kind of thing renamed while stopped asks first', async () => {
        await expectRenamedWhileStoppedAsked()
      })

      await test.step('CLI-OP-STARTS-036: adding a choice keeps the others', async () => {
        await expectAddingAChoiceKeepsTheOthers()
      })

      await test.step('CLI-OP-STARTS-037: only a held choice holds a list back', async () => {
        await expectOnlyHeldChoicesHoldBack()
      })

      await test.step('CLI-OP-STARTS-039: what was typed since stays when the app has not let the detail go', async () => {
        for (const engine of DB_ENGINES) {
          await expectTypedSinceKept(engine, 'one change')
          await expectTypedSinceKept(engine, 'two changes, the last one first')
        }
      })
    }
  )
})
