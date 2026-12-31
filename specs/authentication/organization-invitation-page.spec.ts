/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { eachDialect, expect, test } from '@/specs/fixtures'
import {
  larkfield,
  openAs,
  person,
  setRow,
  workshop,
  type Desk,
} from '@/specs/pages/organizations/_larkfield'
import type { AppEncoded } from '@/domain/models/app'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'
import type { MailpitEmail } from '@/specs/fixtures/email'
import type { ScenePerson } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for what an invitation to a customer organisation says
 *
 * Source story: docs/user-stories/as-developer/authentication/organization-invitation-page.md
 * Decision: DEC-2065 (points 15 to 17)
 *
 * Who may accept, once, and what accepting gives, is proved by
 * `organization-members.spec.ts`. Here the page behind the link and the message
 * that carries it are read.
 *
 * Every link is taken from the message, as the person invited takes it. An
 * invitation lasts until noon of a day the spec writes, so the date read is the
 * same day wherever the server and the browser are.
 *
 * Each criterion casts its own people, so the regression runs them on one
 * server, and boots again for links that last hours (-010), for an app with a
 * message and a page of its own (-013, -014) and for French (-015, -017): four
 * boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const LARKFIELD = 'Larkfield Joinery'
const PASSWORD = 'JoineryGuest2026!'
const GONE = 'This invitation is no longer available'

/** The day the invitations of a spec run out. */
const LAST_DAY = new Date(Date.UTC(2027, 0, 15, 12))

interface InvitingChange {
  readonly lasts?: string
  /** The app writes its own message, and draws its own page. */
  readonly own?: boolean
  readonly french?: boolean
  /** New passwords are looked up in the operator's list of exposed ones. */
  readonly lookedUp?: boolean
}

const inviting = ({
  lasts = '7d',
  own = false,
  french = false,
  lookedUp = false,
}: InvitingChange = {}): AppEncoded => {
  const app = larkfield(french ? { french: {} } : {}) as unknown as {
    readonly auth: object
    readonly pages: readonly unknown[]
  }
  return {
    ...app,
    auth: {
      ...app.auth,
      invitationTokenExpiry: lasts,
      ...(lookedUp
        ? { strategies: [{ type: 'emailAndPassword', rejectBreachedPasswords: true }] }
        : {}),
      ...(own
        ? {
            emailTemplates: {
              invitation: {
                subject: 'A bench is waiting for you at $organizationName',
                text: '$inviterName invited you to join us. Come in by this door: $url',
              },
            },
          }
        : {}),
    },
    pages: [
      ...app.pages,
      ...(own
        ? [
            {
              name: 'join-organization',
              path: '/join-organization',
              meta: { lang: 'en-GB', title: 'Join us', description: 'Join a workshop' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome to the workshop' }],
            },
          ]
        : []),
    ],
  } as unknown as AppEncoded
}

// ─── What the criteria share ────────────────────────────────────────────────

/** The page of the link a message carries, as a path of the app. */
const linkOf = ({ Text }: MailpitEmail): string => {
  const link = /https?:\/\/[^\s)>\]"]+/.exec(Text)?.[0]
  expect(link, `the message carries a link: ${Text.slice(0, 300)}`).toBeDefined()
  const { pathname, search } = new URL(link ?? '')
  return `${pathname}${search}`
}

interface Invited {
  readonly id: string
  readonly email: string
  readonly message: MailpitEmail
  readonly link: string
}

/** An owner invites an address, and the message arrives. */
const invited = async (
  desk: Desk,
  [owner, organization]: readonly [ScenePerson, SceneOrganization],
  email: string,
  role: OrganizationRole = 'member'
): Promise<Invited> => {
  const { scene } = desk
  const id = await scene.underTest.invite(owner, organization, { email, role })
  await setRow(desk, 'auth.invitation', id, { expires_at: LAST_DAY })
  const message = await scene.waitForMail(email)
  return { id, email, message, link: linkOf(message) }
}

/** Priya, and the workshop she owns. */
const priyaInviting = async (
  desk: Desk,
  tag: string,
  name = LARKFIELD
): Promise<readonly [ScenePerson, SceneOrganization]> => {
  const priya = await person(desk, `priya-${tag}`, 'Priya Nair')
  return [priya, await workshop(desk, name, [[priya, 'owner']])]
}

const title = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })

const press = (page: Page, name: string): Promise<void> =>
  page.getByRole('button', { name, exact: true }).click()

/** What the page says of an invitation that can be accepted. */
const expectInvitationRead = async (page: Page, role = 'Member'): Promise<void> => {
  await expect(title(page, `Priya Nair invited you to ${LARKFIELD}`)).toBeVisible()
  const text = page.locator('main')
  await expect(text).toContainText(`Your role: ${role}`)
  await expect(text).toContainText(/Works until:[^\n]*\b15\b/)
}

/** Where the person on the page works, asked with her own session. */
const expectWorksIn = async (page: Page, { id }: SceneOrganization): Promise<void> => {
  await expect
    .poll(async () => {
      const answer = await page.request.get('/api/organizations')
      return answer.ok()
        ? ((await answer.json()) as { readonly active?: string }).active
        : undefined
    })
    .toBe(id)
}

// ─── The criteria ───────────────────────────────────────────────────────────

/** -001 */
const expectAccountOpened = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'opens')
  const { email, link } = await invited(desk, from, scene.address('mara-opens'))
  await openAs(desk, page, undefined, link)
  await expectInvitationRead(page)
  await expect(page.getByText(`Choose a password to open your account at ${email}.`)).toBeVisible()

  await page.getByLabel('Your name').fill('Mara Bell')
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirm password').fill(PASSWORD)
  await press(page, 'Accept invitation')

  await expectWorksIn(page, from[1])
  await expect.poll(() => new URL(page.url()).pathname).not.toBe('/join-organization')
  expect(await scene.rows('auth.user', { email })).toMatchObject([{ name: 'Mara Bell' }])
}

/** -002 */
const expectJoinedWithOnePress = async (desk: Desk, page: Page): Promise<void> => {
  const from = await priyaInviting(desk, 'press')
  const mara = await person(desk, 'mara-press', 'Mara Bell')
  const { link } = await invited(desk, from, mara.email, 'owner')
  await openAs(desk, page, mara, link)
  await expectInvitationRead(page, 'Owner')
  await expect(page.getByText(`You are signed in as ${mara.email}.`)).toBeVisible()
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(0)
  await press(page, 'Accept invitation')
  await expectWorksIn(page, from[1])

  // Nia joins another way while the page is open: nothing is left to accept, and she goes on.
  const nia = await person(desk, 'nia-press', 'Nia Okafor')
  const second = await invited(desk, from, nia.email)
  await openAs(desk, page, nia, second.link)
  await expectInvitationRead(page)
  await desk.scene.addMember(from[1], nia, 'member')
  await press(page, 'Accept invitation')
  await expect.poll(() => new URL(page.url()).pathname).toBe('/')
}

/** The address she is on, its query included. */
const addressOf = (page: Page): string => {
  const { pathname, search } = new URL(page.url())
  return `${pathname}${search}`
}

/** Sign in from the invitation, and be back on it. */
const signInFromInvitation = async (page: Page, person: ScenePerson, link: string) => {
  await expectInvitationRead(page)
  await expect(page.getByText(`Sign in as ${person.email} to accept.`)).toBeVisible()
  await expect(page.getByLabel('Confirm password')).toHaveCount(0)
  await page.locator('main').getByRole('link', { name: 'Sign in', exact: true }).click()

  await expect.poll(() => new URL(page.url()).pathname).toBe('/login')
  // The page draws a sign-up form too, with an Email and a Password of its own.
  const button = page.getByRole('button', { name: /^sign in$/i })
  const form = page.locator('form').filter({ has: button })
  await form.getByLabel('Email', { exact: true }).fill(person.email)
  await form.getByLabel('Password', { exact: true }).fill(person.password)
  await button.click()
  await expect.poll(() => addressOf(page)).toBe(link)
}

/** -003 */
const expectSignedInThenBack = async (desk: Desk, page: Page): Promise<void> => {
  const from = await priyaInviting(desk, 'signs-in')
  const mara = await person(desk, 'mara-signs-in', 'Mara Bell')
  const { link } = await invited(desk, from, mara.email)
  await openAs(desk, page, undefined, link)
  await signInFromInvitation(page, mara, link)
  await expectInvitationRead(page)
  await expect(page.getByText(`You are signed in as ${mara.email}.`)).toBeVisible()

  // She signs out in another tab, then presses: the page asks her to sign in, and she has joined nothing.
  const elsewhere = await page.context().newPage()
  expect((await elsewhere.request.post('/api/auth/sign-out')).ok()).toBe(true)
  await elsewhere.close()
  await press(page, 'Accept invitation')
  await expect(page.getByText(`Sign in as ${mara.email} to accept.`)).toBeVisible()
  expect(addressOf(page)).toBe(link)
  const joined = { user_id: mara.userId, organization_id: from[1].id }
  expect(await desk.scene.rows('auth.member', joined)).toHaveLength(0)

  await signInFromInvitation(page, mara, link)
  await expectInvitationRead(page)
  await press(page, 'Accept invitation')
  await expectWorksIn(page, from[1])
}

/** -004 */
const expectOtherAddressTold = async (desk: Desk, page: Page): Promise<void> => {
  const from = await priyaInviting(desk, 'other')
  const mara = await person(desk, 'mara-other', 'Mara Bell')
  const joss = await person(desk, 'joss-other', 'Joss Lane')
  const { link } = await invited(desk, from, mara.email)
  await openAs(desk, page, joss, link)
  await expect(title(page, `Join ${LARKFIELD}`)).toBeVisible()
  await expect(
    page.getByText(
      `This invitation is for ${mara.email}, and you are signed in with another address. Sign out, then open the link again from your email.`
    )
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept invitation' })).toHaveCount(0)
  const source = await page.content()
  expect(source).not.toContain('Priya')
  expect(source).not.toContain('Your role')

  await press(page, 'Sign out')
  await expect.poll(async () => (await page.request.get('/api/organizations')).status()).toBe(401)
  await page.goto(link)
  await expectInvitationRead(page)
}

/** What a visitor reads behind a link that opens nothing. */
const readGone = async (page: Page, link: string, why: string): Promise<string> => {
  await page.goto(link)
  await expect(title(page, GONE), why).toBeVisible()
  await expect(
    page.getByText(
      'This link has been used, withdrawn or has expired. Ask the person who invited you for a new one.'
    ),
    why
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in', exact: true }), why).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept invitation' }), why).toHaveCount(0)
  const source = await page.content()
  for (const name of ['Priya', LARKFIELD, 'mara-'])
    expect(source, `${why}: ${name}`).not.toContain(name)
  return page.locator('main').innerText()
}

/** -005. The server allows three people per organisation. */
const expectOnePageForEveryEnd = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'ends')
  const [priya, organization] = from
  const mara = await person(desk, 'mara-used', 'Mara Bell')
  const used = await invited(desk, from, mara.email)
  await openAs(desk, page, mara, used.link)
  await press(page, 'Accept invitation')
  await expectWorksIn(page, organization)

  const cancelled = await invited(desk, from, scene.address('mara-cancelled'))
  const cancel = await priya.request.delete(
    `/api/organizations/${organization.id}/invitations/${cancelled.id}`
  )
  expect(cancel.ok(), await cancel.text()).toBe(true)
  const late = await invited(desk, from, scene.address('mara-late'))
  await setRow(desk, 'auth.invitation', late.id, { expires_at: new Date(Date.now() - 60_000) })
  const full = await invited(desk, from, scene.address('mara-full'))
  await scene.addMember(organization, await person(desk, 'theo-full', 'Theo Marsh'), 'member')
  const shut = await workshop(desk, LARKFIELD, [[priya, 'owner']])
  const closed = await invited(desk, [priya, shut], scene.address('mara-closed'))
  await scene.underTest.close(priya, shut)
  const token = new URLSearchParams(used.link.split('?')[1]).get('token') ?? ''

  await scene.showPageAs(undefined)
  const read = [
    await readGone(page, used.link, 'used'),
    await readGone(page, cancelled.link, 'cancelled'),
    await readGone(page, late.link, 'past its date'),
    await readGone(page, full.link, 'full'),
    await readGone(page, closed.link, 'closed'),
    await readGone(
      page,
      `/join-organization?${new URLSearchParams({ invitation: 'inv-nobody-sent', token })}`,
      'unknown'
    ),
  ]
  expect(new Set(read).size, 'one same page').toBe(1)
}

/** -006 */
const expectIdAloneNamesNobody = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'id')
  const { id, link } = await invited(desk, from, scene.address('mara-id'))
  await openAs(desk, page, undefined, link)
  await expectInvitationRead(page)

  const alone = `/join-organization?invitation=${encodeURIComponent(id)}`
  await readGone(page, alone, 'the id alone')
  await readGone(page, `${alone}&token=not-the-one-mailed`, 'the id and a made-up end')
}

/** -007 */
const expectInviterAddressNowhere = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'address')
  const mara = await person(desk, 'mara-address', 'Mara Bell')
  const { link } = await invited(desk, from, mara.email)
  for (const reader of [undefined, mara]) {
    await openAs(desk, page, reader, link)
    await expect(title(page, `Priya Nair invited you to ${LARKFIELD}`)).toBeVisible()
    expect(await page.content()).not.toContain(from[0].email)
  }
  expect(await (await scene.visitor.get(link)).text()).not.toContain(from[0].email)
}

/** -008 */
const expectInviterLeftOut = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'nameless')
  const [priya, organization] = from
  const ruth = await person(desk, 'ruth-removes', 'Ruth Adeyemi', { appRole: 'admin' })
  const olive = await person(desk, 'olive-stays', 'Olive Hart')
  await scene.addMember(organization, olive, 'owner')
  const { link } = await invited(desk, from, scene.address('mara-nameless'))
  await setRow(desk, 'auth.user', priya.userId, { name: '' })
  await openAs(desk, page, undefined, link)
  await expect(title(page, `Join ${LARKFIELD}`)).toBeVisible()
  await expect(page.locator('main')).toContainText('Your role: Member')
  const source = await page.content()
  expect(source).not.toContain('invited you')
  expect(source).not.toContain(priya.email)

  // Her account erased, what she sent is erased with it.
  const removed = await ruth.request.post('/api/auth/admin/remove-user', {
    data: { userId: priya.userId },
  })
  expect(removed.ok(), await removed.text()).toBe(true)
  await readGone(page, link, 'the account of who invited is gone')
}

/** -009 */
const expectNamesAsText = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const organization = 'Larkfield & <i>Sons</i>'
  const from = await priyaInviting(desk, 'markup', organization)
  await setRow(desk, 'auth.user', from[0].userId, { name: '<b>Priya</b> Nair' })
  const { link, message } = await invited(desk, from, scene.address('mara-markup'))
  await openAs(desk, page, undefined, link)
  await expect(title(page, `<b>Priya</b> Nair invited you to ${organization}`)).toBeVisible()
  await expect(page.locator('main').locator('b, i')).toHaveCount(0)

  expect(message.HTML).toContain('Larkfield &amp; &lt;i&gt;Sons&lt;/i&gt;')
  expect(message.HTML).not.toContain('<i>Sons</i>')
  expect(message.HTML).not.toContain('<b>Priya</b>')
}

/** -010, for an app whose links last this long. */
const expectMessageSays = async (desk: Desk, lasts: string): Promise<void> => {
  const { scene } = desk
  // Read twice on one server, by the regression.
  const tag = `message-${lasts.replaceAll(' ', '-')}`
  const from = await priyaInviting(desk, tag)
  const { link, message } = await invited(desk, from, scene.address(`mara-${tag}`))
  const said = `Priya Nair invited you to join ${LARKFIELD} on larkfield-jobs.`
  const warned = `The link works once, for ${lasts}. If you do not know this person, ignore this email.`
  for (const body of [message.Text, message.HTML.replaceAll(/<[^>]+>/g, ' ')]) {
    const words = body.replaceAll(/\s+/g, ' ')
    expect(words).toContain(said)
    expect(words).toContain(warned)
  }
  const doors = [
    ...message.HTML.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>\s*(?:<[^>]+>\s*)*Accept invitation/g),
  ]
  expect(doors, 'one button').toHaveLength(1)
  expect(doors[0]?.[1]?.replaceAll('&amp;', '&')).toContain(link)
}

/** -011 */
const expectSubject = async (desk: Desk): Promise<void> => {
  const from = await priyaInviting(desk, 'subject')
  const { message } = await invited(desk, from, desk.scene.address('mara-subject'))
  expect(message.Subject).toBe(`You are invited to join ${LARKFIELD} on larkfield-jobs`)
}

/** -012 */
const expectNewDateSaid = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'again')
  const earlier = await invited(desk, from, scene.address('mara-again'))
  await openAs(desk, page, undefined, earlier.link)
  await expect(page.locator('main')).toContainText(/Works until:[^\n]*\b15\b/)

  await scene.underTest.invite(from[0], from[1], { email: earlier.email, role: 'member' })
  const later = await scene.waitForMail(earlier.email, ({ ID }) => ID !== earlier.message.ID)

  expect(later.Text.replaceAll(/\s+/g, ' ')).toContain('for 7 days')
  await page.goto(linkOf(later))
  const [row] = await scene.rows('auth.invitation', { email: earlier.email, status: 'pending' })
  // SQLite stores a number, PostgreSQL answers a date.
  const ends = new Date(row?.['expires_at'] as string | number)
  expect(ends.getTime()).toBeLessThan(LAST_DAY.getTime())
  const days = [...new Set([ends.getUTCDate(), ends.getDate()])].join('|')
  await expect(page.locator('main')).toContainText(new RegExp(`Works until:[^\\n]*\\b(${days})\\b`))
  await readGone(page, earlier.link, 'the earlier link')
}

/** -013. In an app that writes its own message. */
const expectOwnMessageSent = async (desk: Desk): Promise<void> => {
  const from = await priyaInviting(desk, 'template')
  const { message } = await invited(desk, from, desk.scene.address('mara-template'))
  expect(message.Subject).toBe(`A bench is waiting for you at ${LARKFIELD}`)
  expect(message.Text).toContain('Come in by this door:')
  expect(message.Text).not.toContain('The link works once')
}

/** -018. In an app that writes its own message. */
const expectNoAddressInOwnMessage = async (desk: Desk): Promise<void> => {
  for (const [tag, name, said] of [
    ['named', 'Priya Nair', 'Priya Nair'],
    ['unnamed', '', LARKFIELD],
    ['address-as-name', '{address}', LARKFIELD],
    ['address-in-name', 'Priya ({address})', LARKFIELD],
  ] as const) {
    const from = await priyaInviting(desk, tag)
    const [{ userId, email }] = from
    await setRow(desk, 'auth.user', userId, { name: name.replace('{address}', email) })
    const { message } = await invited(desk, from, desk.scene.address(`mara-${tag}`))
    expect(message.Text, tag).toContain(`${said} invited you to join us.`)
    expect(`${message.Subject} ${message.Text} ${message.HTML}`, tag).not.toContain(email)
  }
}

/** -014. In an app with a page of its own at the address. */
const expectOwnPageServed = async (desk: Desk, page: Page): Promise<void> => {
  const from = await priyaInviting(desk, 'own-page')
  const { id, link } = await invited(desk, from, desk.scene.address('mara-own-page'))
  await openAs(desk, page, undefined, link)
  await expect(title(page, 'Welcome to the workshop')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept invitation' })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('invitation')).toBe(id)
}

/** -015. In French. */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'french')
  const mara = await person(desk, 'mara-french', 'Mara Bell')
  const joss = await person(desk, 'joss-french', 'Joss Lane')
  const newcomer = await invited(desk, from, scene.address('mara-nouvelle'))
  const known = await invited(desk, from, mara.email)
  const invites = title(page, `Priya Nair vous invite à rejoindre ${LARKFIELD}`)
  const states = [
    [undefined, newcomer.link, invites, 'Confirmez le mot de passe'],
    [undefined, known.link, invites, `Connectez-vous avec l’adresse ${mara.email} pour accepter`],
    [mara, known.link, invites, `Votre session est ouverte avec l’adresse ${mara.email}`],
    [joss, known.link, page.getByRole('heading', { name: LARKFIELD }), `destinée à ${mara.email}`],
    [
      undefined,
      '/join-organization?invitation=inconnue&token=inconnu',
      title(page, 'Cette invitation n’est plus disponible'),
      'Ce lien a déjà servi, a été annulé ou a expiré.',
    ],
  ] as const
  for (const [reader, link, heading, sentence] of states) {
    await openAs(desk, page, reader, link)
    await expect(heading).toBeVisible()
    const words = page.locator('main')
    await expect(words).toContainText(sentence)
    expect(await words.innerText()).not.toMatch(
      /\b(invited|Your|Password|Accept|Sign|This|Works until|Member|January|You)\b/
    )
  }
  await openAs(desk, page, undefined, newcomer.link)
  await expect(page.locator('main')).toContainText(/Valable jusqu’au[^\n]*15 janvier 2027/)

  const { Subject, Text } = newcomer.message
  expect(Subject).toBe(`Invitation à rejoindre ${LARKFIELD} sur larkfield-jobs`)
  const mailed = Text.replaceAll(/\s+/g, ' ')
  expect(mailed).toContain(`Priya Nair vous invite à rejoindre ${LARKFIELD} sur larkfield-jobs.`)
  expect(mailed).toContain('Ce lien fonctionne une seule fois, pendant 7 jours.')
}

/** -016 */
const expectAddressKept = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'headers')
  const { link } = await invited(desk, from, scene.address('mara-headers'))
  const answer = await scene.visitor.get(link)
  expect(answer.status()).toBe(200)
  const headers = answer.headers()
  expect(headers['cache-control']).toMatch(/no-store|private/)
  expect(headers['cache-control']).not.toMatch(/public|s-maxage/)
  expect(headers['referrer-policy']).toBe('no-referrer')

  // Nothing the page loads comes from elsewhere, nor is told where it was opened.
  const asked: { readonly url: string; readonly from: string | undefined }[] = []
  page.on('request', (request) => {
    if (!request.isNavigationRequest()) {
      asked.push({ url: request.url(), from: request.headers()['referer'] })
    }
  })
  await openAs(desk, page, undefined, link)
  await expect(page.locator('main')).toContainText(LARKFIELD)
  const { origin } = new URL(page.url())
  for (const { url, from: told } of asked) {
    expect(url.startsWith('data:') || new URL(url).origin === origin, url).toBe(true)
    expect(told ?? '', url).not.toContain('token')
  }
}

const EXPOSED = 'Printemps2024!'

/** The operator's list of exposed passwords, holding {@link EXPOSED}, one hash a line in order. */
const exposedList = async (): Promise<string> => {
  const path = test.info().outputPath('exposed-passwords.txt')
  const lines = [EXPOSED, 'motdepasse', 'soleil2023']
    .map((password) => `${createHash('sha1').update(password).digest('hex').toUpperCase()}:1200`)
    .toSorted()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${lines.join('\r\n')}\r\n`)
  return path
}

const listedIn = (path: string) => ({ SOVRIUM_BREACHED_PASSWORDS_FILE: path })

/** -017. In French, new passwords looked up in the list at `path`. */
const expectExposedPasswordRefused = async (
  desk: Desk,
  page: Page,
  path: string
): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'exposed')
  const { id, email, link } = await invited(desk, from, scene.address('mara-exposed'))
  const token = new URL(link, 'http://localhost').searchParams.get('token')
  const expectRefused = async (code: string, sentence: string, french: string): Promise<void> => {
    // A program reads the code and the engine's sentence.
    const answer = await scene.visitor.post(`/api/organizations/invitations/${id}/accept`, {
      data: { token, password: EXPOSED, name: 'Mara Bell' },
    })
    expect(answer.status(), code).toBe(400)
    expect(await answer.json()).toMatchObject({ code, message: sentence })

    // She reads why in the language of the page, under the password.
    await openAs(desk, page, undefined, link)
    const password = page.getByLabel('Mot de passe', { exact: true })
    await password.fill(EXPOSED)
    await page.getByLabel('Confirmez le mot de passe').fill(EXPOSED)
    await press(page, 'Accepter l’invitation')
    await expect(password).toHaveAccessibleDescription(french)
    expect(await scene.rows('auth.user', { email }), `${code}: no account`).toHaveLength(0)
  }

  await expectRefused(
    'PASSWORD_BREACHED',
    'This password has appeared in a data breach. Choose another one.',
    'Ce mot de passe figure dans une fuite de données. Choisissez-en un autre.'
  )

  await rename(path, `${path}.away`)
  await expectRefused(
    'PASSWORD_CHECK_UNAVAILABLE',
    'We could not check this password right now. Try again in a moment.',
    'Nous n’avons pas pu vérifier ce mot de passe pour le moment. Réessayez dans un instant.'
  )
  await rename(`${path}.away`, path)

  // The invitation is still open: another password is taken from the same page.
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirmez le mot de passe').fill(PASSWORD)
  await press(page, 'Accepter l’invitation')
  await expectWorksIn(page, from[1])
}

/** -019 */
const expectNothingReadByKey = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const from = await priyaInviting(desk, 'by-key')
  const mara = await person(desk, 'mara-by-key', 'Mara Bell')
  const joss = await person(desk, 'joss-by-key', 'Joss Lane')
  // A key is asked for by somebody who works in an organisation.
  const moorside = await workshop(desk, 'Moorside Cabinets', [
    [joss, 'owner'],
    [mara, 'member'],
  ])
  const { id, link } = await invited(desk, from, mara.email)
  const { mintKey } = scene.underTest
  const hers = await mintKey(mara)

  await scene.showPageAs(undefined)
  const usual = await readGone(page, '/join-organization?invitation=inv-nobody-sent', 'unknown')
  for (const [{ key }, whose] of [
    [hers, 'the person invited, without limits'],
    [await mintKey(mara, { access: 'read' }), 'the person invited, to read'],
    [await mintKey(mara, { organization: moorside.id }), 'the person invited, for one workshop'],
    [await mintKey(joss), 'somebody else, without limits'],
    [await mintKey(joss, { access: 'read' }), 'somebody else, to read'],
  ] as const) {
    await page.setExtraHTTPHeaders({ 'x-api-key': key })
    expect(await readGone(page, link, whose), whose).toBe(usual)
  }
  await page.setExtraHTTPHeaders({})

  // Nor does it accept; she still does, herself.
  const token = new URLSearchParams(link.split('?')[1]).get('token')
  const accept = `/api/organizations/invitations/${id}/accept`
  const refused = await hers.request.post(accept, { data: { token } })
  expect(refused.status(), await refused.text()).toBe(404)
  await openAs(desk, page, mara, link)
  await expectInvitationRead(page)
  await press(page, 'Accept invitation')
  await expectWorksIn(page, from[1])
}

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const
const THREE_EACH = { AUTH_PEOPLE_PER_ORGANIZATION: '3' }

test.describe('US-AUTH-ORGANIZATION-INVITATION-PAGE: An invited person knows who invites her, to what, and until when', () => {
  test(
    'APP-AUTH-ORGANIZATION-INVITATION-001: a person with no account reads who invites her, the organisation, her role and the last day, chooses a name and a password, and works in it at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an owner who invites an address with no account
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: she opens the link of the message, and accepts
      // THEN: she read the four, and works there under the name she chose
      await expectAccountOpened({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-002: a person signed in with the address invited reads the same and joins with one press',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person signed in, invited as an owner
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: she opens the link and presses the one button
      // THEN: she works there
      await expectJoinedWithOnePress({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-003: a person signed out who has an account signs in from the page and is back on the invitation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who has an account, and is signed out
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: she opens the link and signs in from the page
      // THEN: the invitation is there again, and she accepts it
      await expectSignedInThenBack({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-004: a person signed in with another address reads the organisation and the address invited, and neither who invites nor the role; she signs out there and the link works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an invitation, and somebody else signed in
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: she opens the link, signs out from the page and opens it again
      // THEN: the first time names neither the owner nor the role, the second gives the invitation
      await expectOtherAddressTold({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-005: a link used, cancelled, past its date, unknown, or of an organisation closed or full gives one same page that names no one and offers to sign in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: one link of each kind, on a server that allows three people each
      const scene = await startTenantApp(inviting(), { ...SQLITE, env: THREE_EACH })

      // WHEN: a visitor opens the six
      // THEN: she reads the same page six times
      await expectOnePageForEveryEnd({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-006: the id of an open invitation without the rest of the link gives that same page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an invitation whose link works
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: a visitor opens its id alone, and its id with an end made up
      // THEN: neither names anybody
      await expectIdAloneNamesNobody({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-007: the address of the person who invites is nowhere in the page nor in its source',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an invitation from a person with a name
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: its page is read by a visitor and by the person invited
      // THEN: her name is there, her address is not
      await expectInviterAddressNowhere({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-008: when the person who invited has no name the heading names the organisation alone, and once her account is erased her link no longer works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an invitation from a person whose account then has no name
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: its link is opened, before and after her account is erased
      // THEN: the heading leaves her out, then the invitation is gone
      await expectInviterLeftOut({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-009: a name that holds markup is shown as text, in the page and in the message',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person and a workshop whose names hold markup
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: she invites somebody
      // THEN: both names are read as they were written, on the page and in the message
      await expectNamesAsText({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-010: the message names who invites, the organisation and the app, has one button, and says for how many days the link works, in hours under two days',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app whose invitations last seven days, then thirty-six hours
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: an owner invites somebody under each
      // THEN: each message says the number of its own
      await expectMessageSays({ scene, executeQuery }, '7 days')
      await scene.restart({ app: inviting({ lasts: '36h' }) })
      await expectMessageSays({ scene, executeQuery }, '36 hours')
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-011: the subject of the message names the organisation and the app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app and a workshop
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: its owner invites somebody
      // THEN: the subject carries both names
      await expectSubject({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-012: an invitation sent again says the new date on the page and in the message',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an invitation that runs out on one day
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: the owner invites the same address again
      // THEN: the new message and its page give the new time, and the earlier link opens nothing
      await expectNewDateSaid({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-013: an app that writes its own message for an invitation still sends that one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app with a message of its own
      const scene = await startTenantApp(inviting({ own: true }), SQLITE)

      // WHEN: an owner invites somebody
      // THEN: that message arrives, and not the engine's
      await expectOwnMessageSent({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-018: in the message an app writes, the person who invites is named, or her organisation when she has no name to show',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app whose own message names the person who invites
      const scene = await startTenantApp(inviting({ own: true }), SQLITE)

      // WHEN: an owner invites with a name, with none, and with her address as her name
      // THEN: the message reads her name, then her workshop's, and never her address
      await expectNoAddressInOwnMessage({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-014: a page the app declares at /join-organization still takes the place of the engine',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app with a page of its own at that address
      const scene = await startTenantApp(inviting({ own: true }), SQLITE)

      // WHEN: the person invited opens the link
      // THEN: the app's page is there, with the invitation in its address
      await expectOwnPageServed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-015: in an app in French the page, in each of its five states, and the message are French, the date included',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the same app, in French
      const scene = await startTenantApp(inviting({ french: true }), SQLITE)

      // WHEN: the page is read in each of its five states, and the message too
      // THEN: no word of either is English, and the date is a French one
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-016: the page is not kept by a shared cache and its address leaves with no request to another site',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an invitation, whose address opens it to whoever holds it
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: its page is answered, and loads what it needs
      // THEN: no cache keeps it, and no request tells its address
      await expectAddressKept({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-017: where new passwords are looked up, an exposed one and one that cannot be looked up are each refused with a code and told in the language of the page, no account is opened, and another password is then taken',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app in French whose operator holds a list of exposed passwords
      const path = await exposedList()
      const scene = await startTenantApp(inviting({ french: true, lookedUp: true }), {
        ...SQLITE,
        env: listedIn(path),
      })

      // WHEN: the person invited chooses one of them, then the list cannot be read
      // THEN: each refusal says which it is, and the invitation still works
      await expectExposedPasswordRefused({ scene, executeQuery }, page, path)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-INVITATION-019: to an API key, even of the person invited, a link that works gives the page of an invitation no longer available, and it accepts nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an open invitation, keys of the person invited and of somebody else
      const scene = await startTenantApp(inviting(), SQLITE)

      // WHEN: each key opens the link, then one of hers accepts
      // THEN: the page names no one, nothing is accepted, and she still joins herself
      await expectNothingReadByKey({ scene, executeQuery }, page)
    }
  )
})

eachDialect('Regression', (dialect) => {
  test(
    'APP-AUTH-ORGANIZATION-INVITATION-REGRESSION: an owner invites a person who opens her account from the message, then one who has one, and a third reads that it was cancelled',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      test.setTimeout(480_000)
      const exposed = await exposedList()
      const scene = await startTenantApp(inviting(), {
        databaseEngine: dialect,
        people: [],
        env: { ...THREE_EACH, RATE_LIMIT_WINDOW_SECONDS: '1' },
      })
      const desk = { scene, executeQuery }

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-001: no account', async () => {
        await expectAccountOpened(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-002: signed in', async () => {
        await expectJoinedWithOnePress(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-003: signed out', async () => {
        await expectSignedInThenBack(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-004: another address', async () => {
        await expectOtherAddressTold(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-005: every end', async () => {
        await expectOnePageForEveryEnd(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-006: the id alone', async () => {
        await expectIdAloneNamesNobody(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-007: her address', async () => {
        await expectInviterAddressNowhere(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-008: no name', async () => {
        await expectInviterLeftOut(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-009: markup', async () => {
        await expectNamesAsText(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-011: the subject', async () => {
        await expectSubject(desk)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-012: sent again', async () => {
        await expectNewDateSaid(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-016: its address', async () => {
        await expectAddressKept(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-019: an API key', async () => {
        await expectNothingReadByKey(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-010: the message', async () => {
        await expectMessageSays(desk, '7 days')
        await scene.restart({ app: inviting({ lasts: '36h' }) })
        await expectMessageSays(desk, '36 hours')
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-013: a message of its own', async () => {
        await scene.restart({ app: inviting({ own: true }) })
        await expectOwnMessageSent(desk)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-018: her address in it', async () => {
        await expectNoAddressInOwnMessage(desk)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-014: a page of its own', async () => {
        await expectOwnPageServed(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-015: in French', async () => {
        await scene.restart({
          app: inviting({ french: true, lookedUp: true }),
          env: listedIn(exposed),
        })
        await expectFrench(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-INVITATION-017: an exposed password', async () => {
        await expectExposedPasswordRefused(desk, page, exposed)
      })
    }
  )
})
