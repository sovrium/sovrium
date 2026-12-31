/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'
import {
  changeRows,
  dayFromToday,
  inWindow,
  runAutomation,
  runOp,
  seedProject,
  whileRunning,
  whileRunningLive,
  withProject,
  type OpResult,
} from '@/specs/helpers/edit-operation-project'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for where a change shows, and whether a condition finds what it says
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-seen.md
 *         (US-AI-EDIT-OPERATIONS-SEEN)
 *
 * What a change writes is read on the running app wherever a person would look:
 * the list, the menu, the page, the email that leaves.
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const OPEN = '    permissions: { read: all, create: all, update: all, delete: all }'

/** Companies on a list, a record sheet and a form, each naming its details one by one. */
const COMPANIES_YAML = `# Atelier Lune: the companies the studio works for.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: companies
    label: Company
    labelPlural: Companies
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: city, label: City, type: single-line-text }
${OPEN}
pages:
  - name: companies
    path: /companies
    components:
      - type: table
        dataSource: { table: companies }
        columns:
          - { field: name }
          - { field: city }
        onRowClick: { action: openSheet, component: company-record }
      - type: sheet
        id: company-record
        dataSource: { table: companies }
        recordFields:
          - { name: name, type: single-line-text }
          - { name: city, type: single-line-text }
forms:
  - id: 1
    name: new-company
    path: /companies/new
    title: A new company
    submitTo: { table: companies }
    fields:
      - { kind: table-field, column: name }
      - { kind: table-field, column: city }
`

/** Companies an open page shows to any visitor, in an app the team signs in to. */
const OPEN_DIRECTORY_YAML = `# Atelier Lune: the team's companies, and the directory visitors read.
name: atelier
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: companies
    label: Company
    labelPlural: Companies
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: city, label: City, type: single-line-text }
    permissions: { read: all, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: directory
    path: /directory
    access: all
    components:
      - type: table
        dataSource: { table: companies }
        columns:
          - { field: name }
  - name: companies
    path: /companies
    access: authenticated
    components:
      - type: table
        dataSource: { table: companies }
        columns:
          - { field: name }
          - { field: city }
`

/** Tasks and calls, each page wearing the same frame, whose menu is written once. */
const FRAMED_YAML = `# Atelier Lune: what is left to do, and who was called.
name: atelier
version: 1.0.0
components:
  - name: frame
    type: container
    inputs:
      heading: { kind: text, required: true }
    children:
      - type: sidebar
        groups:
          - label: Work
            items:
              - { label: Tasks, href: /tasks }
              - { label: Home, href: /home }
          - label: Log
            items:
              - { label: Calls, href: /calls }
      - { type: text, element: h1, content: $heading }
      - type: container
        children: $children
tables:
  - id: 1
    name: tasks
    label: Task
    labelPlural: Tasks
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: due_on, label: Due, type: date }
      - { id: 3, name: handler, label: Handled by, type: single-line-text }
      - { id: 4, name: import_code, label: Import code, type: single-line-text }
${OPEN}
  - id: 2
    name: calls
    label: Call
    labelPlural: Calls
    fields:
      - { id: 1, name: subject, label: Subject, type: single-line-text, required: true }
${OPEN}
pages:
  - name: home
    path: /home
    meta: { title: Home }
    components:
      - component: frame
        vars: { heading: Home }
        children:
          - { type: link, props: { href: /calls }, content: See the calls }
  - name: tasks
    path: /tasks
    meta: { title: Tasks }
    components:
      - component: frame
        vars: { heading: Tasks }
        children:
          - type: table
            dataSource: { table: tasks }
            columns:
              - { field: title }
              - { field: due_on }
              - { field: handler }
  - name: calls
    path: /calls
    meta: { title: Calls }
    components:
      - component: frame
        vars: { heading: Calls }
        children:
          - type: table
            dataSource: { table: calls }
            columns:
              - { field: subject }
`

/** Three tasks: due yesterday, in two days, in twenty days. */
const THREE_TASKS = `records:
  - { key: late, fields: { title: Send the quote, due_on: '${dayFromToday(-1)}', handler: Lise } }
  - { key: soon, fields: { title: Call the printer, due_on: '${dayFromToday(2)}', handler: Lise } }
  - { key: later, fields: { title: Book the fair, due_on: '${dayFromToday(20)}', handler: Awa } }
`

/** Deals whose stages a page repeats in a menu of choices, and whose outcome only buttons change. */
const DEALS_YAML = `# Atelier Lune: the deals in progress.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: deals
    label: Deal
    labelPlural: Deals
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: stage, label: Stage, type: single-select, options: [New, Quoted, Won] }
      - { id: 3, name: outcome, label: Outcome, type: single-select, options: [Open, Closed] }
${OPEN}
pages:
  - name: deals
    path: /deals
    components:
      - type: select
        props: { aria-label: Stage }
        options:
          - { value: New, label: New }
          - { value: Quoted, label: Quoted }
          - { value: Won, label: Won }
        publishes: { bindTo: stage-filter, field: stage, operator: eq }
      - type: table
        dataSource: { table: deals, bindTo: stage-filter, sharedFilter: {} }
        columns:
          - { field: title }
          - { field: stage }
          - { field: outcome }
          - type: actions
            label: Actions
            actions:
              - label: Close
                action: { type: crud, operation: update, table: deals, data: { outcome: Closed } }
`

/** People, and what the app works out about each. */
const PEOPLE_YAML = `# Atelier Lune: the people the studio talks to.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: people
    label: Person
    labelPlural: People
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: called_on, label: Called on, type: date }
      - { id: 3, name: written_on, label: Written on, type: date }
      - { id: 4, name: last_news, label: Last news, type: formula, formula: 'COALESCE(called_on, written_on)', resultType: date }
      - { id: 5, name: billed, label: Billed, type: decimal }
      - { id: 6, name: paid, label: Paid, type: decimal }
      - { id: 7, name: still_due, label: Still due, type: formula, formula: 'COALESCE(billed, 0) - COALESCE(paid, 0)', resultType: number }
      - { id: 8, name: refused, label: Refused, type: checkbox }
      - { id: 9, name: owes, label: Owes, type: formula, formula: 'COALESCE(billed, 0) > COALESCE(paid, 0)', resultType: boolean }
${OPEN}
`

const FOUR_PEOPLE = `records:
  - { key: halden, fields: { name: Ingrid Halden, called_on: '${dayFromToday(-40)}', billed: 1200, paid: 0, refused: true } }
  - { key: reyes, fields: { name: Paul Reyes, called_on: '${dayFromToday(-5)}', billed: 900, paid: 100, refused: true } }
  - { key: okonjo, fields: { name: Alice Okonjo, written_on: '${dayFromToday(-7)}', billed: 500, paid: 500, refused: false } }
  - { key: lefort, fields: { name: Hélène Lefort, called_on: '${dayFromToday(-3)}' } }
`

/** Deals, each followed by one of the people who sign in. */
const FOLLOWED_YAML = `# Atelier Lune: the deals, and who follows each.
name: atelier
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: deals
    label: Deal
    labelPlural: Deals
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: followed_by, label: Followed by, type: user }
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Ready] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** People and the calls made to them, each call naming its person. */
const CALLED_YAML = `# Atelier Lune: the people the studio calls.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: people
    label: Person
    labelPlural: People
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: calls, label: Calls, type: relationship, relatedTable: calls, relationType: one-to-many, foreignKey: person }
${OPEN}
  - id: 2
    name: calls
    label: Call
    labelPlural: Calls
    fields:
      - { id: 1, name: said, label: What was said, type: single-line-text, required: true }
      - { id: 2, name: person, label: Person, type: relationship, relatedTable: people, relationType: many-to-one, displayField: name }
${OPEN}
`

/** Posts and deals with the days an email is asked about. */
const PLANNED_YAML = `# Atelier Lune: what is planned, and whom to tell.
name: atelier
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: posts
    label: Post
    labelPlural: Posts
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: tell, label: Tell, type: email }
      - { id: 3, name: planned_for, label: Planned for, type: datetime }
      - { id: 4, name: closes_on, label: Closes on, type: date }
      - { id: 5, name: status, label: Status, type: single-select, options: [Draft, Ready] }
      - { id: 6, name: added, label: Added, type: created-at }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** Quotes, whose first page is one record's. */
const QUOTES_YAML = `# Atelier Lune: the quotes the studio sends.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: quotes
    label: Quote
    labelPlural: Quotes
    fields:
      - { id: 1, name: number, label: Number, type: single-line-text, required: true }
      - { id: 2, name: status, label: Status, type: single-select, options: [Draft, Sent] }
${OPEN}
pages:
  - name: quote
    path: /quotes/:id
    dataSource: { table: quotes, mode: single, param: id }
    components:
      - type: description-list
        items:
          - { term: Number, field: number }
          - { term: Status, field: status }
  - name: quotes
    path: /quotes
    components:
      - type: table
        dataSource: { table: quotes }
        columns:
          - { field: number }
          - { field: status }
`

const appText = readAppText

interface MenuItem {
  readonly label: string
  readonly href: string
}
interface AppRead {
  readonly components: ReadonlyArray<{
    readonly children: ReadonlyArray<{
      readonly groups?: ReadonlyArray<{ readonly label?: string; readonly items: MenuItem[] }>
    }>
  }>
  readonly pages: ReadonlyArray<{
    readonly path: string
    readonly components: ReadonlyArray<Record<string, unknown>>
  }>
}
const appOf = async (root: string): Promise<AppRead> =>
  Bun.YAML.parse(await appText(root)) as AppRead

/** The menu every page of the framed app shows. */
const menuOf = (app: AppRead) =>
  app.components.flatMap((component) => component.children.flatMap((child) => child.groups ?? []))

const expectDone = (result: OpResult): void => {
  expect(result.status, result.summary).toBe('done')
}

/** Add a list, open the page it answers with, and see `shown` there and none of `hidden`. */
async function expectListShows(
  page: Page,
  root: string,
  args: Record<string, unknown>,
  names: { readonly shown: readonly string[]; readonly hidden: readonly string[] }
): Promise<void> {
  const result = await runOp(root, 'add_page', { pattern: 'list', who: 'anyone', ...args })
  expectDone(result)
  await whileRunning(root, async (url) => {
    await page.goto(`${url}${result.showMe ?? ''}`)
    for (const name of names.shown) await expect(page.getByText(name).first()).toBeVisible()
    for (const name of names.hidden) await expect(page.getByText(name)).toHaveCount(0)
  })
}

// ---------------------------------------------------------------------------
// Where it shows
// ---------------------------------------------------------------------------

async function expectDetailWhereItIsLookedFor(page: Page): Promise<void> {
  // GIVEN: companies on a list, a record sheet and a form, each naming its details
  await withProject(COMPANIES_YAML, async (root) => {
    await seedProject(root, { companies: 'records:\n  - { key: a, fields: { name: Halden } }\n' })

    // WHEN: a VAT number is added
    const result = await runOp(root, 'add_field', {
      entity: 'Companies',
      name: 'VAT number',
      kind: 'text',
    })
    expectDone(result)

    // THEN: the list, the sheet and the form show it
    await whileRunning(root, async (url) => {
      await page.goto(`${url}/companies`)
      await expect(page.getByRole('columnheader', { name: 'VAT number' })).toBeVisible()
      await page.getByText('Halden').first().click()
      await expect(page.getByRole('dialog').getByText('VAT number').first()).toBeVisible()
      await page.goto(`${url}/companies/new`)
      await expect(page.getByLabel('VAT number')).toBeVisible()
    })

    // AND: the answer names where
    expect(result.summary).toMatch(/\blist\b|\/companies/i)
    expect(result.summary).toMatch(/form/i)
  })
}

async function expectVisitorsPageLeftAlone(): Promise<void> {
  // GIVEN: a page any visitor can open that lists companies, and the team's own
  await withProject(OPEN_DIRECTORY_YAML, async (root) => {
    // WHEN: a VAT number is added
    const result = await runOp(root, 'add_field', {
      entity: 'Companies',
      name: 'VAT number',
      kind: 'text',
    })

    // THEN: the team's page shows it, the visitors' page does not, and the answer says so
    expectDone(result)
    const pages = (await appOf(root)).pages
    const shows = (path: string): boolean =>
      JSON.stringify(pages.find((one) => one.path === path)).includes('vat_number')
    expect(shows('/companies')).toBe(true)
    expect(shows('/directory')).toBe(false)
    expect(result.summary).toMatch(/directory/i)
  })
}

async function expectMenuLineGone(): Promise<void> {
  // GIVEN: a menu with a line to the calls page, alone in its group
  await withProject(FRAMED_YAML, async (root) => {
    // WHEN: that page is removed
    expectDone(await runOp(root, 'remove', { thing: '/calls' }))

    // THEN: its line and its empty group are gone, and every other line is there
    const menu = menuOf(await appOf(root))
    expect(menu.map((group) => group.label)).toEqual(['Work'])
    expect(menu.flatMap((group) => group.items.map((item) => item.href))).toEqual([
      '/tasks',
      '/home',
    ])
  })
}

async function expectLinkElsewhereNamed(): Promise<void> {
  // GIVEN: a link on the home page that leads to the calls page
  await withProject(FRAMED_YAML, async (root) => {
    // WHEN: the calls page is removed
    const result = await runOp(root, 'remove', { thing: '/calls' })

    // THEN: the answer names the page that holds the link
    expectDone(result)
    expect(result.summary).toMatch(/\bhome\b/i)
  })
}

async function expectNewPageBelongs(page: Page): Promise<void> {
  // GIVEN: an app whose pages share a frame with a menu
  await withProject(FRAMED_YAML, async (root) => {
    await seedProject(root, { tasks: THREE_TASKS })

    // WHEN: a list of late tasks is added
    const result = await runOp(root, 'add_page', {
      pattern: 'list',
      entity: 'Tasks',
      title: 'Late tasks',
      who: 'anyone',
      if: [{ detail: 'Due', is: 'before', value: 'today' }],
    })
    expectDone(result)

    // THEN: it is opened from the menu, has its title, and shows the columns of the tasks' own list
    await whileRunning(root, async (url) => {
      await page.goto(`${url}/home`)
      await page.getByRole('link', { name: 'Late tasks' }).click()
      await expect(page.getByRole('heading', { level: 1, name: 'Late tasks' })).toBeVisible()
      await expect(page).toHaveTitle(/Late tasks/)
      await expect(page.getByText('Send the quote').first()).toBeVisible()
      for (const name of ['Title', 'Due', 'Handled by']) {
        await expect(page.getByRole('columnheader', { name })).toBeVisible()
      }
      await expect(page.getByRole('columnheader', { name: 'Import code' })).toHaveCount(0)
    })
  })
}

async function expectChoiceOfferedWhereRepeated(): Promise<void> {
  // GIVEN: a page that repeats the stages of a deal in a menu of choices
  await withProject(DEALS_YAML, async (root) => {
    // WHEN: a stage is added
    expectDone(
      await runOp(root, 'change', {
        thing: 'Stage',
        in: 'Deals',
        setting: 'choices',
        value: ['New', 'Quoted', 'Waiting for signature', 'Won'],
      })
    )

    // THEN: that menu offers it, in its place
    const menu = (await appOf(root)).pages[0]?.components[0] as {
      options: ReadonlyArray<{ value: string }>
    }
    expect(menu.options.map((option) => option.value)).toEqual([
      'New',
      'Quoted',
      'Waiting for signature',
      'Won',
    ])
  })
}

async function expectNewWordingFollowedEverywhere(page: Page): Promise<void> {
  // GIVEN: a list of the deals won, a menu repeating the stages, a button writing "Closed"
  await withProject(DEALS_YAML, async (root) => {
    await seedProject(root, {
      deals: `records:
  - { key: halden, fields: { title: Halden prints, stage: Won, outcome: Open } }
  - { key: okonjo, fields: { title: Okonjo cards, stage: New, outcome: Open } }
`,
    })
    const list = await runOp(root, 'add_page', {
      pattern: 'list',
      who: 'anyone',
      entity: 'Deals',
      title: 'Won so far',
      if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
    })
    expectDone(list)

    // WHEN: the stages and the outcomes are written with other capitals
    for (const [thing, value] of [
      ['Stage', ['new', 'quoted', 'won']],
      ['Outcome', ['OPEN', 'CLOSED']],
    ] as const) {
      expectDone(await runOp(root, 'change', { thing, in: 'Deals', setting: 'choices', value }))
    }

    // THEN: the menu offers them as they are now written, and the button writes one that exists
    const text = await appText(root)
    expect(text).toMatch(/value: '?won\b/)
    expect(text).not.toMatch(/\bvalue: '?Won\b/)
    expect(text).toMatch(/outcome: '?CLOSED\b/)

    // AND: the list still shows the deal won, and it alone
    await whileRunning(root, async (url) => {
      await page.goto(`${url}${list.showMe ?? ''}`)
      await expect(page.getByText('Halden prints').first()).toBeVisible()
      await expect(page.getByText('Okonjo cards')).toHaveCount(0)
    })
  })
}

async function expectUnreachableChoiceSaid(): Promise<void> {
  // GIVEN: an outcome that changes only by a button
  await withProject(DEALS_YAML, async (root) => {
    // WHEN: a choice is added to it
    const result = await runOp(root, 'change', {
      thing: 'Outcome',
      in: 'Deals',
      setting: 'choices',
      value: ['Open', 'On hold', 'Closed'],
    })

    // THEN: done, and the answer says that no page lets anyone choose it yet
    expectDone(result)
    expect(result.summary).toMatch(/no page/i)
    expect(result.summary).toContain('On hold')
  })
}

// ---------------------------------------------------------------------------
// What it finds
// ---------------------------------------------------------------------------

async function expectWorkedOutDate(page: Page): Promise<void> {
  // GIVEN: people whose last news the app works out: 40, 7, 5 and 3 days ago
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    // WHEN: a list of those with no news since 30 days ago is added
    // THEN: it shows the first alone
    await expectListShows(
      page,
      root,
      {
        entity: 'People',
        title: 'Quiet for a month',
        if: [{ detail: 'Last news', is: 'before', value: '30 days ago' }],
      },
      { shown: ['Ingrid Halden'], hidden: ['Paul Reyes', 'Alice Okonjo', 'Hélène Lefort'] }
    )
  })
}

async function expectWorkedOutNumber(page: Page): Promise<void> {
  // GIVEN: people whose amount still due the app works out
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    // WHEN: a list of those with more than 1000 still due is added
    // THEN: it shows the one who owes 1200, not the one who owes 800
    await expectListShows(
      page,
      root,
      {
        entity: 'People',
        title: 'Large unpaid',
        if: [{ detail: 'Still due', is: 'after', value: '1000' }],
      },
      { shown: ['Ingrid Halden'], hidden: ['Paul Reyes', 'Alice Okonjo', 'Hélène Lefort'] }
    )
  })
}

/** A condition of a list, and who is on it when it is read the way it is said. */
const SAID_AGO = [
  ['Called on more than 30 days ago', ['Ingrid Halden']],
  ['Called on at least 30 days ago', ['Ingrid Halden']],
  [{ 'Called on': 'over 30 days ago' }, ['Ingrid Halden']],
  ['Called on plus de il y a 30 jours', ['Ingrid Halden']],
  ['Called on less than 30 days ago', ['Paul Reyes', 'Hélène Lefort']],
  ['Called on at most 30 days ago', ['Paul Reyes', 'Hélène Lefort']],
  [[{ detail: 'Called on', is: 'before', value: '30 days ago' }], ['Ingrid Halden']],
  [
    [{ detail: 'Called on', is: 'at-least', value: '30 days ago' }],
    ['Paul Reyes', 'Hélène Lefort'],
  ],
] as const

async function expectLongAgoReadAsSaid(page: Page, mailpit: Mail): Promise<void> {
  const everyone = ['Ingrid Halden', 'Paul Reyes', 'Hélène Lefort']
  // GIVEN: people called 40, 5 and 3 days ago
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    for (const [index, [condition, shown]] of SAID_AGO.entries()) {
      // WHEN: a list is asked for in the words of how long ago it was
      // THEN: it shows the ones it says
      await expectListShows(
        page,
        root,
        { entity: 'People', title: `Called ${String(index + 1)}`, if: condition },
        { shown, hidden: everyone.filter((name) => !(shown as readonly string[]).includes(name)) }
      )
    }

    const before = await appText(root)
    for (const is of ['more-than', 'greater-than', 'less-than', '>', '<']) {
      // WHEN: the test may mean longer ago as well as later
      const refused = await runOp(root, 'add_page', {
        entity: 'People',
        pattern: 'list',
        who: 'anyone',
        title: 'Called',
        if: [{ detail: 'Called on', is, value: '30 days ago' }],
      })
      // THEN: nothing is written, and the answer says which test is longer ago and which is later
      expect(refused.status, is).toBe('refused')
      expect(refused.summary, is).toMatch(/"before"[^."]*longer ago/i)
      expect(refused.summary, is).toMatch(/"after"[^."]*more recent/i)
    }
    expect(await appText(root)).toBe(before)
  })

  // GIVEN: a post closed 40 days ago and one closed 5 days ago
  // WHEN: an email of those closed "more than 30 days ago" runs on its schedule
  // THEN: one leaves, about the first
  await expectOneEmail(mailpit, 'Closes on more than 30 days ago', {
    found: `closes_on: '${dayFromToday(-40)}'`,
    other: `closes_on: '${dayFromToday(-5)}'`,
  })
}

async function expectRefusalKeepsHerCondition(): Promise<void> {
  // GIVEN: tasks with a due date
  await withProject(FRAMED_YAML, async (root) => {
    for (const sent of [
      { Due: 'the day after the fair' },
      'Due is the day after the fair',
      [{ detail: 'Due', is: 'equal-to', value: 'the day after the fair' }],
    ]) {
      // WHEN: a list is asked for on a day that cannot be read
      const refused = await runOp(root, 'add_page', {
        entity: 'Tasks',
        pattern: 'list',
        who: 'anyone',
        title: 'After the fair',
        if: sent,
      })

      // THEN: refused, saying how a day is said, and never handing her another condition
      expect(refused.status).toBe('refused')
      expect(refused.summary).toMatch(/in 2 days/i)
      expect(refused.summary).not.toMatch(/"is":\s*"(?:before|after|not-equal-to)"/)
      expect(refused.summary).not.toMatch(/"value":\s*"today"/)
    }
    expect(await appText(root)).toBe(FRAMED_YAML)
  })
}

async function expectPlainComparisonsRead(page: Page): Promise<void> {
  const more = { shown: ['Ingrid Halden'], hidden: ['Paul Reyes', 'Alice Okonjo', 'Hélène Lefort'] }
  const less = { shown: ['Paul Reyes'], hidden: ['Ingrid Halden'] }
  // GIVEN: people who owe 1200, 800 and nothing
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    for (const [index, [condition, names]] of (
      [
        [[{ detail: 'Still due', is: 'greater-than', value: '1000' }], more],
        ['Still due greater than 1000', more],
        ['Still due is more than 1000', more],
        [[{ detail: 'Still due', is: 'less-than', value: '1000' }], less],
        ['Still due less than 1000', less],
      ] as const
    ).entries()) {
      // WHEN: a list is asked for in the words of a comparison, as a condition or as a sentence
      // THEN: it is made, and shows the ones it says
      await expectListShows(
        page,
        root,
        { entity: 'People', title: `Compared ${String(index + 1)}`, if: condition },
        names
      )
    }
  })
}

async function expectNoneLinkedFound(page: Page): Promise<void> {
  // GIVEN: two people, one of whom was called
  await withProject(CALLED_YAML, async (root) => {
    await seedProject(root, {
      people:
        'records:\n  - { key: halden, fields: { name: Ingrid Halden } }\n  - { key: reyes, fields: { name: Paul Reyes } }\n',
      calls:
        "records:\n  - { key: first, fields: { said: Will think, person: '@people.halden' } }\n",
    })
    // WHEN: a list of those whose calls are empty is added, then one of those whose calls are not
    // THEN: the first shows the one never called, the second the other
    for (const [title, is, shown, hidden] of [
      ['Never called', 'empty', 'Paul Reyes', 'Ingrid Halden'],
      ['Called', 'filled', 'Ingrid Halden', 'Paul Reyes'],
    ] as const) {
      await expectListShows(
        page,
        root,
        { entity: 'People', title, if: [{ detail: 'Calls', is }] },
        { shown: [shown], hidden: [hidden] }
      )
    }
  })
}

async function expectMonthsAndWeeksRead(page: Page): Promise<void> {
  // GIVEN: people whose last news is 40, 7, 5 and 3 days old
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    for (const [value, days] of [
      ['1 month ago', '30 days ago'],
      ['il y a 2 semaines', '14 days ago'],
    ] as const) {
      // WHEN: a list is asked for in months or in weeks
      const args = {
        entity: 'People',
        pattern: 'list',
        who: 'anyone',
        title: `Quiet since ${days}`,
        if: [{ detail: 'Last news', is: 'before', value }],
      }
      const result = await runOp(root, 'add_page', args)

      // THEN: the answer says the days it counted, and the page shows the first alone
      expectDone(result)
      expect(result.summary).toContain(days)
      await whileRunning(root, async (url) => {
        await page.goto(`${url}${result.showMe ?? ''}`)
        await expect(page.getByText('Ingrid Halden').first()).toBeVisible()
        for (const name of ['Paul Reyes', 'Alice Okonjo', 'Hélène Lefort'])
          await expect(page.getByText(name)).toHaveCount(0)
      })
    }
  })
}

async function expectNoOnAnAddedYesNo(page: Page): Promise<void> {
  // GIVEN: four people the app already holds
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })

    // WHEN: a yes or no is added to them, and one of them is ticked
    expectDone(
      await runOp(root, 'add_field', { entity: 'People', name: 'Vegetarian', kind: 'yes-no' })
    )
    await whileRunning(root)
    changeRows(root, "UPDATE people SET vegetarian = 1 WHERE name = 'Paul Reyes'")

    // THEN: a list of those where it is "no" shows the three others
    await expectListShows(
      page,
      root,
      {
        entity: 'People',
        title: 'Eats everything',
        if: [{ detail: 'Vegetarian', is: 'equal-to', value: 'no' }],
      },
      { shown: ['Ingrid Halden', 'Alice Okonjo', 'Hélène Lefort'], hidden: ['Paul Reyes'] }
    )
  })
}

async function expectNeverAnsweredSaid(page: Page): Promise<void> {
  // GIVEN: two people who refused, one who did not, and one nobody asked
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    changeRows(root, "UPDATE people SET refused = NULL WHERE name = 'Hélène Lefort'")

    // WHEN: a list of those whose refusal is "no" is added
    const result = await runOp(root, 'add_page', {
      entity: 'People',
      pattern: 'list',
      who: 'anyone',
      title: 'We may call',
      if: [{ detail: 'Refused', is: 'equal-to', value: 'no' }],
    })

    // THEN: the answer says who is left out, and the page shows the third alone
    expectDone(result)
    expect(result.summary).toMatch(/nobody ever answered Refused/)
    await whileRunning(root, async (url) => {
      await page.goto(`${url}${result.showMe ?? ''}`)
      await expect(page.getByText('Alice Okonjo').first()).toBeVisible()
      for (const name of ['Ingrid Halden', 'Paul Reyes', 'Hélène Lefort'])
        await expect(page.getByText(name)).toHaveCount(0)
    })
  })
}

async function expectAmountComparedAsNumber(): Promise<void> {
  // GIVEN: an automation asked for each person added with more than 1000 billed
  await withProject(PEOPLE_YAML, async (root) => {
    expectDone(
      await runOp(root, 'add_automation', {
        name: 'Stop the calls',
        entity: 'People',
        when: 'added',
        if: [{ detail: 'Billed', is: 'greater-than', value: '1000' }],
        do: 'set',
        set: { detail: 'Refused', value: 'yes' },
      })
    )
    await whileRunning(root, async (url) => {
      // WHEN: people billed 900 then 1200 are added
      const add = async (name: string, billed: number): Promise<void> => {
        const added = await fetch(`${url}/api/tables/people/records`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: new URL(url).origin },
          body: JSON.stringify({ fields: { name, billed } }),
        })
        expect(added.status, await added.text()).toBe(201)
      }
      await add('Ingrid Halden', 900)
      await add('Paul Reyes', 1200)

      // THEN: it runs for the second alone
      const stopped = async (): Promise<readonly string[]> => {
        const { records } = (await (await fetch(`${url}/api/tables/people/records`)).json()) as {
          records: ReadonlyArray<{ fields: { name: string; refused?: boolean | null } }>
        }
        return records.filter((one) => one.fields.refused === true).map((one) => one.fields.name)
      }
      await expect(async () => expect(await stopped()).toContain('Paul Reyes')).toPass({
        timeout: 10_000,
      })
      expect(await stopped()).toEqual(['Paul Reyes'])
    })
  })
}

async function expectWorkedOutYesNo(page: Page): Promise<void> {
  // GIVEN: people of whom the app works out whether they owe something
  await withProject(PEOPLE_YAML, async (root) => {
    await seedProject(root, { people: FOUR_PEOPLE })
    // WHEN: a list of those where it is "non" is added
    // THEN: it shows them, and only them
    await expectListShows(
      page,
      root,
      {
        entity: 'People',
        title: 'Settled',
        if: [{ detail: 'Owes', is: 'equal-to', value: 'non' }],
      },
      { shown: ['Alice Okonjo', 'Hélène Lefort'], hidden: ['Ingrid Halden', 'Paul Reyes'] }
    )
  })
}

async function expectNextSevenDays(page: Page): Promise<void> {
  // GIVEN: tasks due yesterday, in two days and in twenty days
  await withProject(FRAMED_YAML, async (root) => {
    await seedProject(root, { tasks: THREE_TASKS })
    // WHEN: a list of what is due in the "next 7 days" is added
    // THEN: it shows the second alone
    await expectListShows(
      page,
      root,
      {
        entity: 'Tasks',
        title: 'This coming week',
        if: [{ detail: 'Due', is: 'equal-to', value: 'next 7 days' }],
      },
      { shown: ['Call the printer'], hidden: ['Send the quote', 'Book the fair'] }
    )
  })
}

interface Mail {
  readonly email: (name: string) => string
  readonly getSmtpEnv: (from?: string) => Record<string, string>
  readonly waitForEmail: (
    match: (sent: { To: ReadonlyArray<{ Address: string }> }) => boolean
  ) => Promise<unknown>
  readonly getEmails: () => Promise<
    ReadonlyArray<{ readonly To: ReadonlyArray<{ readonly Address: string }> }>
  >
}

/** One email leaves for the post `if` finds, none for the other. */
async function expectOneEmail(
  mailpit: Mail,
  condition: Record<string, unknown> | string,
  posts: { readonly found: string; readonly other: string },
  since?: (root: string) => void
): Promise<void> {
  await withProject(PLANNED_YAML, async (root) => {
    const found = mailpit.email('found')
    const other = mailpit.email('other')
    await seedProject(root, {
      posts: `records:
  - { key: found, fields: { title: Found, tell: ${found}, ${posts.found} } }
  - { key: other, fields: { title: Other, tell: ${other}, ${posts.other} } }
`,
    })
    since?.(root)
    expectDone(
      await runOp(root, 'add_automation', {
        name: 'Tell them',
        entity: 'Posts',
        when: 'schedule',
        schedule: 'every day at 8:00',
        if: typeof condition === 'string' ? condition : [condition],
        do: 'email',
        to: 'Tell',
        subject: 'About {Title}',
        message: 'Here is the news.',
      })
    )
    await runAutomation(root, 'tell-them', mailpit.getSmtpEnv('noreply@sovrium.com'))
    await mailpit.waitForEmail((sent) => sent.To[0]?.Address === found)
    expect((await mailpit.getEmails()).filter((sent) => sent.To[0]?.Address === other)).toEqual([])
  })
}

async function expectAddedInTheLastWeek(mailpit: Mail): Promise<void> {
  // GIVEN: a post added today and one a month ago
  // WHEN: an email of those added in the "last 7 days" runs on its schedule
  // THEN: one leaves, about the first
  await expectOneEmail(
    mailpit,
    { detail: 'Added', is: 'equal-to', value: 'last 7 days' },
    { found: 'status: Ready', other: 'status: Ready' },
    (root) => {
      changeRows(
        root,
        `UPDATE posts SET added = CASE typeof(added) WHEN 'integer' THEN added - 2592000000 ELSE '${dayFromToday(-30)}T09:00:00.000Z' END WHERE title = 'Other'`
      )
    }
  )
}

async function expectPlannedToday(mailpit: Mail): Promise<void> {
  // GIVEN: a post planned today at noon and one tomorrow
  // WHEN: an email of those planned "today" runs on its schedule
  // THEN: one leaves, about the first
  await expectOneEmail(
    mailpit,
    { detail: 'Planned for', is: 'equal-to', value: 'today' },
    {
      found: `planned_for: '${dayFromToday(0)}T12:00:00Z'`,
      other: `planned_for: '${dayFromToday(1)}T12:00:00Z'`,
    }
  )
}

async function expectInTwoDays(mailpit: Mail): Promise<void> {
  // GIVEN: a post that closes in two days and one today
  // WHEN: an email of those closing "in 2 days" runs on its schedule
  // THEN: one leaves, about the first
  await expectOneEmail(
    mailpit,
    { detail: 'Closes on', is: 'equal-to', value: 'in 2 days' },
    { found: `closes_on: '${dayFromToday(2)}'`, other: `closes_on: '${dayFromToday(0)}'` }
  )
}

/** An automation that marks each draft ready, on `schedule`. */
const readyOn = (schedule: string, name = 'Mark ready') => ({
  name,
  entity: 'Posts',
  when: 'schedule',
  schedule,
  if: [{ detail: 'Status', is: 'equal-to', value: 'Draft' }],
  do: 'set',
  set: { detail: 'Status', value: 'Ready' },
})

async function expectCronTaken(): Promise<void> {
  // GIVEN: posts
  await withProject(PLANNED_YAML, async (root) => {
    // WHEN: an automation is asked for every weekday at nine, written as a cron expression
    expectDone(await runOp(root, 'add_automation', readyOn('0 9 * * 1-5')))

    // THEN: it runs on those days
    expect(await appText(root)).toMatch(/expression: ['"]?(0 9 \* \* 1-5|every weekday at 0?9:00)/i)

    // WHEN: a schedule that cannot be read is asked for
    const refused = await runOp(root, 'add_automation', readyOn('whenever it rains', 'Wet days'))

    // THEN: refused, and each schedule the refusal names is itself taken
    expect(refused.status).toBe('refused')
    const named = [...refused.summary.matchAll(/"([^"]+)"/g)]
      .map((match) => match[1] ?? '')
      .filter((text) => /^every\b|^[\d*/,-]+( [\d*/,-]+){4}$/.test(text))
    expect(named.length).toBeGreaterThan(0)
    for (const [index, schedule] of named.entries()) {
      expectDone(
        await runOp(root, 'add_automation', readyOn(schedule, `Named ${String(index + 1)}`))
      )
    }
  })
}

const OWNER = 'helene@atelier-lune.example'

/** An email of the ready posts, to whoever asked. */
const TELL_ME = {
  name: 'Tell me',
  entity: 'Posts',
  when: 'schedule',
  schedule: 'every day at 8:00',
  if: [{ detail: 'Status', is: 'equal-to', value: 'Ready' }],
  do: 'email',
  to: 'me',
  subject: 'Ready: {Title}',
  message: 'It is ready.',
}

async function expectMeIsTheOwner(): Promise<void> {
  // GIVEN: an app whose owner has an account
  await withProject(PLANNED_YAML, async (root) => {
    await seedProject(root, {
      users: `users:
  - email: ${OWNER}
    name: Hélène Lefort
    role: admin
    password: 'Atelier-Lune-Spec-2026'
`,
    })
    // WHEN: an email is to go to "me"
    const result = await runOp(root, 'add_automation', TELL_ME)

    // THEN: it goes to her address, and the answer says that it goes to her
    expectDone(result)
    expect(await appText(root)).toContain(OWNER)
    expect(result.summary).toMatch(new RegExp(`${OWNER}|\\byou\\b`, 'i'))
  })

  // GIVEN: the same app with no account yet
  await withProject(PLANNED_YAML, async (root) => {
    // WHEN: an email is to go to "me"
    const result = await runOp(root, 'add_automation', TELL_ME)

    // THEN: refused, saying to make the owner's account or to give an address
    expect(result.status).toBe('refused')
    expect(result.summary).toMatch(/account/i)
    expect(result.summary).toMatch(/address/i)
    expect(await appText(root)).toBe(PLANNED_YAML)
  })
}

async function expectPersonNamedOnTheRecordTold(mailpit: Mail): Promise<void> {
  const found = mailpit.email('found')
  const other = mailpit.email('other')
  // GIVEN: two deals, each followed by someone who has an account, one of them ready
  await withProject(FOLLOWED_YAML, async (root) => {
    await seedProject(root, {
      users: `users:
  - { email: ${found}, name: Nora Halden, role: member, password: 'Atelier-Lune-Spec-2026' }
  - { email: ${other}, name: Tom Reyes, role: member, password: 'Atelier-Lune-Spec-2026' }
`,
      deals: `records:
  - { key: halden, fields: { title: Halden, followed_by: '@user:${found}', status: Ready } }
  - { key: reyes, fields: { title: Reyes, followed_by: '@user:${other}', status: Draft } }
`,
    })

    // WHEN: an email about each deal that is ready goes to who follows it
    const result = await runOp(root, 'add_automation', {
      ...TELL_ME,
      name: 'Tell who follows it',
      entity: 'Deals',
      to: 'Followed by',
    })
    expectDone(result)
    await runAutomation(root, 'tell-who-follows-it', mailpit.getSmtpEnv('noreply@sovrium.com'))

    // THEN: one email leaves, to the address of that person's account
    await mailpit.waitForEmail((sent) => sent.To[0]?.Address === found)
    expect((await mailpit.getEmails()).filter((sent) => sent.To[0]?.Address === other)).toEqual([])
  })
}

async function expectAddressNeverInvented(): Promise<void> {
  const invented = 'user@example.com'
  // GIVEN: an app nobody has an account in
  await withProject(PLANNED_YAML, async (root) => {
    await inWindow(root, async (window) => {
      // WHEN: the AI would send an email to an address she never wrote
      const { card, change: made } = await window.ask(
        'add_automation',
        { ...TELL_ME, to: invented },
        'Tell me every morning which posts are ready'
      )

      // THEN: nothing is added, she is not asked about that address, and the AI is told to ask for hers
      expect(card).toBeUndefined()
      expect(made).toBeUndefined()
      expect(await appText(root)).toBe(PLANNED_YAML)
      const told = JSON.stringify(window.fake.requests().at(-1)?.messages ?? [])
      expect(told).toMatch(/ask .{0,60}address/i)

      // WHEN: the address is one she wrote
      const written = await window.ask(
        'add_automation',
        { ...TELL_ME, to: OWNER },
        `Tell ${OWNER} every morning which posts are ready`
      )

      // THEN: it is taken, with her yes when one is asked
      const added = written.card === undefined ? written.change : await window.yes(written.card)
      expect(added).toBeDefined()
      expect(await appText(root)).toContain(OWNER)
    })
  })
}

async function expectAddressOpens(): Promise<void> {
  // GIVEN: quotes shown by a page of one record, then by a list
  await withProject(QUOTES_YAML, async (root) => {
    // WHEN: operations on them are done
    const results = [
      await runOp(root, 'where_is', { query: 'Quotes' }),
      await runOp(root, 'add_field', { entity: 'Quotes', name: 'Due', kind: 'date' }),
      await runOp(root, 'change', {
        thing: 'Status',
        in: 'Quotes',
        setting: 'choices',
        value: ['Draft', 'Sent', 'Accepted'],
      }),
      await runOp(root, 'rename_label', { from: 'Quotes', to: 'Offers' }),
    ]

    // THEN: the address each offers is the list's
    expect(JSON.stringify(results)).not.toContain('/quotes/:id')
    for (const result of results.slice(1)) {
      expectDone(result)
      expect(result.showMe).toBe('/quotes')
    }
  })
}

// ---------------------------------------------------------------------------
// What the AI is given, and what the person never reads
// ---------------------------------------------------------------------------

async function expectListSentAsText(): Promise<void> {
  // GIVEN: quotes that are draft or sent
  await withProject(QUOTES_YAML, async (root) => {
    // WHEN: three choices are sent as a list written in text
    expectDone(
      await runOp(root, 'change', {
        thing: 'Status',
        in: 'Quotes',
        setting: 'choices',
        value: '["Draft", "Sent", "Accepted"]',
      })
    )

    // THEN: the status has those three
    const app = Bun.YAML.parse(await appText(root)) as {
      tables: ReadonlyArray<{ fields: ReadonlyArray<{ name: string; options?: unknown }> }>
    }
    expect(app.tables[0]?.fields.find((field) => field.name === 'status')?.options).toEqual([
      'Draft',
      'Sent',
      'Accepted',
    ])
  })
}

/** The arguments of a tool that say nothing of what they hold, by path. */
function untyped(schema: unknown, path: string): readonly string[] {
  if (typeof schema !== 'object' || schema === null) return []
  const node = schema as {
    readonly type?: unknown
    readonly properties?: Record<string, unknown>
    readonly items?: unknown
  }
  return [
    ...(node.type === undefined ? [path] : []),
    ...Object.entries(node.properties ?? {}).flatMap(([key, value]) =>
      untyped(value, `${path}.${key}`)
    ),
    ...(node.items === undefined ? [] : untyped(node.items, `${path}[]`)),
  ]
}

async function expectEveryArgumentTyped(): Promise<void> {
  // GIVEN: the operations as an AI tool lists them
  const listed = await captureCliCommand('op', ['--list'])
  const operations = JSON.parse(listed.stdout) as ReadonlyArray<{
    name: string
    inputSchema: unknown
  }>
  expect(operations.map((operation) => operation.name)).toContain('change')
  // THEN: every argument has its type
  expect(operations.flatMap((one) => untyped(one.inputSchema, one.name))).toEqual([])

  // GIVEN: the desktop app's window on an app
  await withProject(QUOTES_YAML, async (root) => {
    await inWindow(root, async (window) => {
      // WHEN: a request is sent
      await window.say('What would you like to change?')
      // THEN: every argument of every tool the model received has its type
      const tools = (window.fake.requests()[0]?.tools ?? []) as ReadonlyArray<{
        function: { name: string; parameters: unknown }
      }>
      expect(tools.length).toBeGreaterThan(5)
      expect(
        tools.flatMap((tool) => untyped(tool.function.parameters, tool.function.name))
      ).toEqual([])
    })
  })
}

async function expectUnfinishedSaid(): Promise<void> {
  const look = {
    kind: 'tool_calls',
    calls: [{ name: 'sovrium_where_is', arguments: { query: 'Quotes' } }],
  } as const
  const add = {
    kind: 'tool_calls',
    calls: [
      {
        name: 'sovrium_add_entities',
        arguments: {
          entities: [{ name: 'Suppliers', fields: [{ name: 'Phone', kind: 'phone' }] }],
        },
      },
    ],
  } as const
  // GIVEN: a model that stops with no word, or that never comes to an end
  for (const turns of [
    [{ kind: 'text', content: '' }],
    [add, { kind: 'text', content: '' }],
    [add, ...Array.from({ length: 30 }, () => look)],
  ] as const) {
    await withProject(QUOTES_YAML, async (root) => {
      await inWindow(root, async (window) => {
        // WHEN: the request ends
        const frames = await window.play(turns)

        // THEN: she reads that it stopped before the end, and what was changed all the same
        const said = frames
          .filter((frame) => frame.type === 'content')
          .map((frame) => String(frame.text))
          .join('\n')
        expect(said).toMatch(/stopped before the end/i)
        if (turns[0] === add) expect(said).toContain('Suppliers')
        else expect(said).toMatch(/nothing (?:was )?changed/i)
      })
    })
  }
}

async function expectCallNeverRead(): Promise<void> {
  // GIVEN: a model that writes its call as text
  await withProject(QUOTES_YAML, async (root) => {
    await inWindow(root, async (window) => {
      for (const written of [
        '{"name": "sovrium_add_field", "arguments": {"entity": "Quotes", "name": "Due", "kind": "date"}}',
        'sovrium_add_field(entity="Quotes", name="Due", kind="date")',
      ]) {
        // WHEN: the request ends
        const from = window.builder.frames().length
        await window.say(written)

        // THEN: the person was told something, and never that call
        const read = window.builder
          .frames()
          .slice(from)
          .filter((frame) => ['content', 'plan', 'question', 'change'].includes(String(frame.type)))
          .map((frame) => String(frame.text))
        expect(read.length).toBeGreaterThan(0)
        expect(read.join('\n')).not.toMatch(/sovrium_|"arguments"|kind=/)
      }
    })
  })
}

// ---------------------------------------------------------------------------

/** Values that come back show on the list she already has open. */
async function expectBackOnTheOpenList(page: Page): Promise<void> {
  await withProject(COMPANIES_YAML, async (root) => {
    // GIVEN: two companies whose city went with her yes
    await seedProject(root, {
      companies: `records:
  - { key: lefort, fields: { name: Lefort Architectes, city: Nantes } }
  - { key: okonjo, fields: { name: Okonjo Textiles, city: Roubaix } }
`,
    })
    await inWindow(root, async (window) => {
      const { card } = await window.ask('remove', { thing: 'City', in: 'Companies' })
      expect(card, 'the removal of a filled detail asks first').toBeDefined()
      await window.yes(card!)

      // GIVEN: the app running, and its list of companies open
      await whileRunningLive(root, async (url) => {
        await page.goto(`${url}/companies`)
        await expect(page.getByRole('cell', { name: 'Lefort Architectes' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'City' })).toHaveCount(0)

        // WHEN: she goes back to before the city went, and leaves the list as it is
        const asked = await window.goBack(0)
        expect(asked?.type).toBe('confirm')
        await window.yes(asked!)

        // THEN: the list shows the city of each company again, without her reloading it
        await expect(page.getByRole('columnheader', { name: 'City' })).toBeVisible()
        await expect(page.getByRole('cell', { name: 'Nantes' })).toBeVisible()
        await expect(page.getByRole('cell', { name: 'Roubaix' })).toBeVisible()
      })
    })
  })
}

/** Clients, one of whom gave no email. */
const CLIENTS_TO_REMIND_YAML = `name: atelier-lune
tables:
  - id: 1
    name: clients
    label: Clients
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
      - id: 3
        name: status
        label: Status
        type: single-select
        options: [Ready, Draft]
`

async function expectOthersToldPastAnEmptyAddress(mailpit: Mail): Promise<void> {
  const first = mailpit.email('first')
  const last = mailpit.email('last')
  // GIVEN: three clients to write to, the second with no email
  await withProject(CLIENTS_TO_REMIND_YAML, async (root) => {
    await seedProject(root, {
      clients: `records:
  - { key: halden, fields: { name: Halden, email: ${first}, status: Ready } }
  - { key: morel, fields: { name: Morel, status: Ready } }
  - { key: reyes, fields: { name: Reyes, email: ${last}, status: Ready } }
`,
    })

    // WHEN: an email about each of them goes to their email
    const result = await runOp(root, 'add_automation', {
      ...TELL_ME,
      name: 'Tell each client',
      entity: 'Clients',
      to: 'Email',
      subject: 'About {Name}',
    })
    expectDone(result)
    await runAutomation(root, 'tell-each-client', mailpit.getSmtpEnv('noreply@sovrium.com'))

    // THEN: the first and the third are told, and the second stops nobody
    await mailpit.waitForEmail((sent) => sent.To[0]?.Address === first)
    await mailpit.waitForEmail((sent) => sent.To[0]?.Address === last)
    // AND: the answer says that only those with an email are written to
    expect(String(result.summary)).toContain('when there is one')
  })
}

test.describe('US-AI-EDIT-OPERATIONS-SEEN: what I asked for is there when I look', () => {
  test(
    'CLI-OP-SEEN-001: should show a new detail on the list, the record sheet and the form that name its kind\u2019s details',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: companies on a list, a sheet and a form
      // WHEN: a VAT number is added
      // THEN: the three show it, and the answer names them
      await expectDetailWhereItIsLookedFor(page)
    }
  )

  test(
    'CLI-OP-SEEN-002: should leave a page any visitor can open without the new detail, and say so',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a page visitors open
      // WHEN: a VAT number is added
      // THEN: it does not show it, and the answer says so
      await expectVisitorsPageLeftAlone()
    }
  )

  test(
    'CLI-OP-SEEN-003: should take the menu line of a removed page away, and the group it leaves empty',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a menu with a line to the calls page
      // WHEN: that page is removed
      // THEN: the line is gone and the others are there
      await expectMenuLineGone()
    }
  )

  test(
    'CLI-OP-SEEN-004: should name the page whose link leads to a removed one',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a link to the calls page on the home page
      // WHEN: the calls page is removed
      // THEN: the answer names the home page
      await expectLinkElsewhereNamed()
    }
  )

  test(
    'CLI-OP-SEEN-005: should give a new page its menu line, its title, the frame and the columns of the others',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: pages that share a frame with a menu
      // WHEN: a list of late tasks is added
      // THEN: it is opened from the menu and looks like the others
      await expectNewPageBelongs(page)
    }
  )

  test(
    'CLI-OP-SEEN-006: should offer a new choice where a page repeats the list of choices',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a menu that repeats the stages
      // WHEN: a stage is added
      // THEN: the menu offers it
      await expectChoiceOfferedWhereRepeated()
    }
  )

  test(
    'CLI-OP-SEEN-007: should say when no page lets anyone choose a new choice yet',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an outcome only a button changes
      // WHEN: a choice is added to it
      // THEN: the answer says that no page offers it
      await expectUnreachableChoiceSaid()
    }
  )

  test(
    'CLI-OP-SEEN-008: should test a worked out date as a date',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: people with news 40, 7, 5 and 3 days old
      // WHEN: a list of those before "30 days ago" is added
      // THEN: it shows the first alone
      await expectWorkedOutDate(page)
    }
  )

  test(
    'CLI-OP-SEEN-009: should test a worked out amount as a number',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: people who owe 1200, 800 and nothing
      // WHEN: a list of those with more than 1000 still due is added
      // THEN: it shows the first alone
      await expectWorkedOutNumber(page)
    }
  )

  test(
    'CLI-OP-SEEN-010: should show in a list of "no" the records that were there before the yes or no was added',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: four people the app already holds
      // WHEN: a yes or no is added, one is ticked, and a list of the "no" is added
      // THEN: it shows the three others
      await expectNoOnAnAddedYesNo(page)
    }
  )

  test(
    'CLI-OP-SEEN-011: should show only the records where a yes or no the app works out is "non"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: people of whom the app works out whether they owe
      // WHEN: a list of those where it is "non" is added
      // THEN: it shows them alone
      await expectWorkedOutYesNo(page)
    }
  )

  test(
    'CLI-OP-SEEN-012: should list what is due in the "next 7 days"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: tasks due yesterday, in two days and in twenty
      // WHEN: a list of the next 7 days is added
      // THEN: it shows the second alone
      await expectNextSevenDays(page)
    }
  )

  test(
    'CLI-OP-SEEN-013: should email on schedule about what was added in the "last 7 days"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ mailpit }) => {
      // GIVEN: one added today, one a month ago
      // WHEN: the email runs
      // THEN: one leaves, about the first
      await expectAddedInTheLastWeek(mailpit)
    }
  )

  test(
    'CLI-OP-SEEN-014: should email on schedule about what is planned "today", whatever the hour',
    { tag: ['@spec', '@domain:ai'] },
    async ({ mailpit }) => {
      // GIVEN: one planned today at noon, one tomorrow
      // WHEN: the email runs
      // THEN: one leaves, about the first
      await expectPlannedToday(mailpit)
    }
  )

  test(
    'CLI-OP-SEEN-015: should email on schedule about what closes "in 2 days"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ mailpit }) => {
      // GIVEN: one closing in two days, one today
      // WHEN: the email runs
      // THEN: one leaves, about the first
      await expectInTwoDays(mailpit)
    }
  )

  test(
    'CLI-OP-SEEN-016: should accept an automation asked for "0 9 * * 1-5", and each schedule named by a refusal',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: posts
      // WHEN: a cron expression, then each named schedule, is asked for
      // THEN: each is taken
      await expectCronTaken()
    }
  )

  test(
    'CLI-OP-SEEN-017: should send an email for "me" to the owner of the app, or say what is missing',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an owner with an account, then none
      // WHEN: an email is to go to "me"
      // THEN: it goes to her, or the answer says what to do
      await expectMeIsTheOwner()
    }
  )

  test(
    'CLI-OP-SEEN-018: should always offer an address that opens',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: quotes on a page of one record, then on a list
      // WHEN: operations on them are done
      // THEN: the list's address is offered
      await expectAddressOpens()
    }
  )

  test(
    'CLI-OP-SEEN-019: should read a list of choices sent as text as the list it holds',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: quotes with two choices
      // WHEN: three are sent as text
      // THEN: there are three
      await expectListSentAsText()
    }
  )

  test(
    'CLI-OP-SEEN-020: should give the type of every argument a model may fill',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the tools as listed, and as a model receives them
      // WHEN: they are read
      // THEN: every argument has its type
      await expectEveryArgumentTyped()
    }
  )

  test(
    'CLI-OP-SEEN-021: should never show the person a call the model wrote as text',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a model that writes its call as text
      // WHEN: the request ends
      // THEN: the person never reads it
      await expectCallNeverRead()
    }
  )

  test(
    'CLI-OP-SEEN-022: should follow a choice written with other capitals in the list, the menu of choices and the button that name it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: a list, a menu of choices and a button that name a choice
      // WHEN: that choice is written with other capitals
      // THEN: each names it as it is now written, and the list shows the same record
      await expectNewWordingFollowedEverywhere(page)
    }
  )

  test(
    'CLI-OP-SEEN-023: should never hand back another condition than the one she asked for',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: tasks with a due date
      // WHEN: a list is asked for on a day that cannot be read
      // THEN: refused, saying how a day is said, with no other condition offered
      await expectRefusalKeepsHerCondition()
    }
  )

  test(
    'CLI-OP-SEEN-024: should read "greater than" and "less than" as a condition and in a sentence',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: people who owe 1200, 800 and nothing
      // WHEN: lists are asked for with those words
      // THEN: each shows the ones it says
      await expectPlainComparisonsRead(page)
    }
  )

  test(
    'CLI-OP-SEEN-025: should say that a request stopped before its end, and what it changed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a model that stops with no word, or never comes to an end
      // WHEN: the request ends
      // THEN: she reads that it stopped, and what was changed
      await expectUnfinishedSaid()
    }
  )

  test(
    'CLI-OP-SEEN-026: should never send an email to an address she did not write',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app nobody has an account in
      // WHEN: the AI would use an address it made up
      // THEN: nothing is added, and the AI is told to ask for hers
      await expectAddressNeverInvented()
    }
  )

  test(
    'CLI-OP-SEEN-027: should show the people whose calls are empty, and those whose calls are not',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: two people, one of whom was called
      // WHEN: a list of those whose calls are empty is added, then the other way round
      // THEN: each shows the one it says
      await expectNoneLinkedFound(page)
    }
  )

  test(
    'CLI-OP-SEEN-028: should read "1 month ago" and "il y a 2 semaines" as days, and say how many',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: people whose last news is 40, 7, 5 and 3 days old
      // WHEN: a list is asked for in months, then in weeks
      // THEN: the answer says the days it counted, and the page shows the first alone
      await expectMonthsAndWeeksRead(page)
    }
  )

  test(
    'CLI-OP-SEEN-029: should send an email about a deal to the account of who follows it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ mailpit }) => {
      // GIVEN: deals followed by people who have an account, one deal ready
      // WHEN: an email about the ready ones goes to "Followed by"
      // THEN: one email leaves, to that person's address
      await expectPersonNamedOnTheRecordTold(mailpit)
    }
  )

  test(
    'CLI-OP-SEEN-030: should say that the records nobody answered are left out of a list of "no"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: a yes or no with no starting value: two yes, one no, one nobody answered
      // WHEN: a list of those at "no" is added
      // THEN: it shows the third alone, and the answer says who is left out
      await expectNeverAnsweredSaid(page)
    }
  )

  test(
    'CLI-OP-SEEN-031: should run for an amount over 1000 and not for 900 when a person is added',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an automation asked for each person added with more than 1000 billed
      // WHEN: people billed 900 then 1200 are added
      // THEN: it runs for the second alone
      await expectAmountComparedAsNumber()
    }
  )

  test(
    'CLI-OP-SEEN-032: should show the values that came back on a list already open',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page }) => {
      // GIVEN: two companies whose city went with her yes, and their list open in the running app
      // WHEN: she goes back to before the city went
      // THEN: the open list shows each city again, without her reloading it
      await expectBackOnTheOpenList(page)
    }
  )

  test(
    'CLI-OP-SEEN-033: should email the other clients when one of them has no address',
    { tag: ['@spec', '@domain:ai'] },
    async ({ mailpit }) => {
      // GIVEN: three clients to write to, the second with no email
      // WHEN: an email about each of them goes to their email
      // THEN: the first and the third are told, and the second stops nobody
      await expectOthersToldPastAnEmptyAddress(mailpit)
    }
  )

  test(
    'CLI-OP-SEEN-035: should read "more than 30 days ago" as before that day, in a list and in an automation, and refuse a test that may mean either',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, mailpit }) => {
      // GIVEN: people called 40, 5 and 3 days ago, and posts closed 40 and 5 days ago
      // WHEN: a list and an email are asked for those "more than 30 days ago"
      // THEN: each finds the one of 40 days ago, and a test with two readings is refused
      await expectLongAgoReadAsSaid(page, mailpit)
    }
  )

  test(
    'CLI-OP-SEEN-REGRESSION: what was asked is where the person looks, and a condition finds what it says',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, mailpit }) => {
      test.setTimeout(420_000)

      await test.step('CLI-OP-SEEN-001: a detail on list, sheet and form', async () => {
        await expectDetailWhereItIsLookedFor(page)
      })

      await test.step('CLI-OP-SEEN-002: a visitors\u2019 page is left alone', async () => {
        await expectVisitorsPageLeftAlone()
      })

      await test.step('CLI-OP-SEEN-003: a menu line goes with its page', async () => {
        await expectMenuLineGone()
      })

      await test.step('CLI-OP-SEEN-004: a link left behind is named', async () => {
        await expectLinkElsewhereNamed()
      })

      await test.step('CLI-OP-SEEN-005: a new page belongs', async () => {
        await expectNewPageBelongs(page)
      })

      await test.step('CLI-OP-SEEN-006: a choice where the list is repeated', async () => {
        await expectChoiceOfferedWhereRepeated()
      })

      await test.step('CLI-OP-SEEN-007: a choice nobody can make yet', async () => {
        await expectUnreachableChoiceSaid()
      })

      await test.step('CLI-OP-SEEN-008: a worked out date', async () => {
        await expectWorkedOutDate(page)
      })

      await test.step('CLI-OP-SEEN-009: a worked out amount', async () => {
        await expectWorkedOutNumber(page)
      })

      await test.step('CLI-OP-SEEN-010: "no" on a yes or no added since', async () => {
        await expectNoOnAnAddedYesNo(page)
      })

      await test.step('CLI-OP-SEEN-030: "no" where nobody answered', async () => {
        await expectNeverAnsweredSaid(page)
      })

      await test.step('CLI-OP-SEEN-031: an amount over 1000', async () => {
        await expectAmountComparedAsNumber()
      })

      await test.step('CLI-OP-SEEN-011: a worked out yes or no', async () => {
        await expectWorkedOutYesNo(page)
      })

      await test.step('CLI-OP-SEEN-012: the next 7 days', async () => {
        await expectNextSevenDays(page)
      })

      await test.step('CLI-OP-SEEN-013: added in the last 7 days', async () => {
        await expectAddedInTheLastWeek(mailpit)
      })

      await test.step('CLI-OP-SEEN-014: planned today', async () => {
        await expectPlannedToday(mailpit)
      })

      await test.step('CLI-OP-SEEN-015: in 2 days', async () => {
        await expectInTwoDays(mailpit)
      })

      await test.step('CLI-OP-SEEN-016: a cron expression', async () => {
        await expectCronTaken()
      })

      await test.step('CLI-OP-SEEN-017: "me" is the owner', async () => {
        await expectMeIsTheOwner()
      })

      await test.step('CLI-OP-SEEN-018: an address that opens', async () => {
        await expectAddressOpens()
      })

      await test.step('CLI-OP-SEEN-019: a list sent as text', async () => {
        await expectListSentAsText()
      })

      await test.step('CLI-OP-SEEN-020: every argument has its type', async () => {
        await expectEveryArgumentTyped()
      })

      await test.step('CLI-OP-SEEN-021: a call is never read', async () => {
        await expectCallNeverRead()
      })

      await test.step('CLI-OP-SEEN-022: a choice in other capitals', async () => {
        await expectNewWordingFollowedEverywhere(page)
      })

      await test.step('CLI-OP-SEEN-023: her condition, or none', async () => {
        await expectRefusalKeepsHerCondition()
      })

      await test.step('CLI-OP-SEEN-024: comparisons in plain words', async () => {
        await expectPlainComparisonsRead(page)
      })

      await test.step('CLI-OP-SEEN-035: how long ago reads as it is said, and a test with two readings is refused', async () => {
        await expectLongAgoReadAsSaid(page, mailpit)
      })

      await test.step('CLI-OP-SEEN-025: an unfinished request is said', async () => {
        await expectUnfinishedSaid()
      })

      await test.step('CLI-OP-SEEN-026: an address is never invented', async () => {
        await expectAddressNeverInvented()
      })

      await test.step('CLI-OP-SEEN-027: nobody linked, or somebody', async () => {
        await expectNoneLinkedFound(page)
      })

      await test.step('CLI-OP-SEEN-028: months and weeks', async () => {
        await expectMonthsAndWeeksRead(page)
      })

      await test.step('CLI-OP-SEEN-029: who follows the deal is told', async () => {
        await expectPersonNamedOnTheRecordTold(mailpit)
      })

      await test.step('CLI-OP-SEEN-033: a client with no address stops nobody', async () => {
        await expectOthersToldPastAnEmptyAddress(mailpit)
      })

      await test.step('CLI-OP-SEEN-032: values that come back on an open list', async () => {
        await expectBackOnTheOpenList(page)
      })
    }
  )
})
