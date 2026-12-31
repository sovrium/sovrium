/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a row rule whose `$currentUser` reference the engine cannot
 * resolve.
 *
 * Source story: docs/user-stories/as-developer/tables/permissions/row-rule-current-user-references.md
 *   → US-TABLES-PERMISSIONS-ROW-RULE-CURRENT-USER-REFERENCES
 *
 * The rule: a reference inside a list is resolved entry by entry; a value that
 * names `$currentUser` but cannot be resolved admits no row, on every path and
 * for every rule (read, write, delete); `sovrium validate` and the startup
 * print a warning naming the table and the value.
 *
 * Every table below is the journal's review board: each submission records its
 * author's email, and the board is open to everyone (`read: all`). A reviewer
 * reads every submission but her own (`author neq $currentUser.email`); the
 * misspelled tables carry the same rule with a reference the engine cannot
 * resolve. Ada (`ada@journal.example`) wrote submission 101, Bruno 102, and
 * the editors 103.
 */

const ADA = 'ada@journal.example'

/** The value each review board's read rule compares the author with, under `neq`. */
const MISSPELLED_REFERENCES = {
  submissions_name: '$currentUser.name',
  submissions_leading: ' $currentUser.email',
  submissions_trailing: '$currentUser.email ',
  submissions_case: '$CurrentUser.email',
  submissions_lower: '$currentuser.email',
  submissions_path: '$currentUser.assignment.reviews',
} as const

type MisspelledTable = keyof typeof MISSPELLED_REFERENCES

const submissionFields = [
  { id: 1, name: 'title', type: 'single-line-text' as const },
  { id: 2, name: 'author', type: 'single-line-text' as const },
  { id: 3, name: 'status', type: 'single-line-text' as const },
]

/** One review board whose read rule compares `author` with `value` under `operator`. */
const reviewBoard = (
  id: number,
  name: string,
  operator: 'neq' | 'in',
  value: string | readonly string[]
) => ({
  id,
  name,
  fields: submissionFields,
  permissions: { read: 'all' as const },
  rowLevelPermissions: { read: { when: { field: 'author', operator, value } } },
})

/** A board a signed-in reviewer edits: every submission but those its write rule names. */
const editableBoard = (id: number, name: string, value: string) => ({
  id,
  name,
  fields: submissionFields,
  permissions: {
    read: 'all' as const,
    update: 'authenticated' as const,
    delete: 'authenticated' as const,
  },
  rowLevelPermissions: {
    write: { when: { field: 'author', operator: 'neq' as const, value } },
    delete: { when: { field: 'author', operator: 'neq' as const, value } },
  },
})

/** The journal's review board, with or without sign-in. */
const reviewJournalApp = (withAuth: boolean): AppEncoded => ({
  name: 'review-journal',
  ...(withAuth ? { auth: { strategies: [{ type: 'emailAndPassword' }] } } : {}),
  tables: [
    // The control: a reference the engine resolves
    reviewBoard(1, 'submissions_email', 'neq', '$currentUser.email'),
    ...Object.entries(MISSPELLED_REFERENCES).map(([name, value], index) =>
      reviewBoard(index + 2, name, 'neq', value)
    ),
    // Her own submissions and the editors': a reference inside a list
    reviewBoard(8, 'submissions_listed', 'in', ['$currentUser.email', 'editors@journal.example']),
    editableBoard(9, 'drafts_email', '$currentUser.email'),
    editableBoard(10, 'drafts_name', '$currentUser.name'),
    {
      // A rule naming no one: the published editorials, shown to everyone
      id: 11,
      name: 'editorials',
      fields: submissionFields,
      permissions: { read: 'all' },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq', value: 'published' } },
      },
    },
  ],
  pages: [
    {
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Review board', description: 'Submissions under review' },
      components: [
        {
          type: 'list',
          props: { id: 'board-list' },
          dataSource: { table: 'submissions_name' },
          children: [
            { type: 'text', props: { className: 'submission' }, content: '$record.title' },
          ],
        },
        {
          type: 'list',
          props: { id: 'editorial-list' },
          dataSource: { table: 'editorials' },
          children: [{ type: 'text', props: { className: 'editorial' }, content: '$record.title' }],
        },
      ],
    },
    {
      name: 'submission',
      path: '/board/:id',
      meta: { lang: 'en-US', title: 'Submission', description: 'One submission' },
      dataSource: { table: 'submissions_name', mode: 'single', param: 'id' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
})

/** Every board holds the same three submissions, at ids 101 to 103. */
const seedBoards = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  const boards = [
    'submissions_email',
    ...Object.keys(MISSPELLED_REFERENCES),
    'submissions_listed',
    'drafts_email',
    'drafts_name',
    'editorials',
  ]
  for (const board of boards) {
    await executeQuery(
      `INSERT INTO ${board} (id, title, author, status) VALUES
         (101, 'Tidal energy in narrow straits', '${ADA}', 'published'),
         (102, 'Salt marsh carbon budgets', 'bruno@journal.example', 'draft'),
         (103, 'Notes from the editors', 'editors@journal.example', 'published')`
    )
  }
}

/** The titles a board lists the current caller, sorted. */
async function listedTitles(request: APIRequestContext, board: string): Promise<string[]> {
  const response = await request.get(`/api/tables/${board}/records`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly title: string } }>
  }
  return body.records.map((record) => record.fields.title).toSorted()
}

/** The status each single read of submissions 101 to 103 answers the current caller. */
async function singleReads(request: APIRequestContext, board: string): Promise<number[]> {
  const statuses = []
  for (const id of [101, 102, 103]) {
    statuses.push((await request.get(`/api/tables/${board}/records/${id}`)).status())
  }
  return statuses
}

/** The tables a search palette answer found a record in. */
async function searchedTables(response: APIResponse): Promise<readonly string[]> {
  expect(response.status()).toBe(200)
  const results = (await response.json()) as ReadonlyArray<{ readonly tableName?: string }>
  return results.map((result) => result.tableName ?? '')
}

/** The warning lines a validation or a boot printed about a table's row rule value. */
const warningsAbout = (output: string, table: string): string[] =>
  output.split('\n').filter((line) => /warning/i.test(line) && line.includes(table))

/** A list of the tickets whose opener is `value`, drawn on a help-desk page. */
const ticketList = (id: string, value: string | readonly string[], operator = 'eq') => ({
  type: 'list' as const,
  props: { id },
  dataSource: {
    table: 'tickets',
    filter: [{ field: 'opened_by', operator, value }],
  },
  children: [{ type: 'text' as const, props: { className: 'ticket' }, content: '$record.title' }],
})

/**
 * The IT help desk: each person reads the tickets she opened, through a view,
 * a page and the escalation form's choice of ticket. With `misspelled`, each
 * of those three filters names `$currentUser` in a spelling the engine does not
 * resolve; without it, each is spelled right.
 */
const helpDeskApp = (misspelled: boolean): AppEncoded => {
  const view = misspelled ? '$currentUser.mail' : '$currentUser.email'
  const page = misspelled ? '$CurrentUser.email' : '$currentUser.email'
  const form = misspelled ? ' $currentUser.id' : '$currentUser.id'
  return {
    name: 'help-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'opened_by', type: 'single-line-text' },
          { id: 3, name: 'assignee', type: 'single-line-text' },
        ],
        permissions: { read: 'authenticated', create: 'authenticated' },
        views: [
          {
            id: 'mine',
            name: 'Opened by me',
            filters: {
              and: [{ field: 'opened_by', operator: 'equals', value: '$currentUser.email' }],
            },
          },
          {
            id: misspelled ? 'mine-typo' : 'mine-too',
            name: 'Opened by me, again',
            filters: { and: [{ field: 'opened_by', operator: 'equals', value: view }] },
          },
          {
            // Everyone's tickets but her own: the shape a misspelling would open
            id: misspelled ? 'others-typo' : 'others',
            name: 'Opened by others',
            filters: { and: [{ field: 'opened_by', operator: 'notEquals', value: view }] },
          },
        ],
      },
      {
        id: 2,
        name: 'escalations',
        fields: [
          { id: 1, name: 'reason', type: 'single-line-text' },
          { id: 2, name: 'ticket', type: 'single-line-text' },
        ],
        permissions: { create: 'authenticated' },
      },
      {
        // The queues a ticket is routed to; some take only the top role's staff
        id: 3,
        name: 'queues',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'admin_only', type: 'checkbox' },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'escalate',
        title: 'Escalate a ticket',
        access: { require: 'authenticated' },
        submitTo: { table: 'escalations' },
        fields: [
          { kind: 'table-field', column: 'reason', label: 'Reason', required: true },
          {
            kind: 'standalone',
            name: 'ticket',
            inputType: 'select',
            label: 'Ticket',
            optionsSource: {
              table: 'tickets',
              displayField: 'title',
              valueField: 'title',
              filter: [{ field: 'assignee', operator: 'eq', value: form }],
            },
          },
        ],
      },
      {
        // The tickets she may hand on: her own and the help desk's
        id: 2,
        name: 'reassign',
        title: 'Hand a ticket on',
        access: { require: 'authenticated' },
        submitTo: { table: 'escalations' },
        fields: [
          { kind: 'table-field', column: 'reason', label: 'Reason', required: true },
          {
            kind: 'standalone',
            name: 'ticket',
            inputType: 'select',
            label: 'Ticket',
            optionsSource: {
              table: 'tickets',
              displayField: 'title',
              valueField: 'title',
              filter: [
                {
                  field: 'opened_by',
                  operator: 'in',
                  value: ['$currentUser.email', 'helpdesk@journal.example'],
                },
              ],
            },
          },
        ],
      },
      {
        // An administrator routes to the queues kept for the top role, anyone
        // else to the open ones: a filter on whether she is unrestricted
        id: 3,
        name: 'route',
        title: 'Route a ticket',
        access: { require: 'authenticated' },
        submitTo: { table: 'escalations' },
        fields: [
          { kind: 'table-field', column: 'reason', label: 'Reason', required: true },
          {
            kind: 'standalone',
            name: 'queue',
            inputType: 'select',
            label: 'Queue',
            optionsSource: {
              table: 'queues',
              displayField: 'name',
              valueField: 'name',
              filter: [
                { field: 'admin_only', operator: 'eq', value: '$currentUser.isUnrestricted' },
              ],
            },
          },
        ],
      },
    ],
    pages: [
      {
        name: misspelled ? 'others-typo' : 'others',
        path: misspelled ? '/others-typo' : '/others',
        meta: { lang: 'en-US', title: 'Others', description: 'Tickets others opened' },
        components: [ticketList(misspelled ? 'others-typo' : 'others', page, 'neq')],
      },
      {
        name: misspelled ? 'others-list-typo' : 'others-list',
        path: misspelled ? '/others-list-typo' : '/others-list',
        meta: { lang: 'en-US', title: 'Others', description: 'Tickets others opened, by list' },
        components: [
          ticketList(
            misspelled ? 'others-list-typo' : 'others-list',
            [misspelled ? '$currentUser.nme' : '$currentUser.email'],
            'neq'
          ),
        ],
      },
      {
        // Her own tickets and the help desk's: a known reference inside a list
        name: 'shared',
        path: '/shared',
        meta: { lang: 'en-US', title: 'Shared', description: 'Mine and the help desk ones' },
        components: [
          ticketList('shared', ['$currentUser.email', 'helpdesk@journal.example'], 'in'),
        ],
      },
      {
        name: 'my-tickets',
        path: '/my-tickets',
        meta: { lang: 'en-US', title: 'My tickets', description: 'The tickets I opened' },
        components: [ticketList('my-tickets', '$currentUser.email')],
      },
      {
        name: misspelled ? 'my-tickets-typo' : 'my-tickets-again',
        path: misspelled ? '/my-tickets-typo' : '/my-tickets-again',
        meta: { lang: 'en-US', title: 'My tickets', description: 'The tickets I opened, again' },
        components: [ticketList(misspelled ? 'my-tickets-typo' : 'my-tickets-again', page)],
      },
    ],
  } as unknown as AppEncoded
}

/** Two open queues and one kept for the top role. */
const HELP_DESK_QUEUES = `INSERT INTO queues (id, name, admin_only) VALUES
  (201, 'Front line', false),
  (202, 'Security incidents', true),
  (203, 'Billing questions', false)`

/** Ada's ticket and Bruno's. */
const HELP_DESK_TICKETS = `INSERT INTO tickets (id, title, opened_by, assignee) VALUES
  (101, 'Printer jammed again', '${ADA}', 'helpdesk@journal.example'),
  (102, 'VPN drops at noon', 'bruno@journal.example', 'helpdesk@journal.example'),
  (103, 'Monitor flickers', 'helpdesk@journal.example', 'helpdesk@journal.example')`

/**
 * The help desk's team board: each team counts its tickets and lists their
 * titles through a count or a lookup filtered on `value`. A count and a lookup
 * are computed once and read alike by everyone, so no reader exists there to
 * resolve `$currentUser`.
 */
const teamBoardApp = (kind: 'count' | 'lookup', value: string): AppEncoded =>
  ({
    name: 'team-board',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'teams',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'tickets',
            type: 'relationship',
            relatedTable: 'tickets',
            relationType: 'one-to-many',
            foreignKey: 'team',
          },
          kind === 'count'
            ? {
                id: 3,
                name: 'my_ticket_count',
                type: 'count',
                relationshipField: 'tickets',
                filters: { field: 'opened_by', operator: 'equals', value },
              }
            : {
                id: 3,
                name: 'others_ticket_titles',
                type: 'lookup',
                relationshipField: 'tickets',
                relatedField: 'title',
                filters: { field: 'opened_by', operator: 'notEquals', value },
              },
        ],
      },
      {
        id: 2,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'opened_by', type: 'single-line-text' },
          {
            id: 3,
            name: 'team',
            type: 'relationship',
            relatedTable: 'teams',
            relationType: 'many-to-one',
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

/**
 * The help desk's intake form, open to everyone (no `access.require`): a
 * visitor picks the ticket her question is about from tickets filtered on
 * `value`. Nobody signs in to such a form, so no reader exists to resolve
 * `$currentUser`.
 */
const publicIntakeApp = (value: string | readonly string[]): AppEncoded =>
  ({
    name: 'intake',
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'opened_by', type: 'single-line-text' },
        ],
      },
      {
        id: 2,
        name: 'questions',
        fields: [
          { id: 1, name: 'topic', type: 'single-line-text' },
          { id: 2, name: 'ticket', type: 'single-line-text' },
        ],
        permissions: { create: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'intake',
        title: 'Ask the help desk',
        submitTo: { table: 'questions' },
        fields: [
          { kind: 'table-field', column: 'topic', label: 'Topic', required: true },
          {
            kind: 'standalone',
            name: 'ticket',
            inputType: 'select',
            label: 'Related ticket',
            optionsSource: {
              table: 'tickets',
              displayField: 'title',
              valueField: 'title',
              filter: [{ field: 'opened_by', operator: Array.isArray(value) ? 'in' : 'eq', value }],
            },
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

/** The no-reader configurations of APP-TABLES-ROW-REF-009, each with the name its refusal must carry. */
const NO_READER_REFUSALS = [
  {
    app: teamBoardApp('count', '$CurrentUser.email'),
    names: /my_ticket_count[\s\S]*\$currentUser/,
  },
  {
    app: teamBoardApp('lookup', '$currentuser.email'),
    names: /others_ticket_titles[\s\S]*\$currentUser/,
  },
  { app: publicIntakeApp('$CurrentUser.email'), names: /\$currentUser[\s\S]*'intake'/ },
  {
    app: publicIntakeApp(['$currentuser.email', 'helpdesk@journal.example']),
    names: /\$currentUser[\s\S]*'intake'/,
  },
] as const

/** The same positions on a literal value: each validates. */
const NO_READER_LITERALS = [
  teamBoardApp('count', 'helpdesk@journal.example'),
  teamBoardApp('lookup', 'helpdesk@journal.example'),
  publicIntakeApp(['bruno@journal.example', 'helpdesk@journal.example']),
] as const

/**
 * A help desk whose ticket picker and whose per-reader pages filter on the
 * reader, with `value` as the reference: a relationship selection filter and
 * a page collection filter, the two positions APP-TABLES-ROW-REF-012 checks.
 */
const linkedHelpDesk = (value: string): AppEncoded =>
  ({
    name: 'help-desk-links',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'slug', type: 'single-line-text' },
          { id: 3, name: 'opened_by', type: 'single-line-text' },
        ],
        permissions: { read: 'authenticated' },
      },
      {
        id: 2,
        name: 'escalations',
        fields: [
          { id: 1, name: 'note', type: 'single-line-text' },
          {
            id: 2,
            name: 'ticket',
            type: 'relationship',
            relatedTable: 'tickets',
            relationType: 'many-to-one',
            displayField: 'title',
            selection: {
              filter: { field: 'opened_by', operator: 'equals', value },
            },
          },
        ],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    pages: [
      {
        name: 'my-ticket',
        path: '/my-tickets/:slug',
        collection: {
          table: 'tickets',
          slugField: 'slug',
          filter: [{ field: 'opened_by', operator: 'eq', value }],
        },
        components: [{ type: 'text', element: 'h1', content: '$record.title' }],
      },
    ],
  }) as unknown as AppEncoded

/** The spellings of the signed-in person an author might carry over from a template language. */
const LOOKALIKES = [
  '{{currentUser.email}}',
  '${currentUser.email}',
  'currentUser.email',
  '$curentUser.email',
  '$current_user.email',
] as const

/**
 * The journal of APP-TABLES-ROW-REF-011: rules and filters holding each look-alike,
 * and one plain address.
 */
const lookalikeJournal = (lookalikes: readonly string[] = LOOKALIKES): AppEncoded =>
  ({
    name: 'review-journal-lookalikes',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      ...lookalikes.map((value, index) =>
        reviewBoard(index + 1, `board_${index + 1}`, 'neq', value)
      ),
      {
        id: 6,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'opened_by', type: 'single-line-text' },
        ],
        permissions: { read: 'authenticated' },
        views: [
          {
            id: 'mine-mustache',
            name: 'Mine',
            filters: { field: 'opened_by', operator: 'equals', value: '{{currentUser.email}}' },
          },
        ],
      },
      reviewBoard(7, 'board_plain', 'neq', 'editors@journal.example'),
    ],
    pages: [
      {
        name: 'my-tickets-template',
        path: '/my-tickets-template',
        components: [
          {
            type: 'list',
            dataSource: {
              table: 'tickets',
              filter: [{ field: 'opened_by', operator: 'eq', value: '${currentUser.email}' }],
            },
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

/** The exit code and the printed text of `sovrium validate` on one configuration. */
async function validateApp(app: AppEncoded): Promise<{ exitCode: number; output: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const validated = await captureCliCommand('validate', [configPath])
    return {
      exitCode: validated.exitCode ?? -1,
      output: `${validated.stdout}\n${validated.stderr}`,
    }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The choices a form's select offers, read from its list as the visitor opens it. */
async function offeredChoices(page: Page, name = 'ticket'): Promise<readonly string[]> {
  const trigger = page.locator(`[role="combobox"][data-name="${name}"]`)
  await trigger.click()
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const labels = await listbox.getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return labels
    .map((label) => label.trim())
    .filter((label) => label.length > 0)
    .toSorted()
}

test.describe('US-TABLES-PERMISSIONS-ROW-RULE-CURRENT-USER-REFERENCES: a reference the engine cannot resolve admits no row', () => {
  test(
    'APP-TABLES-ROW-REF-001: a read rule comparing a field with a $currentUser property the engine does not know admits no row, to a signed-in reader and a visitor, with and without an auth block, while a known property is resolved',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the journal's review boards, with sign-in, and Ada signed in
      await startServerWithSchema(reviewJournalApp(true))
      await seedBoards(executeQuery)
      await createAuthenticatedMember({ email: ADA })

      // AND (positive control): the board ruled by her email lists her every
      // submission but her own, and her own answers as a missing one
      expect(await listedTitles(request, 'submissions_email')).toEqual([
        'Notes from the editors',
        'Salt marsh carbon budgets',
      ])
      expect(await singleReads(request, 'submissions_email')).toEqual([404, 200, 200])

      // WHEN: she reads the board ruled by `$currentUser.name`, which the engine does not know
      const listed = await listedTitles(request, 'submissions_name')
      const opened = await singleReads(request, 'submissions_name')

      // THEN: it lists her nothing, and each submission answers as a missing one
      expect(listed).toEqual([])
      expect(opened).toEqual([404, 404, 404])

      // WHEN: a visitor who is not signed in reads both boards
      await signOut()

      // THEN: neither lists her anything
      expect(await listedTitles(request, 'submissions_email')).toEqual([])
      expect(await listedTitles(request, 'submissions_name')).toEqual([])
      expect(await singleReads(request, 'submissions_name')).toEqual([404, 404, 404])

      // GIVEN: the same journal with no sign-in at all
      await startServerWithSchema(reviewJournalApp(false), { freshDatabase: true })
      await seedBoards(executeQuery)

      // THEN: the board ruled by `$currentUser.name` lists its visitor nothing either
      expect(await listedTitles(request, 'submissions_name')).toEqual([])
      expect(await singleReads(request, 'submissions_name')).toEqual([404, 404, 404])

      // AND (positive control): the editorials, ruled by no one, list their published ones
      expect(await listedTitles(request, 'editorials')).toEqual([
        'Notes from the editors',
        'Tidal energy in narrow straits',
      ])
    }
  )

  test(
    'APP-TABLES-ROW-REF-002: a read rule whose $currentUser reference is written with a leading or trailing space, in another letter case, or with a misspelled path admits no row, to a signed-in reader and a visitor',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the journal's review boards, with sign-in, and Ada signed in
      await startServerWithSchema(reviewJournalApp(true))
      await seedBoards(executeQuery)
      await createAuthenticatedMember({ email: ADA })

      // AND (positive control): the board whose reference is spelled right lists her two
      expect(await listedTitles(request, 'submissions_email')).toHaveLength(2)

      // WHEN: she reads each board whose reference is misspelled
      const misspelled: MisspelledTable[] = [
        'submissions_leading',
        'submissions_trailing',
        'submissions_case',
        'submissions_lower',
        'submissions_path',
      ]

      // THEN: none lists her anything, and each submission answers as a missing one
      for (const board of misspelled) {
        expect(await listedTitles(request, board), board).toEqual([])
        expect(await singleReads(request, board), board).toEqual([404, 404, 404])
      }

      // WHEN: a visitor who is not signed in reads the same boards
      await signOut()

      // THEN: none lists her anything either
      for (const board of misspelled) {
        expect(await listedTitles(request, board), board).toEqual([])
      }
    }
  )

  test(
    'APP-TABLES-ROW-REF-003: a $currentUser reference inside a list is resolved entry by entry, so a signed-in reader reads her own rows and the listed ones, and a visitor reads none',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the board of her own submissions and the editors', with sign-in, and Ada signed in
      await startServerWithSchema(reviewJournalApp(true))
      await seedBoards(executeQuery)
      await createAuthenticatedMember({ email: ADA })

      // WHEN: she reads it
      const listed = await listedTitles(request, 'submissions_listed')
      const opened = await singleReads(request, 'submissions_listed')

      // THEN: it lists her own submission and the editors' notes, and not Bruno's
      expect(listed).toEqual(['Notes from the editors', 'Tidal energy in narrow straits'])
      expect(opened).toEqual([200, 404, 200])

      // WHEN: a visitor who is not signed in reads it
      await signOut()

      // THEN: the rule names the signed-in person, so it lists her nothing
      expect(await listedTitles(request, 'submissions_listed')).toEqual([])
      expect(await singleReads(request, 'submissions_listed')).toEqual([404, 404, 404])

      // GIVEN: the same journal with no sign-in at all
      await startServerWithSchema(reviewJournalApp(false), { freshDatabase: true })
      await seedBoards(executeQuery)

      // THEN: its visitor reads nothing of it either
      expect(await listedTitles(request, 'submissions_listed')).toEqual([])
    }
  )

  test(
    'APP-TABLES-ROW-REF-004: on an app with no auth block, a table whose read rule names a $currentUser property the engine does not know shows a visitor no row on a page, on a record page, in the search palette or in its figures, while a table ruled by no one is shown',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the journal with no sign-in, whose board page lists the board
      // ruled by `$currentUser.name` and the editorials ruled by no one
      await startServerWithSchema(reviewJournalApp(false))
      await seedBoards(executeQuery)

      // WHEN: a visitor opens the board page
      const response = await page.goto('/board')
      const html = (await response?.text()) ?? ''

      // THEN (positive control): the published editorials are drawn
      await expect(page.locator('#editorial-list .editorial')).toHaveText([
        'Tidal energy in narrow straits',
        'Notes from the editors',
      ])

      // AND: no submission of the board is drawn, nor in the page the server sent
      await expect(page.locator('#board-list .submission')).toHaveCount(0)
      expect(html).not.toContain('Salt marsh carbon budgets')

      // WHEN: she opens a submission's record page
      const record = await page.goto('/board/102')

      // THEN: it answers as a submission that does not exist
      expect(record?.status()).toBe(404)
      expect((await record?.text()) ?? '').not.toContain('Salt marsh carbon budgets')

      // WHEN: she searches for it, and asks the board how many submissions it holds
      const found = await request.get('/api/command-search?q=Salt')
      const counted = await request.get('/api/tables/submissions_name/aggregate?aggregate=id:count')

      // AND (positive control): the search finds the editors' notes among the editorials
      const notes = await request.get('/api/command-search?q=Notes')
      expect(await searchedTables(notes)).toContain('editorials')

      // THEN: the search finds nothing of the board, and the count is nought
      expect(await searchedTables(found)).not.toContain('submissions_name')
      expect(counted.status()).toBe(200)
      const figures = (await counted.json()) as { aggregations: { count: unknown } }
      expect(Number(figures.aggregations.count)).toBe(0)
    }
  )

  test(
    'APP-TABLES-ROW-REF-005: a write rule naming a $currentUser property the engine does not know admits no row to an update or a delete, while a known property lets the reviewer edit the rows it names',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the journal's draft boards, with sign-in, and Ada signed in
      await startServerWithSchema(reviewJournalApp(true))
      await seedBoards(executeQuery)
      await createAuthenticatedMember({ email: ADA })

      // AND (positive control): on the board whose write rule names her email,
      // she retitles Bruno's draft, and her own is refused as a missing one
      const others = await request.patch('/api/tables/drafts_email/records/102', {
        data: { fields: { title: 'Salt marsh carbon budgets, revised' } },
      })
      expect(others.status()).toBe(200)
      const own = await request.patch('/api/tables/drafts_email/records/101', {
        data: { fields: { title: 'Tidal energy, revised by its author' } },
      })
      expect(own.status()).toBe(404)

      // WHEN: on the board whose write rule names `$currentUser.name`, she retitles
      // Bruno's draft and deletes the editors' notes
      const retitled = await request.patch('/api/tables/drafts_name/records/102', {
        data: { fields: { title: 'Salt marsh carbon budgets, rewritten' } },
      })
      const deleted = await request.delete('/api/tables/drafts_name/records/103')

      // THEN: both are refused as a missing record, and nothing changed
      expect(retitled.status()).toBe(404)
      expect(deleted.status()).toBe(404)
      const stored = await executeQuery(
        'SELECT id, title, deleted_at FROM drafts_name WHERE id IN (102, 103) ORDER BY id'
      )
      expect(stored.rows.map((row) => row['title'])).toEqual([
        'Salt marsh carbon budgets',
        'Notes from the editors',
      ])
      expect(stored.rows.every((row) => row['deleted_at'] === null)).toBe(true)
    }
  )

  test(
    'APP-TABLES-ROW-REF-006: sovrium validate refuses a row rule whose $currentUser value is not a known spelling, a list entry included, naming the table, the rule, the field, the value and what to write instead, while the startup still starts the configuration with a warning and the rule admits no row',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, serverOutput }) => {
      // GIVEN: the journal's configuration with one more board, whose list holds
      // a misspelled reference, written to a file
      const journal = reviewJournalApp(true)
      const withListTypo: AppEncoded = {
        ...journal,
        tables: [
          ...(journal.tables ?? []),
          reviewBoard(12, 'submissions_listed_typo', 'in', [
            '$currentUser.mail',
            'editors@journal.example',
          ]),
        ],
      }
      const configPath = await createTempConfigFile(JSON.stringify(withListTypo), 'json')
      try {
        // WHEN: it is validated
        const validated = await captureCliCommand('validate', [configPath])
        const output = `${validated.stdout}\n${validated.stderr}`

        // THEN: it is refused
        expect(validated.exitCode).toBe(1)
        expect(output).not.toContain('Valid configuration')

        // AND: each misspelled read rule is named, with its field, its value and
        // the spelling to write instead: the one it is closest to, or the list
        // of known spellings when none is close
        const nearest: Readonly<Record<string, string>> = {
          submissions_leading: '$currentUser.email',
          submissions_trailing: '$currentUser.email',
          submissions_case: '$currentUser.email',
          submissions_lower: '$currentUser.email',
        }
        for (const [board, value] of Object.entries(MISSPELLED_REFERENCES)) {
          const problem = `table "${board}": the read row rule compares "author" with ${JSON.stringify(value)}`
          expect(output, board).toContain(problem)
          const replacement = nearest[board]
          if (replacement !== undefined) {
            expect(output, board).toContain(
              `${problem}, which names $currentUser but is not a reference the engine resolves. Write \`${replacement}\` instead.`
            )
          }
        }
        expect(output).toContain(
          'Write one of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>` instead.'
        )

        // AND: the misspelled entry of a list is named the same way
        expect(output).toContain(
          'table "submissions_listed_typo": the read row rule compares "author" with "$currentUser.mail"'
        )

        // AND: a write and a delete rule are named by their operation
        expect(output).toContain(
          'table "drafts_name": the write row rule compares "author" with "$currentUser.name"'
        )
        expect(output).toContain(
          'table "drafts_name": the delete row rule compares "author" with "$currentUser.name"'
        )

        // AND: the active scope, refused in a row rule, is never offered as a spelling
        expect(output).not.toContain('activeAssignment')

        // AND (positive control): no rule whose references resolve is named, the list
        // holding a reference included
        for (const board of ['submissions_email', 'submissions_listed', 'drafts_email']) {
          expect(output, board).not.toContain(`table "${board}":`)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // GIVEN (positive control): the boards whose references resolve, alone
      const resolvable: AppEncoded = {
        name: journal.name,
        auth: journal.auth,
        tables: (journal.tables ?? []).filter((table) =>
          ['submissions_email', 'submissions_listed', 'drafts_email', 'editorials'].includes(
            table.name
          )
        ),
      }
      const resolvablePath = await createTempConfigFile(JSON.stringify(resolvable), 'json')
      try {
        // THEN: they validate
        const accepted = await captureCliCommand('validate', [resolvablePath])
        expect(accepted.exitCode).toBe(0)
        expect(`${accepted.stdout}\n${accepted.stderr}`).toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(resolvablePath)
      }

      // WHEN: the refused configuration is started, as an instance upgraded in place would be
      await startServerWithSchema(reviewJournalApp(true), { mode: 'spawn' })

      // THEN: it starts, and prints a warning for the board ruled by `$currentUser.name`
      const boot = warningsAbout(serverOutput(), 'submissions_name')
      expect(boot).toHaveLength(1)
      expect(boot[0]).toContain('$currentUser.name')
    }
  )

  test(
    'APP-TABLES-ROW-REF-007: a $currentUser value that is not a known spelling in a view filter, a page data-source filter or a form choice filter is refused by sovrium validate, naming where it stands, and a page or a view whose filter holds one, alone or in a list and under neq too, draws no row, while the same filters spelled right validate and draw the reader her own rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the help desk, its filters misspelled, written to a file
      const configPath = await createTempConfigFile(JSON.stringify(helpDeskApp(true)), 'json')
      try {
        // WHEN: it is validated
        const validated = await captureCliCommand('validate', [configPath])
        const output = `${validated.stdout}\n${validated.stderr}`

        // THEN: it is refused, naming the view, the page and the form, each with its value
        expect(validated.exitCode).toBe(1)
        expect(output).toMatch(/table "tickets" view "mine-typo"[^\n]*"\$currentUser\.mail"/)
        expect(output).toMatch(/page "my-tickets-typo"[^\n]*"\$CurrentUser\.email"/)
        expect(output).toMatch(/form "escalate"[^\n]*" \$currentUser\.id"/)
        expect(output).toMatch(/instead/)

        // AND: no filter spelled right is named
        expect(output).not.toMatch(/view "mine"[^-]/)
        expect(output).not.toMatch(/page "my-tickets"[^-]/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // AND (positive control): the help desk spelled right validates
      const rightPath = await createTempConfigFile(JSON.stringify(helpDeskApp(false)), 'json')
      try {
        expect((await captureCliCommand('validate', [rightPath])).exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(rightPath)
      }

      // GIVEN: the misspelled help desk started anyway, and Ada signed in
      await startServerWithSchema(helpDeskApp(true))
      await executeQuery(HELP_DESK_TICKETS)
      await createAuthenticatedMember({ email: ADA })

      // WHEN: she opens the page whose filter is spelled right, then the misspelled one
      await page.goto('/my-tickets')
      await expect(page.locator('#my-tickets .ticket')).toHaveText(['Printer jammed again'])
      const typo = await page.goto('/my-tickets-typo')
      const html = (await typo?.text()) ?? ''

      // THEN: the misspelled page draws no ticket at all, hers or anyone's
      await expect(page.locator('#my-tickets-typo .ticket')).toHaveCount(0)
      expect(html).not.toContain('Printer jammed again')
      expect(html).not.toContain('VPN drops at noon')

      // WHEN: she opens the pages listing everyone's tickets but her own, whose
      // filter compares under neq with a misspelled value, alone or in a list
      const others = (await (await page.goto('/others-typo'))?.text()) ?? ''
      await expect(page.locator('#others-typo .ticket')).toHaveCount(0)
      const othersList = (await (await page.goto('/others-list-typo'))?.text()) ?? ''
      await expect(page.locator('#others-list-typo .ticket')).toHaveCount(0)

      // THEN: neither draws a ticket, where a filter compared as text would draw them all
      for (const drawn of [others, othersList]) {
        expect(drawn).not.toContain('VPN drops at noon')
        expect(drawn).not.toContain('Monitor flickers')
      }

      // WHEN: she reads the view of everyone's tickets but her own, misspelled under neq
      const view = await page.request.get('/api/tables/tickets/views/others-typo/records')

      // THEN: it serves her no ticket
      expect(view.status()).toBe(200)
      expect(((await view.json()) as { records: unknown[] }).records).toEqual([])
    }
  )

  test(
    'APP-TABLES-ROW-REF-008: a known $currentUser reference inside a list in a page data-source filter or a form choice filter is resolved entry by entry, as it is in a row rule, so the reader is shown her own rows and the listed ones',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the help desk spelled right, its tickets, and Ada signed in
      await startServerWithSchema(helpDeskApp(false))
      await executeQuery(HELP_DESK_TICKETS)
      await createAuthenticatedMember({ email: ADA })

      // WHEN: she opens the page of her tickets and the help desk's, filtered by a list
      await page.goto('/shared')

      // THEN: it draws her ticket and the help desk's, and not Bruno's
      await expect(page.locator('#shared .ticket')).toHaveText([
        'Printer jammed again',
        'Monitor flickers',
      ])

      // WHEN: she opens the form whose ticket choice is filtered by the same list
      await page.goto('/forms/reassign')

      // THEN: it offers her ticket and the help desk's, and not Bruno's
      expect(await offeredChoices(page)).toEqual(['Monitor flickers', 'Printer jammed again'])
    }
  )

  test(
    'APP-TABLES-ROW-REF-009: a count or lookup filter, or the choice filter of a form open to everyone, naming $currentUser in another letter case or inside a list is refused by sovrium validate and by the startup, naming the field or the form, while the same filters on a literal value validate',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      for (const { app, names } of NO_READER_REFUSALS) {
        // GIVEN: a count, a lookup or a public form whose filter names the
        // reader in a spelling other than `$currentUser`, alone or in a list
        // WHEN: it is validated
        const validated = await validateApp(app)

        // THEN: it is refused, naming the field or the form
        expect(validated.exitCode, app.name).toBe(1)
        expect(validated.output, app.name).toMatch(names)

        // WHEN: it is started
        // THEN: the startup refuses it too, as it refuses the exact spelling there
        await expect(startServerWithSchema(app), app.name).rejects.toThrow(names)
      }

      // AND (positive control): the same positions on a literal value validate
      for (const app of NO_READER_LITERALS) {
        expect((await validateApp(app)).exitCode, app.name).toBe(0)
      }
    }
  )

  test(
    "APP-TABLES-ROW-REF-010: a form choice filter on $currentUser.isUnrestricted is resolved on the form's own page, so an administrator is offered the choices kept for the top role and a member the others",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the help desk's routing form, whose queue choice keeps the
      // security queue to the top role, and its three queues
      await startServerWithSchema(helpDeskApp(false))
      await executeQuery(HELP_DESK_QUEUES)

      // WHEN: Ada, a member, opens the form on its own page
      await createAuthenticatedMember({ email: ADA })
      await page.goto('/forms/route')

      // THEN: she is offered the open queues only
      expect(await offeredChoices(page, 'queue')).toEqual(['Billing questions', 'Front line'])

      // WHEN: an administrator opens the same form
      await createAuthenticatedAdmin({ email: 'lead@journal.example' })
      await page.goto('/forms/route')

      // THEN: she is offered the queue kept for the top role
      expect(await offeredChoices(page, 'queue')).toEqual(['Security incidents'])
    }
  )

  // The other ways of writing "the signed-in person" an author reaches for,
  // from templates or other tools, are compared as plain text by design. An
  // authoring aid: validate still accepts them, but says what they mean.
  test(
    'APP-TABLES-ROW-REF-011: sovrium validate accepts a row rule, view filter or page filter whose value reads like the signed-in person but is not a $currentUser reference ({{currentUser.email}}, ${currentUser.email}, currentUser.email, $curentUser.email, $current_user.email), and warns for each, naming where it stands, the field and the value, that it is compared as text, and the $currentUser spelling to write instead',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the journal, whose rules and filters hold the spellings an
      // author might carry over from a template language, and one plain address
      const lookalikes = LOOKALIKES
      const app = lookalikeJournal()

      // WHEN: it is validated
      const validated = await validateApp(app)

      // THEN: it validates — these are literals, not errors
      expect(validated.exitCode).toBe(0)

      // AND: each look-alike is warned about where it stands, with its field,
      // its value and the spelling to write instead
      for (const [index, value] of lookalikes.entries()) {
        expect(validated.output).toContain(`board_${index + 1}`)
        expect(validated.output).toContain(value)
      }
      expect(validated.output).toMatch(/view "mine-mustache"[\s\S]*opened_by/)
      expect(validated.output).toMatch(/page "my-tickets-template"[\s\S]*opened_by/)
      expect(validated.output).toMatch(/\$currentUser\.email/)
      expect(validated.output).toMatch(/as text|literal/i)

      // AND: the plain address is not warned about
      expect(validated.output).not.toContain('board_plain')
    }
  )

  // A misspelled reference at these two positions admits no row at runtime. It is warned about for
  // one release and refused from the next (deprecation policy).
  test(
    'APP-TABLES-ROW-REF-012: sovrium validate accepts a $currentUser value that is not a known spelling in a relationship field selection filter or a page collection filter, and warns, naming the field or the page and the value and saying it will be refused in a later release, while the same filters spelled right validate without that warning',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a help desk whose ticket picker and whose per-reader pages are
      // filtered on the reader, misspelled (`linkedHelpDesk`)

      // WHEN: the help desk with a misspelled reference is validated
      const warned = await validateApp(linkedHelpDesk('$currentUser.mail'))

      // THEN: it still validates
      expect(warned.exitCode).toBe(0)

      // AND: each position is warned about, with its value, and the warning says
      // the value will be refused later
      expect(warned.output).toMatch(/escalations[\s\S]*ticket[\s\S]*\$currentUser\.mail/)
      expect(warned.output).toMatch(/page "my-ticket"[\s\S]*\$currentUser\.mail/)
      expect(warned.output).toMatch(/refused (from|in) (a later|the next) release|will be refused/i)

      // AND (control): spelled right, it validates with no such warning
      const right = await validateApp(linkedHelpDesk('$currentUser.email'))
      expect(right.exitCode).toBe(0)
      expect(right.output).not.toContain('$currentUser.mail')
      expect(right.output).not.toMatch(
        /will be refused|refused (from|in) (a later|the next) release/i
      )
    }
  )

  test(
    'APP-TABLES-ROW-REF-REGRESSION: a row rule naming the signed-in person admits only what its references resolve to, and is reported when they cannot',
    { tag: '@regression' },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      serverOutput,
    }) => {
      // GIVEN: the journal with sign-in, Ada signed in (one boot for 001, 002, 003 and 005)
      await test.step('Setup: the journal with sign-in, Ada signed in', async () => {
        await startServerWithSchema(reviewJournalApp(true))
        await seedBoards(executeQuery)
        await createAuthenticatedMember({ email: ADA })
      })

      await test.step('APP-TABLES-ROW-REF-001: an unknown property admits no row to a signed-in reader', async () => {
        expect(await listedTitles(request, 'submissions_email')).toHaveLength(2)
        expect(await listedTitles(request, 'submissions_name')).toEqual([])
        expect(await singleReads(request, 'submissions_name')).toEqual([404, 404, 404])
      })

      await test.step('APP-TABLES-ROW-REF-002: a misspelled reference admits no row', async () => {
        for (const board of [
          'submissions_leading',
          'submissions_trailing',
          'submissions_case',
          'submissions_lower',
          'submissions_path',
        ]) {
          expect(await listedTitles(request, board), board).toEqual([])
        }
      })

      await test.step('APP-TABLES-ROW-REF-003: a reference inside a list is resolved entry by entry', async () => {
        expect(await listedTitles(request, 'submissions_listed')).toEqual([
          'Notes from the editors',
          'Tidal energy in narrow straits',
        ])
      })

      await test.step('APP-TABLES-ROW-REF-005: an unknown property in a write rule admits no update or delete', async () => {
        const retitled = await request.patch('/api/tables/drafts_name/records/102', {
          data: { fields: { title: 'Salt marsh carbon budgets, rewritten' } },
        })
        expect(retitled.status()).toBe(404)
        expect((await request.delete('/api/tables/drafts_name/records/103')).status()).toBe(404)
        await signOut()
        expect(await listedTitles(request, 'submissions_name')).toEqual([])
        expect(await listedTitles(request, 'submissions_listed')).toEqual([])
      })

      await test.step('APP-TABLES-ROW-REF-004: on an app with no auth block, no read path shows the rows', async () => {
        await startServerWithSchema(reviewJournalApp(false), { freshDatabase: true })
        await seedBoards(executeQuery)
        await page.goto('/board')
        await expect(page.locator('#editorial-list .editorial')).toHaveCount(2)
        await expect(page.locator('#board-list .submission')).toHaveCount(0)
        expect((await page.goto('/board/102'))?.status()).toBe(404)
        const found = await request.get('/api/command-search?q=Salt')
        expect(await searchedTables(found)).not.toContain('submissions_name')
      })

      await test.step('APP-TABLES-ROW-REF-006: sovrium validate refuses each unresolvable row rule value, naming what to write instead', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify(reviewJournalApp(true)),
          'json'
        )
        try {
          const validated = await captureCliCommand('validate', [configPath])
          const output = `${validated.stdout}\n${validated.stderr}`
          expect(validated.exitCode).toBe(1)
          expect(output).not.toContain('Valid configuration')
          expect(output).toContain(
            'table "submissions_case": the read row rule compares "author" with "$CurrentUser.email", which names $currentUser but is not a reference the engine resolves. Write `$currentUser.email` instead.'
          )
          expect(output).toContain(
            'table "drafts_name": the delete row rule compares "author" with "$currentUser.name"'
          )
          expect(output).not.toContain('activeAssignment')
          expect(output).not.toContain('table "submissions_email":')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-TABLES-ROW-REF-007: a misspelled view, page or form filter is refused by validate, and its page draws no row', async () => {
        const configPath = await createTempConfigFile(JSON.stringify(helpDeskApp(true)), 'json')
        try {
          const validated = await captureCliCommand('validate', [configPath])
          const output = `${validated.stdout}\n${validated.stderr}`
          expect(validated.exitCode).toBe(1)
          expect(output).toMatch(/table "tickets" view "mine-typo"[^\n]*"\$currentUser\.mail"/)
          expect(output).toMatch(/page "my-tickets-typo"[^\n]*"\$CurrentUser\.email"/)
          expect(output).toMatch(/form "escalate"[^\n]*" \$currentUser\.id"/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
        await startServerWithSchema(helpDeskApp(true), { freshDatabase: true })
        await executeQuery(HELP_DESK_TICKETS)
        await createAuthenticatedMember({ email: ADA })
        await page.goto('/my-tickets')
        await expect(page.locator('#my-tickets .ticket')).toHaveText(['Printer jammed again'])
        await page.goto('/my-tickets-typo')
        await expect(page.locator('#my-tickets-typo .ticket')).toHaveCount(0)
      })

      await test.step('APP-TABLES-ROW-REF-008: a known reference inside a list in a page or form filter is resolved entry by entry', async () => {
        await page.goto('/shared')
        await expect(page.locator('#shared .ticket')).toHaveText([
          'Printer jammed again',
          'Monitor flickers',
        ])
        await page.goto('/forms/reassign')
        expect(await offeredChoices(page)).toEqual(['Monitor flickers', 'Printer jammed again'])
      })

      await test.step('APP-TABLES-ROW-REF-010: a form choice filter on isUnrestricted resolves on the form page for a member and an administrator', async () => {
        await executeQuery(HELP_DESK_QUEUES)
        await page.goto('/forms/route')
        expect(await offeredChoices(page, 'queue')).toEqual(['Billing questions', 'Front line'])
        await createAuthenticatedAdmin({ email: 'lead@journal.example' })
        await page.goto('/forms/route')
        expect(await offeredChoices(page, 'queue')).toEqual(['Security incidents'])
      })

      await test.step('APP-TABLES-ROW-REF-009: a misspelled reference in a count, a lookup or a public form filter is refused by validate and at startup', async () => {
        for (const { app, names } of NO_READER_REFUSALS) {
          const validated = await validateApp(app)
          expect(validated.exitCode, app.name).toBe(1)
          expect(validated.output, app.name).toMatch(names)
          await expect(startServerWithSchema(app), app.name).rejects.toThrow(names)
        }
        for (const app of NO_READER_LITERALS) {
          expect((await validateApp(app)).exitCode, app.name).toBe(0)
        }
      })

      await test.step('APP-TABLES-ROW-REF-011: validate accepts values that only read like the signed-in person, and warns for each', async () => {
        const validated = await validateApp(lookalikeJournal())
        expect(validated.exitCode).toBe(0)
        for (const [index, value] of LOOKALIKES.entries()) {
          expect(validated.output).toContain(`board_${index + 1}`)
          expect(validated.output).toContain(value)
        }
        expect(validated.output).toMatch(/view "mine-mustache"[\s\S]*opened_by/)
        expect(validated.output).toMatch(/page "my-tickets-template"[\s\S]*opened_by/)
        expect(validated.output).toMatch(/as text|literal/i)
        expect(validated.output).not.toContain('board_plain')
      })

      await test.step('APP-TABLES-ROW-REF-012: validate accepts a misspelled reference in a selection or collection filter, and warns that it will be refused later', async () => {
        const warned = await validateApp(linkedHelpDesk('$currentUser.mail'))
        expect(warned.exitCode).toBe(0)
        expect(warned.output).toMatch(/escalations[\s\S]*ticket[\s\S]*\$currentUser\.mail/)
        expect(warned.output).toMatch(/page "my-ticket"[\s\S]*\$currentUser\.mail/)
        expect(warned.output).toMatch(
          /refused (from|in) (a later|the next) release|will be refused/i
        )
        const right = await validateApp(linkedHelpDesk('$currentUser.email'))
        expect(right.exitCode).toBe(0)
        expect(right.output).not.toContain('$currentUser.mail')
        expect(right.output).not.toMatch(
          /will be refused|refused (from|in) (a later|the next) release/i
        )
      })

      await test.step('APP-TABLES-ROW-REF-006: the startup starts a config whose rule cannot be resolved, with a warning', async () => {
        await startServerWithSchema(reviewJournalApp(true), { mode: 'spawn', freshDatabase: true })
        expect(warningsAbout(serverOutput(), 'submissions_name')).toHaveLength(1)
      })
    }
  )
})
