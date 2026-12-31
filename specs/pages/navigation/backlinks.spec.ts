/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `backlinks` component: a page lists the other pages that
 * link to it, under « Linked from ».
 *
 * Source: src/domain/models/app/pages/components/component-types/navigation/backlinks.ts
 *
 * The list is derived from the config when it loads: a page links to another
 * when a component it draws (its own, or one inside a component template it
 * places) carries an internal `href` that resolves to the other page.
 * Navigation chrome (sidebar entries, menus) is not content and does not
 * count. Each linking page is listed once, in declared order, and only to a
 * reader the linking page's own access rule admits; a page she may not open
 * leaves no trace in what she receives. A page with no inbound link that she
 * may see draws nothing at all.
 */

const auth = { strategies: [{ type: 'emailAndPassword' as const }] }

const heading = (text: string) => ({ type: 'text' as const, element: 'h1' as const, content: text })

const linkTo = (href: string, content: string) => ({
  type: 'link' as const,
  props: { href },
  content,
})

/**
 * A small team wiki. Every page that links to Team rituals does so in a
 * different way: Home from its body (and through its sidebar, which is
 * chrome), Onboarding twice for signed-in readers, Payroll calendar for
 * admins only, Glossary through a shared footer template that places a
 * second template holding the link. Team rituals links to itself and to an
 * outside address; Tools we use is named only by the sidebar; Plain page is
 * linked from Home but places no backlinks list.
 */
const wikiApp = {
  name: 'backlinks-wiki',
  auth,
  components: [
    {
      name: 'wiki-footer',
      type: 'container' as const,
      children: [
        { type: 'text' as const, element: 'p' as const, content: 'See also' },
        { component: 'see-also-rituals' },
      ],
    },
    {
      name: 'see-also-rituals',
      type: 'container' as const,
      children: [linkTo('/wiki/rituals', 'Team rituals')],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Acme Wiki', description: 'The Acme team wiki' },
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'wiki-sidebar' },
          groups: [
            {
              label: 'Wiki',
              items: [
                { label: 'Onboarding', href: '/wiki/onboarding' },
                { label: 'Team rituals', href: '/wiki/rituals' },
                { label: 'Tools we use', href: '/wiki/tools' },
              ],
            },
          ],
        },
        heading('Acme Wiki'),
        linkTo('/wiki/rituals', 'How we meet'),
        linkTo('/wiki/plain', 'Plain page'),
        linkTo('/', 'Back to the wiki home'),
        linkTo('https://example.com/rituals', 'Rituals elsewhere'),
      ],
    },
    {
      name: 'onboarding',
      path: '/wiki/onboarding',
      access: 'authenticated' as const,
      meta: { lang: 'en-US', title: 'Onboarding · Acme Wiki', description: 'Your first weeks' },
      components: [
        heading('Onboarding'),
        linkTo('/wiki/rituals', 'Team rituals'),
        linkTo('/wiki/rituals?from=onboarding#weekly', 'The weekly sync'),
      ],
    },
    {
      name: 'payroll',
      path: '/wiki/payroll',
      access: ['admin'],
      meta: { lang: 'en-US', title: 'Payroll calendar', description: 'When salaries are paid' },
      components: [heading('Payroll calendar'), linkTo('/wiki/rituals', 'The monthly close')],
    },
    {
      name: 'glossary',
      path: '/wiki/glossary',
      meta: { lang: 'en-US', title: 'Glossary', description: 'The words we use' },
      components: [heading('Glossary'), { component: 'wiki-footer' }],
    },
    {
      name: 'rituals',
      path: '/wiki/rituals',
      meta: { lang: 'en-US', title: 'Team rituals', description: 'How the team meets' },
      components: [
        heading('Team rituals'),
        linkTo('/wiki/rituals#weekly', 'The weekly sync'),
        linkTo('https://example.com', 'Our public site'),
        { type: 'backlinks' as const },
      ],
    },
    {
      name: 'tools',
      path: '/wiki/tools',
      meta: { lang: 'en-US', title: 'Tools we use', description: 'The tools' },
      components: [heading('Tools we use'), { type: 'backlinks' as const }],
    },
    {
      name: 'plain',
      path: '/wiki/plain',
      meta: { lang: 'en-US', title: 'Plain page', description: 'A page without a list' },
      components: [heading('Plain page')],
    },
  ],
} as const

/** An app whose only page linking to Team rituals is for admins. */
const restrictedOnlyApp = {
  name: 'backlinks-restricted-only',
  auth,
  pages: [
    {
      name: 'payroll',
      path: '/wiki/payroll',
      access: ['admin'],
      meta: { lang: 'en-US', title: 'Payroll calendar', description: 'Salaries' },
      components: [heading('Payroll calendar'), linkTo('/wiki/rituals', 'The monthly close')],
    },
    {
      name: 'rituals',
      path: '/wiki/rituals',
      meta: { lang: 'en-US', title: 'Team rituals', description: 'How the team meets' },
      components: [heading('Team rituals'), { type: 'backlinks' as const }],
    },
  ],
} as const

/** Two meeting notes, each linking to one project, and a person page linking to the first. */
const projectsApp = {
  name: 'backlinks-projects',
  pages: [
    {
      name: 'kickoff',
      path: '/notes/kickoff',
      meta: { lang: 'en-US', title: 'Kickoff notes', description: 'Kickoff' },
      components: [heading('Kickoff notes'), linkTo('/projects/42', 'Harbour bridge')],
    },
    {
      name: 'retro',
      path: '/notes/retro',
      meta: { lang: 'en-US', title: 'Retro notes', description: 'Retro' },
      components: [heading('Retro notes'), linkTo('/projects/7', 'Quay lighting')],
    },
    {
      name: 'person',
      path: '/people/:name',
      meta: { lang: 'en-US', title: 'Person', description: 'One person' },
      components: [heading('Person'), linkTo('/projects/42', 'Harbour bridge')],
    },
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-US', title: 'Project', description: 'One project' },
      components: [heading('Project'), { type: 'backlinks' as const }],
    },
  ],
} as const

/** English and French, where Onboarding links to the French address of Team rituals. */
const languagesApp = {
  name: 'backlinks-languages',
  languages: {
    default: 'en',
    detectBrowser: false,
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  pages: [
    {
      name: 'onboarding',
      path: '/wiki/onboarding',
      meta: { title: 'Onboarding', description: 'Your first weeks' },
      components: [heading('Onboarding'), linkTo('/fr/wiki/rituals', 'Rituels')],
    },
    {
      name: 'rituals',
      path: '/wiki/rituals',
      meta: { title: 'Team rituals', description: 'How the team meets' },
      components: [heading('Team rituals'), { type: 'backlinks' as const }],
    },
  ],
} as const

/** A guide directory whose Markdown links to Team rituals, beside Glossary, whose component does. */
const contentApp = () => ({
  name: 'backlinks-content',
  pages: [
    {
      name: 'guides',
      path: '/guides/:slug',
      components: [],
      contentDir: { directory: '.', slugFrom: 'filename' as const },
    },
    {
      name: 'glossary',
      path: '/wiki/glossary',
      meta: { lang: 'en-US', title: 'Glossary', description: 'The words we use' },
      components: [heading('Glossary'), linkTo('/wiki/rituals', 'Team rituals')],
    },
    {
      name: 'rituals',
      path: '/wiki/rituals',
      meta: { lang: 'en-US', title: 'Team rituals', description: 'How the team meets' },
      components: [heading('Team rituals'), { type: 'backlinks' as const }],
    },
  ],
})

/**
 * A plain page, one behind a shared password and a file browser answering every
 * address under /files/, each linking to Team rituals.
 */
const guardedApp = {
  name: 'backlinks-guarded',
  env: [{ key: 'BOARD_PASSWORD', description: 'Board room password', required: true }],
  pages: [
    {
      name: 'glossary',
      path: '/wiki/glossary',
      meta: { lang: 'en-US', title: 'Glossary', description: 'The words we use' },
      components: [heading('Glossary'), linkTo('/wiki/rituals', 'Team rituals')],
    },
    {
      name: 'board-room',
      path: '/wiki/board-room',
      access: { require: 'all' as const, password: '$env.BOARD_PASSWORD' },
      meta: { lang: 'en-US', title: 'Board room', description: 'For the board' },
      components: [heading('Board room'), linkTo('/wiki/rituals', 'Team rituals')],
    },
    {
      name: 'files',
      path: '/files/*',
      meta: { lang: 'en-US', title: 'Shared files', description: 'Every shared file' },
      components: [heading('Shared files'), linkTo('/wiki/rituals', 'Team rituals')],
    },
    {
      name: 'rituals',
      path: '/wiki/rituals',
      meta: { lang: 'en-US', title: 'Team rituals', description: 'How the team meets' },
      components: [heading('Team rituals'), { type: 'backlinks' as const }],
    },
  ],
} as const

/** English and French, where Onboarding is published in English only and Glossary in both. */
const publicationApp = {
  name: 'backlinks-publication',
  languages: {
    default: 'en',
    detectBrowser: false,
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  pages: [
    {
      name: 'onboarding',
      path: '/wiki/onboarding',
      languages: ['en'],
      meta: { title: 'Onboarding', description: 'Your first weeks' },
      components: [heading('Onboarding'), linkTo('/wiki/rituals', 'Team rituals')],
    },
    {
      name: 'glossary',
      path: '/wiki/glossary',
      meta: { title: 'Glossary', description: 'The words we use' },
      components: [heading('Glossary'), linkTo('/wiki/rituals', 'Team rituals')],
    },
    {
      name: 'rituals',
      path: '/wiki/rituals',
      meta: { title: 'Team rituals', description: 'How the team meets' },
      components: [heading('Team rituals'), { type: 'backlinks' as const }],
    },
  ],
} as const

/** The server options of {@link guardedApp}: the password its access rule reads. */
const guardedOptions = { env: { BOARD_PASSWORD: 'quiet-harbour-31' } }

/** The « Linked from » region of the page, by its accessible name. */
const linkedFrom = (page: Page, name = 'Linked from') => page.getByRole('region', { name })

/** The names of the entries the « Linked from » region lists, in order. */
const entryNames = (page: Page, name?: string) =>
  linkedFrom(page, name).getByRole('listitem').allInnerTexts()

test.describe('US-PAGES-NAVIGATION-BACKLINKS: Pages that link to this one', () => {
  test(
    'APP-PAGES-BACKLINKS-001: a page lists every page that links to it, each once, in the order the pages are declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the wiki, read by an admin, who may open every page
      await startServerWithSchema(wikiApp)
      await createAuthenticatedAdmin({ email: 'ines@acme.example', name: 'Ines' })

      // WHEN: she opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: the four pages that link to it are listed in declared order
      await expect(linkedFrom(page).getByRole('heading', { name: 'Linked from' })).toBeVisible()
      await expect(linkedFrom(page)).toHaveAttribute('data-slot', 'backlinks')
      expect(await entryNames(page)).toEqual([
        'Acme Wiki',
        'Onboarding',
        'Payroll calendar',
        'Glossary',
      ])
      // THEN: Onboarding links twice but is listed once
      await expect(linkedFrom(page).getByRole('link', { name: 'Onboarding' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-BACKLINKS-002: an entry is named as the navigation names its page, else by the page title, and its link opens that page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the wiki, read by a signed-in member
      await startServerWithSchema(wikiApp)
      await createAuthenticatedMember({ email: 'tom@acme.example', name: 'Tom' })

      // WHEN: he opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: Onboarding is named as the sidebar names it, not by its browser title
      const onboarding = linkedFrom(page).getByRole('link', { name: 'Onboarding', exact: true })
      await expect(onboarding).toHaveAttribute('href', '/wiki/onboarding')
      await expect(linkedFrom(page)).not.toContainText('Onboarding · Acme Wiki')
      // THEN: Glossary, which no navigation names, is named by its title
      await expect(linkedFrom(page).getByRole('link', { name: 'Glossary' })).toHaveAttribute(
        'href',
        '/wiki/glossary'
      )

      // WHEN: he follows the Onboarding entry
      await onboarding.click()

      // THEN: the Onboarding page opens
      await expect(page).toHaveURL('/wiki/onboarding')
      await expect(page.getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-BACKLINKS-003: a link from a page to itself, a link to another site and a navigation entry are not listed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Team rituals links to itself and to an outside address, and the
      // home sidebar names it
      await startServerWithSchema(wikiApp)
      await createAuthenticatedAdmin({ email: 'ines@acme.example', name: 'Ines' })

      // WHEN: the admin opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: the list is there (positive control) and holds no entry for the page itself
      await expect(linkedFrom(page).getByRole('listitem')).toHaveCount(4)
      await expect(linkedFrom(page).getByRole('link', { name: 'Team rituals' })).toHaveCount(0)
      await expect(linkedFrom(page).locator('a[href="/wiki/rituals"]')).toHaveCount(0)
      // THEN: no entry leads outside the app
      await expect(linkedFrom(page).locator('a[href^="http"]')).toHaveCount(0)

      // WHEN: she opens Tools we use, which only the home sidebar names
      await page.goto('/wiki/tools')

      // THEN: the sidebar entry does not count, so no list is drawn
      await expect(page.getByRole('heading', { level: 1, name: 'Tools we use' })).toBeVisible()
      await expect(linkedFrom(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-BACKLINKS-004: a link inside a component template a page places is found, also when that template places another one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Glossary links to Team rituals only through its footer template,
      // whose link sits in a second template the footer places
      await startServerWithSchema(wikiApp)

      // WHEN: a visitor opens Glossary
      await page.goto('/wiki/glossary')

      // THEN: the footer is drawn there with its link (control: the link is really on the page)
      await expect(page.getByRole('link', { name: 'Team rituals' })).toHaveAttribute(
        'href',
        '/wiki/rituals'
      )

      // WHEN: she opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: Glossary is listed
      await expect(linkedFrom(page).getByRole('link', { name: 'Glossary' })).toHaveAttribute(
        'href',
        '/wiki/glossary'
      )
    }
  )

  test(
    'APP-PAGES-BACKLINKS-005: a linking page the reader may not open is absent from what she receives, and listed for a reader who may',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Payroll calendar, which only admins may open, links to Team rituals
      await startServerWithSchema(wikiApp)
      await createAuthenticatedMember({ email: 'tom@acme.example', name: 'Tom' })

      // WHEN: a member opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: the pages he may open are listed (control), Payroll calendar is not
      expect(await entryNames(page)).toEqual(['Acme Wiki', 'Onboarding', 'Glossary'])
      await expect(linkedFrom(page).getByRole('listitem')).toHaveCount(3)

      // WHEN: the page is fetched as the member
      const memberHtml = await (await page.request.get('/wiki/rituals')).text()

      // THEN: neither its title nor its address is anywhere in the page
      expect(memberHtml).toContain('Onboarding')
      expect(memberHtml).not.toContain('Payroll calendar')
      expect(memberHtml).not.toContain('/wiki/payroll')

      // WHEN: the content partial a client-side navigation fetches is requested as the member
      const memberPartial = await (await page.request.get('/wiki/rituals?_partial=1')).text()

      // THEN: it carries the list (control) and nothing of Payroll calendar
      expect(memberPartial).toContain('/wiki/onboarding')
      expect(memberPartial).not.toContain('Payroll calendar')
      expect(memberPartial).not.toContain('/wiki/payroll')

      // WHEN: an admin opens Team rituals
      await createAuthenticatedAdmin({ email: 'ines@acme.example', name: 'Ines' })
      await page.goto('/wiki/rituals')

      // THEN: Payroll calendar is listed for her
      await expect(
        linkedFrom(page).getByRole('link', { name: 'Payroll calendar' })
      ).toHaveAttribute('href', '/wiki/payroll')
    }
  )

  test(
    'APP-PAGES-BACKLINKS-006: a visitor on a public page sees only the public pages that link to it, and no response carries the others',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the wiki, and a visitor who has not signed in
      await startServerWithSchema(wikiApp)
      // Every HTML or JSON answer of the visit, kept to be read once it settles
      const responses: Response[] = []
      page.on('response', (response) => {
        if (/html|json/.test(response.headers()['content-type'] ?? '')) responses.push(response)
      })

      // WHEN: the visitor opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: only the two public linking pages are listed
      await expect(linkedFrom(page).getByRole('listitem')).toHaveCount(2)
      expect(await entryNames(page)).toEqual(['Acme Wiki', 'Glossary'])
      // THEN: no response of the visit names a page she may not open (control: one does name Glossary)
      const bodies = await Promise.all(responses.map((response) => response.text().catch(() => '')))
      expect(bodies.some((body) => body.includes('/wiki/glossary'))).toBe(true)
      for (const body of bodies) {
        expect(body).not.toContain('/wiki/onboarding')
        expect(body).not.toContain('Onboarding')
        expect(body).not.toContain('/wiki/payroll')
        expect(body).not.toContain('Payroll calendar')
      }
    }
  )

  test(
    'APP-PAGES-BACKLINKS-007: when no page the reader may open links to this one, nothing is drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose only page linking to Team rituals is for admins
      await startServerWithSchema(restrictedOnlyApp)

      // WHEN: a visitor opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: the page is drawn (control) with no list, no heading and no empty message
      await expect(page.getByRole('heading', { level: 1, name: 'Team rituals' })).toBeVisible()
      await expect(linkedFrom(page)).toHaveCount(0)
      const html = await (await page.request.get('/wiki/rituals')).text()
      expect(html).toContain('Team rituals')
      expect(html).not.toContain('Linked from')
      expect(html).not.toContain('Payroll calendar')
      // THEN: no empty wrapper is left behind either
      expect(html).not.toContain('data-slot="backlinks')
      expect(html).not.toContain('/wiki/payroll')
    }
  )

  test(
    'APP-PAGES-BACKLINKS-008: a page that places no backlinks component draws no list, however many pages link to it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Plain page is linked from Home but places no backlinks component
      await startServerWithSchema(wikiApp)

      // WHEN: a visitor opens Plain page
      await page.goto('/wiki/plain')

      // THEN: the page is drawn (control) and carries no list
      await expect(page.getByRole('heading', { level: 1, name: 'Plain page' })).toBeVisible()
      await expect(linkedFrom(page)).toHaveCount(0)
      const html = await (await page.request.get('/wiki/plain')).text()
      expect(html).not.toContain('Linked from')
    }
  )

  test(
    'APP-PAGES-BACKLINKS-009: on a page with a parameter, only the pages linking to its own address are listed, and a page with a parameter is never listed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two meeting notes, each linking to one project, and a person
      // page (one page per person) linking to the first project too
      await startServerWithSchema(projectsApp)

      // WHEN: a visitor opens project 42
      await page.goto('/projects/42')

      // THEN: only Kickoff notes is listed; the person page is not
      expect(await entryNames(page)).toEqual(['Kickoff notes'])

      // WHEN: she opens project 7
      await page.goto('/projects/7')

      // THEN: only Retro notes is listed
      expect(await entryNames(page)).toEqual(['Retro notes'])

      // WHEN: she opens a project nothing links to
      await page.goto('/projects/99')

      // THEN: no list is drawn
      await expect(page.getByRole('heading', { level: 1, name: 'Project' })).toBeVisible()
      await expect(linkedFrom(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-BACKLINKS-010: a link written under a language prefix counts, and the list is drawn in the language of the address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app in English and French where Onboarding links to the
      // French address of Team rituals
      await startServerWithSchema(languagesApp)

      // WHEN: a visitor opens Team rituals at its French address
      await page.goto('/fr/wiki/rituals')

      // THEN: the list is headed in French and leads to the French address of Onboarding
      await expect(
        linkedFrom(page, 'Lié depuis').getByRole('link', { name: 'Onboarding' })
      ).toHaveAttribute('href', '/fr/wiki/onboarding')

      // WHEN: she opens it at the address without a prefix
      await page.goto('/wiki/rituals')

      // THEN: the same entry is listed, at the address without a prefix
      await expect(linkedFrom(page).getByRole('link', { name: 'Onboarding' })).toHaveAttribute(
        'href',
        '/wiki/onboarding'
      )
    }
  )

  test(
    'APP-PAGES-BACKLINKS-011: a link inside a Markdown article of a content directory does not count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a guide article whose Markdown links to Team rituals, and
      // Glossary, a page whose component links to it
      const directory = await mkdtemp(join(tmpdir(), 'sovrium-backlinks-'))
      await writeFile(
        join(directory, 'meeting-guide.md'),
        '---\ntitle: Meeting guide\n---\n\n# Meeting guide\n\nRead [Team rituals](/wiki/rituals) first.\n'
      )
      await startServerWithSchema(contentApp(), { env: { SOVRIUM_CONTENT_DIR: directory } })

      // WHEN: a visitor opens the article
      await page.goto('/guides/meeting-guide')

      // THEN: it really links to Team rituals (control)
      await expect(page.getByRole('link', { name: 'Team rituals' })).toHaveAttribute(
        'href',
        '/wiki/rituals'
      )

      // WHEN: she opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: Glossary is listed and the article is not
      expect(await entryNames(page)).toEqual(['Glossary'])
      await expect(linkedFrom(page)).not.toContainText('Meeting guide')
    }
  )

  test(
    "APP-PAGES-BACKLINKS-012: after a sign-out on the same browser the earlier reader's entries are gone, and no list is ever stored for another reader",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: the wiki, read by an admin who sees Payroll calendar
      await startServerWithSchema(wikiApp)
      await createAuthenticatedAdmin({ email: 'ines@acme.example', name: 'Ines' })
      await page.goto('/wiki/rituals')
      await expect(
        linkedFrom(page).getByRole('link', { name: 'Payroll calendar' })
      ).toHaveAttribute('href', '/wiki/payroll')

      // WHEN: her page is fetched while she is signed in
      const signedIn = await page.request.get('/wiki/rituals')

      // THEN: it carries her entry (control), and only her browser may keep it, after asking again
      expect(await signedIn.text()).toContain('/wiki/payroll')
      const signedInCaching = signedIn.headers()['cache-control'] ?? ''
      expect(signedInCaching).toContain('private')
      expect(signedInCaching).toContain('no-cache')

      // WHEN: she signs out and the same browser reloads the page
      await signOut()
      await page.reload()

      // THEN: the visitor's list is shown (control) and Payroll calendar is gone
      expect(await entryNames(page)).toEqual(['Acme Wiki', 'Glossary'])
      await expect(linkedFrom(page)).not.toContainText('Payroll calendar')

      // WHEN: the page is fetched as the visitor
      const anonymous = await page.request.get('/wiki/rituals')

      // THEN: it lists the public pages (control) and nothing of Payroll calendar
      const anonymousBody = await anonymous.text()
      expect(anonymousBody).toContain('/wiki/glossary')
      expect(anonymousBody).not.toContain('/wiki/payroll')
      expect(anonymousBody).not.toContain('Payroll calendar')
      // THEN: any cache must ask again before reusing it, and none may keep it for a set time
      const anonymousCaching = anonymous.headers()['cache-control'] ?? ''
      expect(anonymousCaching).toContain('no-cache')
      expect(anonymousCaching).not.toMatch(/max-age=[1-9]/)
    }
  )

  test(
    'APP-PAGES-BACKLINKS-013: a linking page behind a shared password, or at an address with a wildcard, is never listed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: three pages link to Team rituals: a plain one, one behind a
      // shared password, and a file browser answering every address under /files/
      // (the password is read from the environment, as the access rule requires)
      await startServerWithSchema(guardedApp, guardedOptions)

      // WHEN: a visitor opens Team rituals
      await page.goto('/wiki/rituals')

      // THEN: the plain page is listed (control), the other two are not
      expect(await entryNames(page)).toEqual(['Glossary'])
      const html = await (await page.request.get('/wiki/rituals')).text()
      expect(html).toContain('/wiki/glossary')
      expect(html).not.toContain('Board room')
      expect(html).not.toContain('/wiki/board-room')
      expect(html).not.toContain('Shared files')
      expect(html).not.toContain('/files/')
    }
  )

  test(
    'APP-PAGES-BACKLINKS-014: a linking page not published in the language of the address is not listed there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app in English and French where Onboarding is published in
      // English only, and Glossary in both, each linking to Team rituals
      await startServerWithSchema(publicationApp)

      // WHEN: a visitor opens Team rituals in English
      await page.goto('/wiki/rituals')

      // THEN: both linking pages are listed (control)
      expect(await entryNames(page)).toEqual(['Onboarding', 'Glossary'])

      // WHEN: she opens it at its French address
      await page.goto('/fr/wiki/rituals')

      // THEN: only Glossary is listed, since Onboarding has no French version
      expect(await entryNames(page, 'Lié depuis')).toEqual(['Glossary'])
      const html = await (await page.request.get('/fr/wiki/rituals')).text()
      expect(html).not.toContain('/fr/wiki/onboarding')
    }
  )

  test(
    'APP-PAGES-BACKLINKS-REGRESSION: a page lists the pages that link to it, each reader seeing only the pages she may open',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // Boot 1: the wiki, walked as a visitor, then a member, then an admin who signs out.
      await startServerWithSchema(wikiApp)

      await test.step('APP-PAGES-BACKLINKS-004: a link inside a nested component template is found', async () => {
        await page.goto('/wiki/glossary')
        await expect(page.getByRole('link', { name: 'Team rituals' })).toHaveAttribute(
          'href',
          '/wiki/rituals'
        )
        await page.goto('/wiki/rituals')
        await expect(linkedFrom(page).getByRole('link', { name: 'Glossary' })).toHaveAttribute(
          'href',
          '/wiki/glossary'
        )
      })

      await test.step('APP-PAGES-BACKLINKS-006: a visitor sees only the public linking pages, in no response the others', async () => {
        const responses: Response[] = []
        const keep = (response: Response) => {
          if (/html|json/.test(response.headers()['content-type'] ?? '')) responses.push(response)
        }
        page.on('response', keep)
        await page.goto('/wiki/rituals')
        await expect(linkedFrom(page).getByRole('listitem')).toHaveCount(2)
        expect(await entryNames(page)).toEqual(['Acme Wiki', 'Glossary'])
        page.off('response', keep)
        const bodies = await Promise.all(
          responses.map((response) => response.text().catch(() => ''))
        )
        expect(bodies.some((body) => body.includes('/wiki/glossary'))).toBe(true)
        for (const body of bodies) {
          expect(body).not.toContain('/wiki/onboarding')
          expect(body).not.toContain('Onboarding')
          expect(body).not.toContain('/wiki/payroll')
          expect(body).not.toContain('Payroll calendar')
        }
      })

      await test.step('APP-PAGES-BACKLINKS-008: a page placing no backlinks component draws no list', async () => {
        await page.goto('/wiki/plain')
        await expect(page.getByRole('heading', { level: 1, name: 'Plain page' })).toBeVisible()
        await expect(linkedFrom(page)).toHaveCount(0)
        expect(await (await page.request.get('/wiki/plain')).text()).not.toContain('Linked from')
      })

      await test.step('APP-PAGES-BACKLINKS-005: a page the member may not open is absent from his page and its partial', async () => {
        await createAuthenticatedMember({ email: 'tom@acme.example', name: 'Tom' })
        await page.goto('/wiki/rituals')
        expect(await entryNames(page)).toEqual(['Acme Wiki', 'Onboarding', 'Glossary'])
        const memberHtml = await (await page.request.get('/wiki/rituals')).text()
        expect(memberHtml).toContain('Onboarding')
        expect(memberHtml).not.toContain('Payroll calendar')
        expect(memberHtml).not.toContain('/wiki/payroll')
        const memberPartial = await (await page.request.get('/wiki/rituals?_partial=1')).text()
        expect(memberPartial).toContain('/wiki/onboarding')
        expect(memberPartial).not.toContain('Payroll calendar')
        expect(memberPartial).not.toContain('/wiki/payroll')
      })

      await test.step('APP-PAGES-BACKLINKS-002: an entry is named as the navigation names it, else by its title, and opens it', async () => {
        await page.goto('/wiki/rituals')
        const onboarding = linkedFrom(page).getByRole('link', { name: 'Onboarding', exact: true })
        await expect(onboarding).toHaveAttribute('href', '/wiki/onboarding')
        await expect(linkedFrom(page)).not.toContainText('Onboarding · Acme Wiki')
        await expect(linkedFrom(page).getByRole('link', { name: 'Glossary' })).toHaveAttribute(
          'href',
          '/wiki/glossary'
        )
        await onboarding.click()
        await expect(page).toHaveURL('/wiki/onboarding')
        await expect(page.getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible()
      })

      await test.step('APP-PAGES-BACKLINKS-001: every linking page once, in declared order, for an admin', async () => {
        await createAuthenticatedAdmin({ email: 'ines@acme.example', name: 'Ines' })
        await page.goto('/wiki/rituals')
        await expect(linkedFrom(page).getByRole('heading', { name: 'Linked from' })).toBeVisible()
        await expect(linkedFrom(page)).toHaveAttribute('data-slot', 'backlinks')
        expect(await entryNames(page)).toEqual([
          'Acme Wiki',
          'Onboarding',
          'Payroll calendar',
          'Glossary',
        ])
        await expect(linkedFrom(page).getByRole('link', { name: 'Onboarding' })).toHaveCount(1)
        await expect(
          linkedFrom(page).getByRole('link', { name: 'Payroll calendar' })
        ).toHaveAttribute('href', '/wiki/payroll')
      })

      await test.step('APP-PAGES-BACKLINKS-003: a self-link, an outside link and a navigation entry are not listed', async () => {
        await page.goto('/wiki/rituals')
        await expect(linkedFrom(page).getByRole('listitem')).toHaveCount(4)
        await expect(linkedFrom(page).getByRole('link', { name: 'Team rituals' })).toHaveCount(0)
        await expect(linkedFrom(page).locator('a[href="/wiki/rituals"]')).toHaveCount(0)
        await expect(linkedFrom(page).locator('a[href^="http"]')).toHaveCount(0)
        await page.goto('/wiki/tools')
        await expect(page.getByRole('heading', { level: 1, name: 'Tools we use' })).toBeVisible()
        await expect(linkedFrom(page)).toHaveCount(0)
      })

      await test.step('APP-PAGES-BACKLINKS-012: after a sign-out the admin entries are gone, and no list is kept for another reader', async () => {
        await page.goto('/wiki/rituals')
        const signedIn = await page.request.get('/wiki/rituals')
        expect(await signedIn.text()).toContain('/wiki/payroll')
        const signedInCaching = signedIn.headers()['cache-control'] ?? ''
        expect(signedInCaching).toContain('private')
        expect(signedInCaching).toContain('no-cache')
        await signOut()
        await page.reload()
        expect(await entryNames(page)).toEqual(['Acme Wiki', 'Glossary'])
        await expect(linkedFrom(page)).not.toContainText('Payroll calendar')
        const anonymous = await page.request.get('/wiki/rituals')
        const anonymousBody = await anonymous.text()
        expect(anonymousBody).toContain('/wiki/glossary')
        expect(anonymousBody).not.toContain('/wiki/payroll')
        expect(anonymousBody).not.toContain('Payroll calendar')
        const anonymousCaching = anonymous.headers()['cache-control'] ?? ''
        expect(anonymousCaching).toContain('no-cache')
        expect(anonymousCaching).not.toMatch(/max-age=[1-9]/)
      })

      await test.step('APP-PAGES-BACKLINKS-007: with no linking page the reader may open, nothing is drawn', async () => {
        await startServerWithSchema(restrictedOnlyApp)
        await page.goto('/wiki/rituals')
        await expect(page.getByRole('heading', { level: 1, name: 'Team rituals' })).toBeVisible()
        await expect(linkedFrom(page)).toHaveCount(0)
        const html = await (await page.request.get('/wiki/rituals')).text()
        expect(html).toContain('Team rituals')
        expect(html).not.toContain('Linked from')
        expect(html).not.toContain('Payroll calendar')
        expect(html).not.toContain('data-slot="backlinks')
        expect(html).not.toContain('/wiki/payroll')
      })

      await test.step('APP-PAGES-BACKLINKS-009: on a page with a parameter, only the pages linking to its address', async () => {
        await startServerWithSchema(projectsApp)
        await page.goto('/projects/42')
        expect(await entryNames(page)).toEqual(['Kickoff notes'])
        await page.goto('/projects/7')
        expect(await entryNames(page)).toEqual(['Retro notes'])
        await page.goto('/projects/99')
        await expect(page.getByRole('heading', { level: 1, name: 'Project' })).toBeVisible()
        await expect(linkedFrom(page)).toHaveCount(0)
      })

      await test.step('APP-PAGES-BACKLINKS-010: a link under a language prefix counts, drawn in the address language', async () => {
        await startServerWithSchema(languagesApp)
        await page.goto('/fr/wiki/rituals')
        await expect(
          linkedFrom(page, 'Lié depuis').getByRole('link', { name: 'Onboarding' })
        ).toHaveAttribute('href', '/fr/wiki/onboarding')
        await page.goto('/wiki/rituals')
        await expect(linkedFrom(page).getByRole('link', { name: 'Onboarding' })).toHaveAttribute(
          'href',
          '/wiki/onboarding'
        )
      })

      await test.step('APP-PAGES-BACKLINKS-014: a page not published in the address language is not listed there', async () => {
        await startServerWithSchema(publicationApp)
        await page.goto('/wiki/rituals')
        expect(await entryNames(page)).toEqual(['Onboarding', 'Glossary'])
        await page.goto('/fr/wiki/rituals')
        expect(await entryNames(page, 'Lié depuis')).toEqual(['Glossary'])
        const html = await (await page.request.get('/fr/wiki/rituals')).text()
        expect(html).not.toContain('/fr/wiki/onboarding')
      })

      await test.step('APP-PAGES-BACKLINKS-011: a link inside a Markdown article does not count', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'sovrium-backlinks-'))
        await writeFile(
          join(directory, 'meeting-guide.md'),
          '---\ntitle: Meeting guide\n---\n\n# Meeting guide\n\nRead [Team rituals](/wiki/rituals) first.\n'
        )
        await startServerWithSchema(contentApp(), { env: { SOVRIUM_CONTENT_DIR: directory } })
        await page.goto('/guides/meeting-guide')
        await expect(page.getByRole('link', { name: 'Team rituals' })).toHaveAttribute(
          'href',
          '/wiki/rituals'
        )
        await page.goto('/wiki/rituals')
        expect(await entryNames(page)).toEqual(['Glossary'])
        await expect(linkedFrom(page)).not.toContainText('Meeting guide')
      })

      await test.step('APP-PAGES-BACKLINKS-013: a page behind a shared password or at a wildcard address is not listed', async () => {
        await startServerWithSchema(guardedApp, guardedOptions)
        await page.goto('/wiki/rituals')
        expect(await entryNames(page)).toEqual(['Glossary'])
        const html = await (await page.request.get('/wiki/rituals')).text()
        expect(html).toContain('/wiki/glossary')
        expect(html).not.toContain('Board room')
        expect(html).not.toContain('/wiki/board-room')
        expect(html).not.toContain('Shared files')
        expect(html).not.toContain('/files/')
      })
    }
  )
})
