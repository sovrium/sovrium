/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `visibility.record` — the per-row visibility gate
 *
 * Source: src/domain/models/app/pages/components/visibility.ts
 * User Story: US-PAGES-DATA-COMPONENTS-ROW-VISIBILITY
 *
 * The fixture is three rows in one list, TWO of which must show the gated link
 * and one of which must not. Two-of-three rather than one-of-two on purpose: a
 * gate that renders nothing at all, and a gate that renders everywhere, are both
 * caught by the same count.
 *
 * ─── `-001` TO `-004` ARE ABOUT THE CHILD; `-005` IS ABOUT THE ROW ─────────
 *
 * The first four criteria all keep an UNGATED sibling in the template, which is what separates "the
 * gate fired" from "children stopped rendering" — and it also means no row in them is ever fully
 * gated. `-005` is the case that leaves the template with nothing: the gate reaches every child,
 * and the row itself must go with them.
 *
 * ─── THE `div` WRAPPER IS OUT OF SCOPE HERE, DELIBERATELY ──────────────────
 *
 * `expandDataSourceChildren` takes the wrapper element as an OPTION — `rowWrapper` is `'li'` at the
 * top level and `'div'` one template down (`system-rows-template-resolver.ts`) — and both come out
 * of the same `records.map`. The nested case is not reachable from this file at all: every fixture
 * here binds a DB table, and the `div` wrapper exists only on the system-rows path, whose nesting
 * is `APP-PAGES-SYSTEM-ROWS-TEMPLATE-007`'s subject. A criterion for the nested wrapper belongs
 * beside that one, in `system-rows-template.spec.ts`; this file covers the `<li>` path.
 */

/**
 * The components list stays `unknown[]` here, deliberately: these
 * configurations are the thing under test and must reach the DECODER, so
 * they cannot be typed against the schema that is about to reject them.
 * Every other test in this file is fully typed.
 */
const buildRefusedApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  tables: [
    {
      name: 'exports',
      fields: [{ name: 'declared', type: 'single-line-text' as const }],
      permissions: { read: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'exports',
      path: '/exports',
      meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
      components,
    },
  ],
})

/**
 * A contact list whose rows offer "Call" only where a phone number exists, and
 * "Add a phone" everywhere else (`-006`). The phone column is text, so an empty
 * value reaches the gate in two spellings — NULL for a phone never set, `''` for
 * one cleared — and the presence flags must treat both as empty.
 */
const contactsApp = {
  name: 'test-app',
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'full_name', type: 'single-line-text' as const },
        { name: 'phone', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-US', title: 'Contacts', description: 'People to call back' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'contacts-list' },
          dataSource: { table: 'contacts' },
          children: [
            { type: 'text' as const, content: '$record.full_name' },
            {
              type: 'link' as const,
              content: 'Call',
              visibility: { record: { field: 'phone', isNotEmpty: true as const } },
              props: { href: 'tel:$record.phone', className: 'call-link' },
            },
            {
              type: 'link' as const,
              content: 'Add a phone',
              visibility: { record: { field: 'phone', isEmpty: true as const } },
              props: { href: '/contacts/edit', className: 'add-phone-link' },
            },
          ],
        },
      ],
    },
  ],
}

/** One number, one NULL, one empty text — inserted raw so each spelling is exact. */
const CONTACT_ROWS = [
  "INSERT INTO contacts (full_name, phone) VALUES ('Ada Lovelace', '+33639985678')",
  "INSERT INTO contacts (full_name, phone) VALUES ('Grace Hopper', NULL)",
  "INSERT INTO contacts (full_name, phone) VALUES ('Alan Turing', '')",
]

const contactRow = (page: Page, name: string) =>
  page.locator('#contacts-list li', { hasText: name })

/**
 * A checklist whose rows carry a gate on a `checkbox` (`-007`, `-008`).
 *
 * The two engines store a ticked box differently — SQLite keeps `1` / `0`,
 * PostgreSQL a real boolean — and the records API answers `true` / `false` on
 * both. The gate is written the way the manual documents it, with booleans, so
 * it must read the stored value as the field's type before comparing; the
 * `/checklist-integer` page holds the undocumented integer form beside the
 * `dataSource.filter` the gate is held to.
 *
 * Three rows, two of them ticked: a gate that matches nothing and a gate that
 * matches everything are both caught by the same count.
 */
const checklistApp = {
  name: 'test-app',
  tables: [
    {
      name: 'items',
      fields: [
        { name: 'title', type: 'single-line-text' as const, required: true },
        { name: 'done', type: 'checkbox' as const, default: false },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'checklist',
      path: '/checklist',
      meta: { lang: 'en-US', title: 'Checklist', description: 'Print run checklist' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'checklist' },
          dataSource: { table: 'items', sort: [{ field: 'title', direction: 'asc' as const }] },
          children: [
            { type: 'text' as const, element: 'p' as const, content: '$record.title' },
            {
              type: 'text' as const,
              element: 'span' as const,
              visibility: { record: { field: 'done', eq: true } },
              props: { className: 'done-badge' },
              content: 'Done',
            },
            {
              type: 'text' as const,
              element: 'span' as const,
              visibility: { record: { field: 'done', eq: false } },
              props: { className: 'todo-badge' },
              content: 'To do',
            },
            {
              type: 'link' as const,
              visibility: { record: { field: 'done', neq: true } },
              props: { href: '/checklist', className: 'finish-link' },
              content: 'Mark as done',
            },
          ],
        },
      ],
    },
    {
      name: 'checklist-integer',
      path: '/checklist-integer',
      meta: { lang: 'en-US', title: 'Checklist', description: 'Print run checklist' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'integer-gated' },
          dataSource: { table: 'items', sort: [{ field: 'title', direction: 'asc' as const }] },
          children: [
            { type: 'text' as const, element: 'p' as const, content: '$record.title' },
            {
              type: 'text' as const,
              element: 'span' as const,
              visibility: { record: { field: 'done', eq: 1 } },
              props: { className: 'one-badge' },
              content: 'Ticked',
            },
            {
              type: 'text' as const,
              element: 'span' as const,
              visibility: { record: { field: 'done', neq: 1 } },
              props: { className: 'not-one-badge' },
              content: 'Not ticked',
            },
          ],
        },
        {
          type: 'list' as const,
          props: { id: 'filtered-one' },
          dataSource: {
            table: 'items',
            filter: [{ field: 'done', operator: 'eq', value: 1 }],
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.title' }],
        },
      ],
    },
  ],
}

/** Two ticked rows and one open, each in the spelling its engine stores. */
const checklistRows = (dialect: 'sqlite' | 'postgres'): string[] => {
  const [ticked, open] = dialect === 'sqlite' ? ['1', '0'] : ['true', 'false']
  return [
    `INSERT INTO items (title, done) VALUES ('Approve the cover proof', ${ticked})`,
    `INSERT INTO items (title, done) VALUES ('Book the press slot', ${ticked})`,
    `INSERT INTO items (title, done) VALUES ('Order the paper stock', ${open})`,
  ]
}

const checklistRow = (page: Page, title: string) =>
  page.locator('#checklist li', { hasText: title })

/**
 * A shared task list whose rows offer "Edit" only to the task's owner (`-009`):
 * the gate's operand is the READER, `$currentUser.id`, matched per row. Two
 * tasks belong to Camille and one to Jonas, so a gate that resolved to nobody,
 * or to everybody, is caught by the same count.
 */
const sharedTasksApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'tasks',
      permissions: { read: 'authenticated' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'owner', type: 'user' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'team-tasks',
      path: '/team-tasks',
      meta: { lang: 'en-US', title: 'Team tasks', description: 'Everyone’s tasks' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'team-tasks' },
          dataSource: { table: 'tasks' },
          children: [
            { type: 'text' as const, content: '$record.title' },
            {
              type: 'link' as const,
              content: 'Edit',
              visibility: { record: { field: 'owner', eq: '$currentUser.id' } },
              props: { href: '/tasks/$record.id/edit', className: 'edit-link' },
            },
          ],
        },
      ],
    },
  ],
}

const TEAM_PASSWORD = 'Fernhill-Demo-Password-2026'

const teamTaskRow = (page: Page, title: string) =>
  page.locator('#team-tasks li', { hasText: title })

test.describe('US-PAGES-DATA-COMPONENTS-ROW-VISIBILITY: Per-row component visibility', () => {
  test(
    'APP-PAGES-ROW-VISIBILITY-001: a link inside a list row renders only on the rows whose record satisfies the predicate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a list of exports, each row carrying a "Declare" link gated on
      // that row's own `declared` value — and, beside it, an UNGATED link the
      // gate must leave alone.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'exports',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'declared', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'exports',
            path: '/exports',
            meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
            components: [
              {
                type: 'list',
                props: { id: 'exports-list' },
                dataSource: { table: 'exports' },
                children: [
                  { type: 'text', content: '$record.title' },
                  {
                    type: 'link',
                    content: 'Open',
                    props: { href: '/exports', className: 'open-link' },
                  },
                  {
                    type: 'link',
                    content: 'Declare',
                    visibility: { record: { field: 'declared', eq: 'no' } },
                    props: { href: '/declare', className: 'declare-link' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO exports (title, declared) VALUES ('JSON export', 'no')",
        "INSERT INTO exports (title, declared) VALUES ('Markdown export', 'yes')",
        "INSERT INTO exports (title, declared) VALUES ('Agents export', 'no')",
      ])

      // WHEN: the page renders all three rows
      await page.goto('/exports')
      await expect(page.locator('#exports-list li')).toHaveCount(3)

      // THEN: the gated link appears on the two undeclared rows and nowhere
      // else. The count is what makes this discriminating: a gate that never
      // fires gives 3, one that always fires also gives 3, one that is inverted
      // gives 1.
      await expect(page.locator('#exports-list .declare-link')).toHaveCount(2)

      // AND: it is on the rows that asked for it, identified by their own text
      // rather than by position.
      const declaredRow = page.locator('#exports-list li', { hasText: 'Markdown export' })
      const undeclaredRow = page.locator('#exports-list li', { hasText: 'JSON export' })
      await expect(undeclaredRow.locator('.declare-link')).toHaveCount(1)
      await expect(declaredRow.locator('.declare-link')).toHaveCount(0)

      // AND: the ungated sibling is untouched on every row — the control that
      // separates "the gate works" from "children stopped rendering".
      await expect(page.locator('#exports-list .open-link')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-002: a hidden element is OMITTED from the row, not hidden with CSS',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same gate over one declared row and one undeclared row
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'exports',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'declared', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'exports',
            path: '/exports',
            meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
            components: [
              {
                type: 'list',
                props: { id: 'exports-list' },
                dataSource: { table: 'exports' },
                children: [
                  { type: 'text', content: '$record.title' },
                  {
                    type: 'link',
                    content: 'Declare this export',
                    visibility: { record: { field: 'declared', eq: 'no' } },
                    props: { href: '/declare' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO exports (title, declared) VALUES ('JSON export', 'no')",
        "INSERT INTO exports (title, declared) VALUES ('Markdown export', 'yes')",
      ])

      // WHEN: the served HTML is read directly, before any client script runs
      const response = await page.request.get('/exports')
      const html = await response.text()

      // THEN: the label appears exactly ONCE in the source. The session gates
      // (`when` / `roles`) inject `display: none` so the DOM survives for
      // rehydration; there is nothing to rehydrate here, and a link that must
      // not exist for this record must not be findable in the page source
      // either.
      expect(html.split('Declare this export').length - 1).toBe(1)

      // AND: the assertion above is not vacuous — the page it was read from is
      // the right one, and the row that must NOT carry the link is present.
      expect(html).toContain('JSON export')
      expect(html).toContain('Markdown export')
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-003: the gate reaches any depth of a row template, and spends the shared operator vocabulary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the gate nested two containers deep, expressed with a set
      // membership rather than an equality — the same `FieldConditionSchema`
      // vocabulary a table action's `visibleWhen` spends.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'exports',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'exports',
            path: '/exports',
            meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
            components: [
              {
                type: 'list',
                props: { id: 'exports-list' },
                dataSource: { table: 'exports' },
                children: [
                  { type: 'text', content: '$record.title' },
                  {
                    type: 'container',
                    children: [
                      {
                        type: 'container',
                        children: [
                          {
                            type: 'link',
                            content: 'Renew',
                            visibility: {
                              record: { field: 'status', in: ['expiring', 'expired'] },
                            },
                            props: { href: '/renew', className: 'renew-link' },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO exports (title, status) VALUES ('JSON export', 'expiring')",
        "INSERT INTO exports (title, status) VALUES ('Markdown export', 'active')",
        "INSERT INTO exports (title, status) VALUES ('Agents export', 'expired')",
      ])

      // WHEN: the page renders
      await page.goto('/exports')
      await expect(page.locator('#exports-list li')).toHaveCount(3)

      // THEN: the two matching rows carry the link, from two containers down —
      // the gate is applied at every substitution level, not only to a row
      // template's outermost children.
      await expect(page.locator('#exports-list .renew-link')).toHaveCount(2)
      await expect(
        page.locator('#exports-list li', { hasText: 'Markdown export' }).locator('.renew-link')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-004: the gate is refused at boot outside a row context, and when it names no operator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const gate = { record: { field: 'declared', eq: 'no' } }

      // GIVEN: the per-row gate on a TOP-LEVEL component, which no data source
      // ever expands against a record
      // WHEN: the server is asked to start on it
      // THEN: it refuses, naming the component. The predicate could never fire
      // there, so the component would render unconditionally — the OPPOSITE of
      // what its author wrote, and silent.
      await expect(
        startServerWithSchema(
          buildRefusedApp([
            { type: 'link', content: 'Declare', visibility: gate, props: { href: '/d' } },
          ])
        )
      ).rejects.toThrow(/visibility\.record.*no record-binding ancestor/s)

      // AND: a predicate naming a field but NO operator is refused too. The
      // matcher ANDs the operators it is given, so an empty predicate matches
      // every record — a gate that renders everywhere, which is what its author
      // wrote it to stop.
      await expect(
        startServerWithSchema(
          buildRefusedApp([
            {
              type: 'list',
              dataSource: { table: 'exports' },
              children: [
                {
                  type: 'link',
                  content: 'Declare',
                  visibility: { record: { field: 'declared' } },
                  props: { href: '/d' },
                },
              ],
            },
          ])
        )
      ).rejects.toThrow(/visibility\.record.*no operator/s)

      // AND: a MISSPELLED operator is refused as well — by the excess-property
      // reporter rather than by this rule, and only on the BOOT path: a bare
      // `Schema.decodeUnknownSync` over `VisibilitySchema` would DROP the
      // unknown key and leave exactly the operator-less predicate refused
      // above. Asserted here so the two halves of that coverage stay visible
      // together.
      await expect(
        startServerWithSchema(
          buildRefusedApp([
            {
              type: 'list',
              dataSource: { table: 'exports' },
              children: [
                {
                  type: 'link',
                  content: 'Declare',
                  visibility: { record: { field: 'declared', equals: 'no' } },
                  props: { href: '/d' },
                },
              ],
            },
          ])
        )
      ).rejects.toThrow(/Unknown property 'equals'/)

      // AND: the control — the SAME nesting with a real operator boots. Without
      // it, both refusals above would also pass on a config rejected for some
      // unrelated reason.
      await startServerWithSchema(
        buildRefusedApp([
          {
            type: 'list',
            dataSource: { table: 'exports' },
            children: [
              { type: 'link', content: 'Declare', visibility: gate, props: { href: '/d' } },
            ],
          },
        ])
      )
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-005: a row whose every child is gated away renders no row wrapper, while a row with a survivor still renders exactly one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // ─── THE GATE REACHES THE CHILDREN AND THE ROW AROUND THEM ─────────
      //
      // `expandDataSourceChildren` (`data-source-rows.ts`) maps every record to `{ type:
      // rowWrapper, children: filterChildrenForRecord(...) }`. The WRAPPER is synthesized by the
      // resolver, so a record that gates away every child of its template must not leave one behind
      // — an `<li>` with nothing in it.
      //
      // A config author cannot reach that wrapper. It has no node in the
      // config: `rowWrapper` is `'li'` at the top level and `'div'` one
      // template down (`system-rows-template-resolver.ts`), both chosen by the
      // resolver, so there is nowhere to hang a predicate. `visibility.record`
      // on the template's children is the whole vocabulary an author has, and
      // it is one level too deep to answer the question.
      //
      // It matters on a page that binds one long list several times and gates its cards by
      // category: a wrapper kept for every record it does not draw would be page weight, and an
      // accessibility defect — a screen reader announces every empty item of the list.
      //
      // ─── WHAT THIS DOES NOT TOUCH ────────────────────────────────────────
      //
      // A template with NO children at all is a different case: `expandDataSourceChildren`
      // short-circuits on `component.children.length === 0` before the map, so an author who wrote
      // an empty template still gets the bound-but-empty component it describes. The claim here is
      // only about children that EXISTED and were gated away.

      // GIVEN: three exports and a row template whose ONLY child is gated, so a
      // non-matching row has nothing left to render.
      //
      // One gated child rather than one gated beside one ungated, deliberately: with an ungated
      // sibling no row is ever fully gated and the wrapper is always legitimate, which is the shape
      // `-001` through `-003` cover.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'exports',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'declared', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'exports',
            path: '/exports',
            meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
            components: [
              {
                type: 'list',
                props: { id: 'exports-list' },
                dataSource: { table: 'exports' },
                children: [
                  {
                    type: 'link',
                    content: 'Declare $record.title',
                    visibility: { record: { field: 'declared', eq: 'no' } },
                    props: { href: '/declare', className: 'declare-link' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // TWO matching rows and one gated, not one and one. A single survivor
      // cannot tell "the gated row was dropped" from "the list rendered one row
      // for some other reason", and it is the same two-of-three reasoning this
      // file's fixture note already gives.
      await executeQuery([
        "INSERT INTO exports (title, declared) VALUES ('JSON export', 'no')",
        "INSERT INTO exports (title, declared) VALUES ('Markdown export', 'yes')",
        "INSERT INTO exports (title, declared) VALUES ('Agents export', 'no')",
      ])

      // WHEN: the page renders
      await page.goto('/exports')

      // THEN — POSITIVE CONTROL FIRST. The two matching rows drew their link,
      // so every count and absence below is about a gate that fired rather than
      // about a page that rendered nothing.
      await expect(page.locator('#exports-list .declare-link')).toHaveCount(2)
      await expect(page.getByText('Declare JSON export')).toBeVisible()
      await expect(page.getByText('Declare Agents export')).toBeVisible()

      // AND — THE CLAIM. Three records, two rows. The gated record contributes no wrapper at all,
      // where a resolver that filtered the children alone would emit three, the third holding
      // nothing.
      await expect(
        page.locator('#exports-list li'),
        'a fully-gated record still produced a row wrapper'
      ).toHaveCount(2)

      // AND — THE SAME CLAIM READ OFF THE ELEMENTS RATHER THAN THE COUNT, so a
      // regression that keeps the arithmetic and loses the content is caught
      // too. No surviving row is a shell.
      const shells = await page
        .locator('#exports-list li')
        .evaluateAll((nodes) =>
          nodes.filter((node) => node.children.length === 0 && node.textContent?.trim() === '')
        )
      expect(shells, 'a row wrapper rendered with nothing inside it').toHaveLength(0)

      // AND — THE OTHER HALF, which is a different claim and fails in the other direction. A
      // surviving record renders EXACTLY one row: an over-eager filter that collapsed the two
      // survivors into one, or one that dropped rows by predicate rather than by emptiness, fails
      // here while satisfying a bare "fewer than three".
      await expect(
        page.locator('#exports-list li', { hasText: 'Declare JSON export' })
      ).toHaveCount(1)
      await expect(
        page.locator('#exports-list li', { hasText: 'Declare Agents export' })
      ).toHaveCount(1)

      // AND: the gated record is absent from the served bytes entirely — it had
      // no ungated child, so nothing of it should ship. Read from the response
      // rather than the DOM for the same reason `-002` does: a gate that hid
      // with CSS would satisfy every locator above.
      const html = await (await page.request.get('/exports')).text()
      expect(html).not.toContain('Markdown export')
      expect(html).toContain('Declare JSON export')
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-006: a presence gate treats a missing value and an empty text alike, so a Call link shows only on rows that have a phone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact list whose rows carry a "Call" link gated on
      // `isNotEmpty: true` and an "Add a phone" link gated on `isEmpty: true`.
      // Three contacts: one with a number, one whose phone was never set
      // (NULL), one whose phone was cleared to an empty text ('').
      await startServerWithSchema(contactsApp)
      await executeQuery(CONTACT_ROWS)

      // WHEN: the page renders all three rows
      await page.goto('/contacts')
      await expect(page.locator('#contacts-list li')).toHaveCount(3)

      // THEN: "Call" is drawn on the one contact that has a number, with its
      // number in the link — and on neither empty row, whichever way the
      // emptiness is stored. `neq: ''` cannot say this: it matches NULL.
      await expect(page.locator('#contacts-list .call-link')).toHaveCount(1)
      await expect(contactRow(page, 'Ada Lovelace').locator('.call-link')).toHaveAttribute(
        'href',
        'tel:+33639985678'
      )
      await expect(contactRow(page, 'Grace Hopper').locator('.call-link')).toHaveCount(0)
      await expect(contactRow(page, 'Alan Turing').locator('.call-link')).toHaveCount(0)

      // AND: the complementary gate draws "Add a phone" on BOTH empty rows —
      // NULL and '' — and not on the row that has a number. Two of three is
      // what separates "NULL and '' are both empty" from "only one of them is".
      await expect(page.locator('#contacts-list .add-phone-link')).toHaveCount(2)
      await expect(contactRow(page, 'Grace Hopper').locator('.add-phone-link')).toHaveCount(1)
      await expect(contactRow(page, 'Alan Turing').locator('.add-phone-link')).toHaveCount(1)
      await expect(contactRow(page, 'Ada Lovelace').locator('.add-phone-link')).toHaveCount(0)

      // AND: no row anywhere ships a dialling link with nothing to dial — the
      // symptom a `neq: ''` gate leaves on a NULL row. Read from the bytes, as
      // `-002` does: the gate omits, it never hides.
      const html = await (await page.request.get('/contacts')).text()
      expect(html).not.toContain('href="tel:"')
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-007: a gate on a checkbox compares booleans, so eq true matches the ticked rows and eq false the open one, on SQLite and PostgreSQL alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a print-run checklist on this engine — two tasks ticked, one
        // open — whose rows carry a "Done" badge gated on `eq: true`, a "To do"
        // badge gated on `eq: false` and a "Mark as done" link gated on
        // `neq: true`, written with booleans as the manual documents them
        await startServerWithSchema(checklistApp, { databaseEngine: dialect })
        await executeQuery(checklistRows(dialect))

        // WHEN: the checklist renders its three rows
        await page.goto('/checklist')
        await expect(page.locator('#checklist li'), dialect).toHaveCount(3)

        // THEN: "Done" is drawn on the two ticked tasks and not on the open one
        await expect(page.locator('#checklist .done-badge'), dialect).toHaveCount(2)
        await expect(
          checklistRow(page, 'Approve the cover proof').locator('.done-badge'),
          dialect
        ).toHaveCount(1)
        await expect(
          checklistRow(page, 'Book the press slot').locator('.done-badge'),
          dialect
        ).toHaveCount(1)
        await expect(
          checklistRow(page, 'Order the paper stock').locator('.done-badge'),
          dialect
        ).toHaveCount(0)

        // AND: "To do" is drawn on the open task only
        await expect(page.locator('#checklist .todo-badge'), dialect).toHaveCount(1)
        await expect(
          checklistRow(page, 'Order the paper stock').locator('.todo-badge'),
          dialect
        ).toHaveCount(1)

        // AND: `neq: true` offers "Mark as done" on the open task only, rather
        // than on every row
        await expect(page.locator('#checklist .finish-link'), dialect).toHaveCount(1)
        await expect(
          checklistRow(page, 'Order the paper stock').locator('.finish-link'),
          dialect
        ).toHaveCount(1)
      }
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-008: the integer form eq 1 of a checkbox gate keeps the rows a dataSource filter with value 1 lists, on SQLite and PostgreSQL alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the same checklist on this engine: one list gates a "Ticked"
        // badge on `eq: 1` and a "Not ticked" badge on `neq: 1`; a second list
        // is filtered with `value: 1`. The literal is read through the field's
        // type on both sides, so 1 means ticked on either engine
        await startServerWithSchema(checklistApp, { databaseEngine: dialect })
        await executeQuery(checklistRows(dialect))

        // WHEN: the page renders both lists
        const response = await page.goto('/checklist-integer')
        expect(response?.status(), dialect).toBe(200)
        await expect(page.locator('#integer-gated li'), dialect).toHaveCount(3)

        // THEN: the filter lists the two ticked tasks
        await expect(page.locator('#filtered-one li'), dialect).toHaveText([
          'Approve the cover proof',
          'Book the press slot',
        ])

        // AND: the `eq: 1` gate keeps its badge on exactly those two rows
        const ticked = page.locator('#integer-gated li').filter({ has: page.locator('.one-badge') })
        await expect(ticked, dialect).toHaveCount(2)
        await expect(ticked.locator('p'), dialect).toHaveText([
          'Approve the cover proof',
          'Book the press slot',
        ])

        // AND: the `neq: 1` gate keeps its badge on the open task only
        const open = page
          .locator('#integer-gated li')
          .filter({ has: page.locator('.not-one-badge') })
        await expect(open, dialect).toHaveCount(1)
        await expect(open.locator('p'), dialect).toHaveText('Order the paper stock')
      }
    }
  )

  test(
    'APP-PAGES-ROW-VISIBILITY-009: a gate whose operand is $currentUser.id is matched against the reader on every row, so each member sees Edit on their own rows only',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a shared task list whose "Edit" link is gated
      // `owner eq $currentUser.id`; Camille owns two tasks, Jonas one
      await startServerWithSchema(sharedTasksApp)
      const camille = await signUp({
        email: 'camille.roux@fernhill.example',
        password: TEAM_PASSWORD,
        name: 'Camille Roux',
      })
      const jonas = await signUp({
        email: 'jonas.weber@fernhill.example',
        password: TEAM_PASSWORD,
        name: 'Jonas Weber',
      })
      await executeQuery([
        `INSERT INTO tasks (title, owner) VALUES ('Draft the renewal proposal', '${camille.user.id}')`,
        `INSERT INTO tasks (title, owner) VALUES ('Call Harbor about the SLA', '${camille.user.id}')`,
        `INSERT INTO tasks (title, owner) VALUES ('Hand over the runbook', '${jonas.user.id}')`,
      ])

      // WHEN: Camille opens the list
      await page.context().clearCookies()
      await signIn({ email: 'camille.roux@fernhill.example', password: TEAM_PASSWORD })
      await page.goto('/team-tasks')

      // THEN (control): every row is drawn, whoever owns it
      await expect(page.locator('#team-tasks li')).toHaveCount(3)

      // THEN: Edit is drawn on her two rows and not on Jonas's
      await expect(page.locator('#team-tasks .edit-link')).toHaveCount(2)
      await expect(
        teamTaskRow(page, 'Draft the renewal proposal').locator('.edit-link')
      ).toHaveCount(1)
      await expect(teamTaskRow(page, 'Hand over the runbook').locator('.edit-link')).toHaveCount(0)

      // WHEN: Jonas opens the same list
      await page.context().clearCookies()
      await signIn({ email: 'jonas.weber@fernhill.example', password: TEAM_PASSWORD })
      await page.goto('/team-tasks')

      // THEN: the answer follows the reader — Edit on his one row only
      await expect(page.locator('#team-tasks li')).toHaveCount(3)
      await expect(page.locator('#team-tasks .edit-link')).toHaveCount(1)
      await expect(teamTaskRow(page, 'Hand over the runbook').locator('.edit-link')).toHaveCount(1)

      // AND: the reference never reaches the document
      const html = await (await page.request.get('/team-tasks')).text()
      expect(html).not.toContain('$currentUser')
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying the per-row gate works end to end.
// Generated from 8 @spec tests — covers: selective rendering, omission from the
// served HTML, depth + operator vocabulary, the row wrapper a fully-gated
// record must not leave behind, boot-time refusals, presence gates, and
// checkbox gates compared as yes or no on both engines.
// ============================================================================

test(
  'APP-PAGES-ROW-VISIBILITY-REGRESSION: user can complete full per-row visibility workflow',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
    await test.step('Setup: three rows, an ungated link, a shallow gate and a nested one', async () => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'exports',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'declared', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'exports',
            path: '/exports',
            meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
            components: [
              {
                type: 'list',
                props: { id: 'exports-list' },
                dataSource: { table: 'exports' },
                children: [
                  { type: 'text', content: '$record.title' },
                  {
                    type: 'link',
                    content: 'Open',
                    props: { href: '/exports', className: 'open-link' },
                  },
                  {
                    type: 'link',
                    content: 'Declare this export',
                    visibility: { record: { field: 'declared', eq: 'no' } },
                    props: { href: '/declare', className: 'declare-link' },
                  },
                  {
                    type: 'container',
                    children: [
                      {
                        type: 'container',
                        children: [
                          {
                            type: 'link',
                            content: 'Renew',
                            visibility: {
                              record: { field: 'status', in: ['expiring', 'expired'] },
                            },
                            props: { href: '/renew', className: 'renew-link' },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO exports (title, declared, status) VALUES ('JSON export', 'no', 'expiring')",
        "INSERT INTO exports (title, declared, status) VALUES ('Markdown export', 'yes', 'active')",
        "INSERT INTO exports (title, declared, status) VALUES ('Agents export', 'no', 'expired')",
      ])
      await page.goto('/exports')
      await expect(page.locator('#exports-list li')).toHaveCount(3)
    })

    await test.step('APP-PAGES-ROW-VISIBILITY-001: Gate renders only on the matching rows', async () => {
      await expect(page.locator('#exports-list .declare-link')).toHaveCount(2)
      await expect(
        page.locator('#exports-list li', { hasText: 'Markdown export' }).locator('.declare-link')
      ).toHaveCount(0)
      // The ungated sibling is untouched — separates "the gate works" from
      // "children stopped rendering".
      await expect(page.locator('#exports-list .open-link')).toHaveCount(3)
    })

    await test.step('APP-PAGES-ROW-VISIBILITY-002: Hidden element is omitted from the served HTML', async () => {
      const html = await (await page.request.get('/exports')).text()
      expect(html.split('Declare this export').length - 1).toBe(2)
      expect(html).toContain('Markdown export')
    })

    await test.step('APP-PAGES-ROW-VISIBILITY-003: Gate reaches any depth, with set membership', async () => {
      await expect(page.locator('#exports-list .renew-link')).toHaveCount(2)
      await expect(
        page.locator('#exports-list li', { hasText: 'Markdown export' }).locator('.renew-link')
      ).toHaveCount(0)
    })

    await test.step('APP-PAGES-ROW-VISIBILITY-005: A fully-gated record leaves no row wrapper behind', async () => {
      // Boots its OWN schema, because the shared fixture above carries an
      // ungated `.open-link` in every row — so no row there is ever fully
      // gated, and the claim has no subject on it. A regression step is allowed
      // to boot its own configuration; this is one of the cases that needs it.
      //
      // `status` is redeclared and unused, and it has to be. The steps of a
      // regression share ONE database, so a re-boot that omits a column the
      // setup schema created is a DROP: the migrator refuses it with
      // "Destructive operation detected ... requires confirmation" and the step
      // fails before it renders anything. `-004` gets away with a narrower
      // table only because its config is refused at DECODE, which runs before
      // schema init — a distinction that is invisible until a step boots a
      // VALID config, as this one does.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'exports',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'declared', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'exports',
            path: '/exports',
            meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
            components: [
              {
                type: 'list',
                props: { id: 'exports-list' },
                dataSource: { table: 'exports' },
                children: [
                  {
                    type: 'link',
                    content: 'Declare $record.title',
                    visibility: { record: { field: 'declared', eq: 'no' } },
                    props: { href: '/declare', className: 'declare-link' },
                  },
                ],
              },
            ],
          },
        ],
      })
      // The setup's three rows are still there — one database across every step
      // — and they would make the counts below read six. Cleared rather than
      // worked around, so this step asserts the same three-row fixture its
      // `@spec` sibling does.
      await executeQuery([
        'DELETE FROM exports',
        "INSERT INTO exports (title, declared) VALUES ('JSON export', 'no')",
        "INSERT INTO exports (title, declared) VALUES ('Markdown export', 'yes')",
        "INSERT INTO exports (title, declared) VALUES ('Agents export', 'no')",
      ])
      await page.goto('/exports')
      await expect(page.locator('#exports-list .declare-link')).toHaveCount(2)
      await expect(
        page.locator('#exports-list li'),
        'a fully-gated record still produced a row wrapper'
      ).toHaveCount(2)
      const shells = await page
        .locator('#exports-list li')
        .evaluateAll((nodes) =>
          nodes.filter((node) => node.children.length === 0 && node.textContent?.trim() === '')
        )
      expect(shells, 'a row wrapper rendered with nothing inside it').toHaveLength(0)
      await expect(
        page.locator('#exports-list li', { hasText: 'Declare JSON export' })
      ).toHaveCount(1)
    })

    await test.step('APP-PAGES-ROW-VISIBILITY-004: Refuse the gate outside a row context', async () => {
      // Restarts the server on purpose — a boot refusal cannot be observed on a
      // server that already booted. Runs LAST so the rendering steps above keep
      // the configuration they were asserted against. The components list stays
      // `unknown[]`: this configuration must reach the DECODER.
      const refusedComponents: readonly unknown[] = [
        {
          type: 'link',
          content: 'Declare',
          visibility: { record: { field: 'declared', eq: 'no' } },
          props: { href: '/declare' },
        },
      ]
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            { name: 'exports', fields: [{ name: 'declared', type: 'single-line-text' as const }] },
          ],
          pages: [
            {
              name: 'exports',
              path: '/exports',
              meta: { lang: 'en-US', title: 'Exports', description: 'Design system exports' },
              components: refusedComponents,
            },
          ],
        })
      ).rejects.toThrow(/visibility\.record.*no record-binding ancestor/s)
    })

    {
      await test.step('APP-PAGES-ROW-VISIBILITY-REGRESSION-2: a contact list offers Call only where a number exists, whether the empty phone is missing or blank', async () => {
        await startServerWithSchema(contactsApp, { freshDatabase: true })
        await executeQuery(CONTACT_ROWS)
        await page.goto('/contacts')
        await expect(page.locator('#contacts-list li')).toHaveCount(3)
      })

      await test.step('APP-PAGES-ROW-VISIBILITY-006: NULL and an empty text are both empty', async () => {
        await expect(page.locator('#contacts-list .call-link')).toHaveCount(1)
        await expect(contactRow(page, 'Ada Lovelace').locator('.call-link')).toHaveAttribute(
          'href',
          'tel:+33639985678'
        )
        await expect(page.locator('#contacts-list .add-phone-link')).toHaveCount(2)
        await expect(contactRow(page, 'Ada Lovelace').locator('.add-phone-link')).toHaveCount(0)
        const html = await (await page.request.get('/contacts')).text()
        expect(html).not.toContain('href="tel:"')
      })
    }

    // ── Story: APP-PAGES-ROW-VISIBILITY-REGRESSION-3 ──
    {
      await test.step('APP-PAGES-ROW-VISIBILITY-REGRESSION-3 + APP-PAGES-ROW-VISIBILITY-007: a checklist badges its ticked and open tasks through boolean checkbox gates on SQLite and PostgreSQL', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(checklistApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await executeQuery(checklistRows(dialect))
          await page.goto('/checklist')
          await expect(page.locator('#checklist .done-badge'), dialect).toHaveCount(2)
          await expect(page.locator('#checklist .todo-badge'), dialect).toHaveCount(1)
          await expect(page.locator('#checklist .finish-link'), dialect).toHaveCount(1)
          await expect(
            checklistRow(page, 'Order the paper stock').locator('.finish-link'),
            dialect
          ).toHaveCount(1)
        }
      })

      await test.step('APP-PAGES-ROW-VISIBILITY-008: the integer form follows the filter on both engines', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(checklistApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await executeQuery(checklistRows(dialect))
          expect((await page.goto('/checklist-integer'))?.status(), dialect).toBe(200)
          await expect(page.locator('#filtered-one li'), dialect).toHaveCount(2)
          await expect(
            page.locator('#integer-gated li').filter({ has: page.locator('.one-badge') }),
            dialect
          ).toHaveCount(2)
          await expect(
            page.locator('#integer-gated li').filter({ has: page.locator('.not-one-badge') }),
            dialect
          ).toHaveCount(1)
        }
      })
    }

    await test.step('APP-PAGES-ROW-VISIBILITY-009: a $currentUser.id gate follows the reader on every row', async () => {
      await startServerWithSchema(sharedTasksApp, { freshDatabase: true })
      const camille = await signUp({
        email: 'camille.roux@fernhill.example',
        password: TEAM_PASSWORD,
        name: 'Camille Roux',
      })
      const jonas = await signUp({
        email: 'jonas.weber@fernhill.example',
        password: TEAM_PASSWORD,
        name: 'Jonas Weber',
      })
      await executeQuery([
        `INSERT INTO tasks (title, owner) VALUES ('Draft the renewal proposal', '${camille.user.id}')`,
        `INSERT INTO tasks (title, owner) VALUES ('Call Harbor about the SLA', '${camille.user.id}')`,
        `INSERT INTO tasks (title, owner) VALUES ('Hand over the runbook', '${jonas.user.id}')`,
      ])
      await page.context().clearCookies()
      await signIn({ email: 'camille.roux@fernhill.example', password: TEAM_PASSWORD })
      await page.goto('/team-tasks')
      await expect(page.locator('#team-tasks li')).toHaveCount(3)
      await expect(page.locator('#team-tasks .edit-link')).toHaveCount(2)
      await expect(teamTaskRow(page, 'Hand over the runbook').locator('.edit-link')).toHaveCount(0)
      await page.context().clearCookies()
      await signIn({ email: 'jonas.weber@fernhill.example', password: TEAM_PASSWORD })
      await page.goto('/team-tasks')
      await expect(page.locator('#team-tasks .edit-link')).toHaveCount(1)
      await expect(teamTaskRow(page, 'Hand over the runbook').locator('.edit-link')).toHaveCount(1)
      const html = await (await page.request.get('/team-tasks')).text()
      expect(html).not.toContain('$currentUser')
    })
  }
)
