/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect } from '@/specs/fixtures/dialect-parameterize'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TODAY,
  TOMORROW,
  at,
  change,
  expectRecord,
  listUnder,
  named,
  newNetwork,
  newPicture,
  newPost,
  noneOfThese,
  openPage,
  plannedPost,
  press,
  useNursery,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: be reminded the evening before
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-009),
 * one email with everything in it, and what happens without a mailbox.
 */

const mailpit = new MailpitHelper()

interface Mail {
  readonly ID: string
  readonly Attachments?: readonly { readonly ContentType: string }[]
  readonly HTML?: string
}

/** The reminders that left for a post, by its title. */
const remindersOf = async (title: string): Promise<readonly Mail[]> =>
  (await mailpit.searchMessages(`subject:"${title}"`)) as readonly Mail[]

/** Wait for the reminders of a post to be `count`, and answer the last one whole. */
async function reminder(title: string, count = 1): Promise<Mail> {
  await expect
    .poll(async () => (await remindersOf(title)).length, { timeout: 30_000, message: title })
    .toBe(count)
  const [last] = await remindersOf(title)
  return (await mailpit.getEmailById(last!.ID)) as Mail
}

/** APP-TEMPLATE-SOCIAL-MEDIA-040 */
async function expectEveningReminder(nursery: Nursery): Promise<void> {
  const [photo, work] = [named('Photo corner'), named('Work corner')]
  const networks = [
    await newNetwork(nursery, { name: photo, address: 'https://photos.example/marrowfern' }),
    await newNetwork(nursery, { name: work }),
  ]
  const post = await newPost(nursery, {
    networks,
    planned_for: at(TOMORROW, '10:00'),
    pictures: [await newPicture(nursery, 'one.png'), await newPicture(nursery, 'two.png')],
  })
  await change(nursery, ['versions', post.versions[1]!], { own_text: 'We are hiring for spring.' })
  await noneOfThese(nursery, post.id)
  await change(nursery, ['posts', post.id], { state: 'Planned' })
  const mail = await reminder(post.title)
  const said = [photo, work, 'The first ferns are on the tables.', 'We are hiring for spring.']
  for (const words of [...said, 'https://photos.example/marrowfern']) {
    expect(mail.HTML).toContain(words)
  }
  expect(mail.Attachments).toHaveLength(2)
  for (const { ContentType } of mail.Attachments!) expect(ContentType).toMatch(/^image\//)
  await expectRecord(nursery, ['posts', post.id], { state: 'Planned', published_on: null })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-041 */
async function expectRemindedOnce(nursery: Nursery): Promise<void> {
  const post = await plannedPost(nursery, at(TOMORROW, '09:00'))
  await reminder(post.title)
  const next = await plannedPost(nursery, at(TOMORROW, '09:30'))
  await reminder(next.title)
  expect(await remindersOf(post.title)).toHaveLength(1)
  await change(nursery, ['posts', post.id], { planned_for: at(TOMORROW, '15:00') })
  await reminder(post.title, 2)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-042 */
async function expectNothingElseReminded(nursery: Nursery): Promise<void> {
  const held = await newPost(nursery, { planned_for: at(TOMORROW, '10:00'), state: 'On hold' })
  const out = await plannedPost(nursery, at(TODAY, '09:00'))
  await press(nursery, ['versions', out.versions[0]!], 'out')
  const far = await plannedPost(nursery, at('2027-03-20', '00:10'))
  const due = await plannedPost(nursery, at(TOMORROW, '23:50'))
  await reminder(due.title)
  for (const { title } of [held, out, far]) expect(await remindersOf(title)).toEqual([])
}

/** APP-TEMPLATE-SOCIAL-MEDIA-043 */
async function expectMorningReminder(nursery: Nursery): Promise<void> {
  const after = await plannedPost(nursery, at(TOMORROW, '10:00'))
  const today = await plannedPost(nursery, at(TODAY, '10:00'))
  await reminder(today.title)
  expect(await remindersOf(after.title)).toEqual([])
}

/** APP-TEMPLATE-SOCIAL-MEDIA-044 */
async function expectWithoutMailbox(nursery: Nursery, page: Page): Promise<void> {
  const { title } = await plannedPost(nursery, at(TODAY, '19:00'))
  await openPage(page, nursery, '/')
  await expect(listUnder(page, 'Today').filter({ hasText: title })).toHaveCount(1)
  await expect(page.getByText(/reminders? .*mailbox/i)).toBeVisible()
}

eachDialect('US-TEMPLATE-SOCIAL-MEDIA-009: Be reminded the evening before', (engine) => {
  const mailbox = {
    demo: false,
    engine,
    quickReminder: true,
    env: mailpit.getSmtpEnv('ines.corbray@marrowfern.example', { fromName: 'Marrowfern Nursery' }),
  }

  test.describe('US-TEMPLATE-SOCIAL-MEDIA-009: in the evening', () => {
    const nursery = useNursery({ ...mailbox, now: at(TODAY, '18:20') })

    test(
      'APP-TEMPLATE-SOCIAL-MEDIA-040: the evening before, she receives what goes out tomorrow, with the words of each network and the pictures',
      { tag: ['@spec', '@domain:templates'] },
      async () => {
        // GIVEN: a post planned for tomorrow on two networks, one with words of its own, with two pictures
        // WHEN: it is twenty past six in the evening
        // THEN: Ines has one email with both texts, the address of each page and the two pictures, and the post is still planned
        await expectEveningReminder(nursery())
      }
    )

    test(
      'APP-TEMPLATE-SOCIAL-MEDIA-041: a post is reminded once, and once more when it is moved',
      { tag: ['@spec', '@domain:templates'] },
      async () => {
        // GIVEN: a post planned for tomorrow morning, already reminded
        // WHEN: the reminder looks again, then Ines moves the post to the afternoon
        // THEN: there is one email, then a second one
        await expectRemindedOnce(nursery())
      }
    )

    test(
      'APP-TEMPLATE-SOCIAL-MEDIA-042: nothing is said of a post on hold, already out, or further away than tomorrow',
      { tag: ['@spec', '@domain:templates'] },
      async () => {
        // GIVEN: three such posts, and one planned for tomorrow
        // WHEN: the reminder leaves for the last
        // THEN: it left for none of the three
        await expectNothingElseReminded(nursery())
      }
    )
  })

  test.describe('US-TEMPLATE-SOCIAL-MEDIA-009: in the morning, after a night asleep', () => {
    const awake = useNursery({ ...mailbox, now: at(TODAY, '06:45') })

    test(
      'APP-TEMPLATE-SOCIAL-MEDIA-043: a computer that slept through the evening says in the morning what goes out that day',
      { tag: ['@spec', '@domain:templates'] },
      async () => {
        // GIVEN: an app that starts at a quarter to seven, with a post planned for that day and one for the day after
        // WHEN: the reminder looks
        // THEN: it leaves for the first, and not yet for the second
        await expectMorningReminder(awake())
      }
    )
  })

  test.describe('US-TEMPLATE-SOCIAL-MEDIA-009: with no address to send from', () => {
    const plain = useNursery({ demo: false, engine })

    test(
      'APP-TEMPLATE-SOCIAL-MEDIA-044: without an address to send from, the app says that no email will come, and To publish still holds everything',
      { tag: ['@spec', '@domain:templates'] },
      async ({ page }) => {
        // GIVEN: an app with no mailbox, and a post planned for today
        // WHEN: Ines opens To publish
        // THEN: the post is there, and the page says that reminders need a mailbox
        await expectWithoutMailbox(plain(), page)
      }
    )
  })

  test.describe('US-TEMPLATE-SOCIAL-MEDIA-009: the whole evening, then the morning', () => {
    const nursery = useNursery({ ...mailbox, now: at(TODAY, '18:20') })
    const awake = useNursery({ ...mailbox, now: at(TODAY, '06:45') })
    const plain = useNursery({ demo: false, engine })

    test(
      'APP-TEMPLATE-SOCIAL-MEDIA-BE-REMINDED-THE-EVENING-BEFORE-REGRESSION: Be reminded the evening before',
      { tag: ['@regression', '@domain:templates'] },
      async ({ page }) => {
        test.setTimeout(300_000)

        await test.step('APP-TEMPLATE-SOCIAL-MEDIA-040: the evening before, she receives what goes out tomorrow, with the words of each network and the pictures', async () => {
          await expectEveningReminder(nursery())
        })

        await test.step('APP-TEMPLATE-SOCIAL-MEDIA-041: a post is reminded once, and once more when it is moved', async () => {
          await expectRemindedOnce(nursery())
        })

        await test.step('APP-TEMPLATE-SOCIAL-MEDIA-042: nothing is said of a post on hold, already out, or further away than tomorrow', async () => {
          await expectNothingElseReminded(nursery())
        })

        await test.step('APP-TEMPLATE-SOCIAL-MEDIA-043: a computer that slept through the evening says in the morning what goes out that day', async () => {
          await expectMorningReminder(awake())
        })

        await test.step('APP-TEMPLATE-SOCIAL-MEDIA-044: without an address to send from, the app says that no email will come, and To publish still holds everything', async () => {
          await expectWithoutMailbox(plain(), page)
        })
      }
    )
  })
})
