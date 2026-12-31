/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  countSubmissionsByFormName,
  expect,
  getLatestSubmissionByFormName,
  test,
} from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for a Form's First Question Drawn Inside an Email
 *
 * User Story: US-FORMS-QUESTION-IN-EMAIL
 * Source: src/domain/models/app/forms/email-question.ts
 *
 * A form opts in with `emailQuestion: { enabled: true }`, and an email step
 * draws its first question with `{{{formQuestion "<form>"}}}`: one link per
 * answer, `/forms/<form>?first-answer=<value>`. Opening a link writes nothing,
 * so a mail scanner that follows every link records no answer; the respondent
 * sends the form from the page the link opens.
 */

test.use({ serverMode: 'inprocess' })

/** A parcel shop's NPS survey after a delivery, a Thursday-or-Friday poll, and a plain feedback form. */
const shopApp = (
  options: {
    readonly firstQuestion?: 'scale' | 'text'
    readonly signedIn?: boolean
    readonly closed?: boolean
  } = {}
) => ({
  name: 'colis-express',
  ...(options.signedIn === true
    ? { auth: { strategies: [{ type: 'emailAndPassword' as const }] } }
    : {}),
  tables: [
    {
      id: 1,
      name: 'nps_answers',
      fields: [
        { id: 1, name: 'score', type: 'integer' as const },
        { id: 2, name: 'comment', type: 'long-text' as const },
      ],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
    {
      id: 2,
      name: 'poll_votes',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'nps-survey',
      title: 'How was your delivery?',
      layout: 'multi-step' as const,
      submitTo: { table: 'nps_answers' },
      emailQuestion: { enabled: true },
      ...(options.signedIn === true
        ? { access: { require: 'authenticated' as const, redirectTo: '/sign-in' } }
        : {}),
      ...(options.closed === true ? { availability: { closesAt: '2020-01-01T00:00:00Z' } } : {}),
      steps: [
        {
          id: 'score',
          title: 'Your score',
          fields: [options.firstQuestion === 'text' ? 'comment' : 'score'],
        },
        {
          id: 'comment',
          title: 'Tell us more',
          fields: [options.firstQuestion === 'text' ? 'score' : 'comment'],
        },
      ],
      fields:
        options.firstQuestion === 'text'
          ? [
              {
                kind: 'table-field' as const,
                column: 'comment',
                label: 'What should we do better?',
              },
              {
                kind: 'table-field' as const,
                column: 'score',
                label: 'How likely are you to recommend us?',
                scale: { preset: 'nps' as const },
              },
            ]
          : [
              {
                kind: 'table-field' as const,
                column: 'score',
                label: 'How likely are you to recommend us?',
                scale: { preset: 'nps' as const },
                required: true,
              },
              {
                kind: 'table-field' as const,
                column: 'comment',
                label: 'What should we do better?',
              },
            ],
    },
    {
      id: 2,
      name: 'pickup-day',
      title: 'Which day suits you?',
      submitTo: { table: 'poll_votes' },
      emailQuestion: { enabled: true },
      display: { submitLabel: 'Send my answer' },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'slot',
          label: 'Which day should we collect your parcel?',
          inputType: 'radio' as const,
          required: true,
          options: [
            { value: 'thursday', label: 'Thursday' },
            { value: 'friday', label: 'Friday' },
          ],
        },
      ],
    },
    {
      id: 3,
      name: 'plain-feedback',
      title: 'Feedback',
      layout: 'multi-step' as const,
      submitTo: { table: 'nps_answers' },
      steps: [
        { id: 'score', fields: ['score'] },
        { id: 'comment', fields: ['comment'] },
      ],
      fields: [
        {
          kind: 'table-field' as const,
          column: 'score',
          label: 'How likely are you to recommend us?',
          scale: { preset: 'nps' as const },
        },
        { kind: 'table-field' as const, column: 'comment', label: 'What should we do better?' },
      ],
    },
  ],
  automations: [
    {
      name: 'mail-nps',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'mailSurvey',
          type: 'email' as const,
          operator: 'send' as const,
          props: {
            to: '{{trigger.data.email}}',
            subject: 'How was your delivery?',
            body: '<p>Thanks for your order.</p>{{{formQuestion "nps-survey"}}}',
          },
        },
      ],
    },
    {
      name: 'mail-plain',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'mailPlain',
          type: 'email' as const,
          operator: 'send' as const,
          props: {
            to: '{{trigger.data.email}}',
            subject: 'Tell us what you think',
            body: '<p>Thanks.</p>{{{formQuestion "plain-feedback"}}}',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Sign in' }],
    },
  ],
})

/** Ask the shop to mail its survey to one customer, and wait for the message. */
async function mailSurvey(
  request: APIRequestContext,
  mailpit: MailpitHelper,
  localPart: string
): Promise<{ readonly html: string; readonly text: string }> {
  const address = mailpit.email(localPart)
  const fired = await request.post('/api/automations/mail-nps/webhook', {
    data: { email: address },
  })
  expect(fired.ok()).toBe(true)
  const mail = await mailpit.waitForEmail(
    (email) => email.To.some((to) => to.Address === address),
    {
      timeout: 20_000,
    }
  )
  return { html: mail.HTML, text: mail.Text }
}

/** The answer links of a mailed question, by the text each link shows. */
function answerLinks(html: string): ReadonlyMap<string, string> {
  const links = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((match) => ({
      href: (match[1] ?? '').replaceAll('&amp;', '&'),
      label: (match[2] ?? '').replace(/<[^>]+>/g, '').trim(),
    }))
    .filter((link) => link.href.includes('first-answer='))
  return new Map(links.map((link) => [link.label, link.href]))
}

test.describe("US-FORMS-QUESTION-IN-EMAIL: a form's first question drawn inside an email", () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-001: an email step with formQuestion mails the first question with one absolute link per answer, named by its label, and the plain-text part lists each answer with its address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, mailpit }) => {
      // GIVEN: The shop's NPS survey, opted in to be drawn in an email
      const { url } = await startServerWithSchema(shopApp())

      // WHEN: The shop mails it to a customer after a delivery
      const mail = await mailSurvey(request, mailpit, 'nps-camille')

      // THEN: The message asks the first question, with one link per score, 0 to 10
      expect(mail.html).toContain('How likely are you to recommend us?')
      expect(mail.html).not.toContain('formQuestion')
      const links = answerLinks(mail.html)
      expect([...links.keys()]).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])

      // THEN: Each link is an absolute address of the form with its answer
      for (const [label, href] of links) {
        expect(href).toBe(`${url}/forms/nps-survey?first-answer=${label}`)
      }

      // THEN: The plain-text part lists each answer with its address
      expect(mail.text).toContain(`9: ${url}/forms/nps-survey?first-answer=9`)
      expect(mail.text).toContain(`0: ${url}/forms/nps-survey?first-answer=0`)
    }
  )

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-002: opening an answer link stores nothing; the multi-step form opens on its second question with the answer kept and a status saying so, and sending files both answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, mailpit, executeQuery }) => {
      // GIVEN: A customer's survey email
      await startServerWithSchema(shopApp())
      const nine = answerLinks((await mailSurvey(request, mailpit, 'nps-camille')).html).get('9')
      expect(nine).toBeDefined()

      // WHEN: A mail scanner follows every link, and nothing more
      for (const href of answerLinks(
        (await mailSurvey(request, mailpit, 'nps-scanner')).html
      ).values()) {
        expect((await request.get(href)).status()).toBe(200)
      }

      // THEN: Nothing was stored
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM nps_answers`)).count).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'nps-survey')).toBe(0)

      // WHEN: Camille clicks 9 in her email
      await page.goto(nine ?? '/')

      // THEN: The form opens on its second question, says her answer was kept, and focuses it
      await expect(
        page.getByRole('status').filter({ hasText: 'Your answer “9” was kept.' })
      ).toBeVisible()
      const comment = page.getByLabel('What should we do better?')
      await expect(comment).toBeVisible()
      await expect(comment).toBeFocused()

      // WHEN: She adds a comment and sends the form
      await comment.fill('The parcel came a day early, thank you.')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: Both answers are filed
      await expect
        .poll(
          async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM nps_answers`)).count
        )
        .toBe(1)
      const row = await executeQuery(`SELECT score, comment FROM nps_answers`)
      expect(Number(row.score)).toBe(9)
      expect(row.comment).toBe('The parcel came a day early, thank you.')
    }
  )

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-003: a one-question poll opened from its link shows the answer selected and Send my answer, and stores nothing until it is pressed; in French it says « vous »',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The shop's one-question pickup poll
      await startServerWithSchema(shopApp())

      // WHEN: A customer opens the Thursday link of the poll
      await page.goto('/forms/pickup-day?first-answer=thursday')

      // THEN: Thursday is selected, a status asks her to check it, and nothing is stored yet
      await expect(page.getByRole('radio', { name: 'Thursday' })).toBeChecked()
      await expect(
        page.getByRole('status').filter({ hasText: 'Check your answer, then send it.' })
      ).toBeVisible()
      expect(await countSubmissionsByFormName(executeQuery, 'pickup-day')).toBe(0)

      // WHEN: She presses Send my answer
      await page.getByRole('button', { name: 'Send my answer' }).click()

      // THEN: Her vote is filed
      await expect.poll(async () => countSubmissionsByFormName(executeQuery, 'pickup-day')).toBe(1)
      expect(
        JSON.stringify(await getLatestSubmissionByFormName(executeQuery, 'pickup-day'))
      ).toContain('thursday')

      // WHEN: A French customer opens the Friday link
      await page.goto('/forms/pickup-day?first-answer=friday&lang=fr')

      // THEN: The status speaks French in « vous »
      await expect(page.getByRole('radio', { name: 'Friday' })).toBeChecked()
      await expect(
        page.getByRole('status').filter({ hasText: 'Vérifiez votre réponse, puis envoyez-la.' })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-004: an answer the question does not offer, or a form that has not opted in, opens the form at its start, and the helper naming such a form fails the step and sends nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, mailpit, executeQuery }) => {
      // GIVEN: The survey, and a feedback form that has not opted in
      await startServerWithSchema(shopApp())

      for (const address of [
        '/forms/nps-survey?first-answer=42',
        '/forms/plain-feedback?first-answer=9',
      ]) {
        // WHEN: Someone opens a link with an answer the question does not offer, or on a form that has not opted in
        await page.goto(address)

        // THEN: The form opens at its first question, saying nothing of an answer
        await expect(page.getByText('How likely are you to recommend us?'), address).toBeVisible()
        await expect(page.getByLabel('What should we do better?'), address).toBeHidden()
        await expect(page.getByRole('status').filter({ hasText: /was kept/ }), address).toHaveCount(
          0
        )
      }

      // WHEN: The shop's other automation draws the feedback form, which has not opted in
      const address = mailpit.email('plain-camille')
      const fired = await request.post('/api/automations/mail-plain/webhook', {
        data: { email: address },
      })
      // A webhook whose run failed answers 500, the engine's contract for a failed run
      expect(fired.status()).toBe(500)

      // THEN: Its run fails naming the form, and no message is sent
      await expect
        .poll(async () =>
          String(
            (
              await executeQuery(
                `SELECT error FROM system.automation_runs WHERE status = 'failed' LIMIT 1`
              )
            ).error ?? ''
          )
        )
        .toContain('plain-feedback')
      const sent = await mailpit.getEmails()
      expect(sent.filter((email) => email.To.some((to) => to.Address === address))).toHaveLength(0)
    }
  )

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-005: emailQuestion on a form whose first question is a text field is refused when the config is read, naming the form and the field, while a scale validates',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The survey asking its open comment first, still opted in to be drawn in an email
      // WHEN: The config is read
      // THEN: It is refused, naming the form and the field
      await expect(startServerWithSchema(shopApp({ firstQuestion: 'text' }))).rejects.toThrow(
        /nps-survey[\s\S]*comment|comment[\s\S]*nps-survey/
      )

      // GIVEN (control): The survey asking its score first
      await startServerWithSchema(shopApp())

      // THEN: It boots and serves the survey
      expect((await request.get('/forms/nps-survey')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-006: on a form that asks for a sign-in, a link opened signed out leads to sign-in and back with the answer kept; a closed form opens its closed page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The survey for signed-in customers
      await startServerWithSchema(shopApp({ signedIn: true }))

      // WHEN: A signed-out customer opens the 8 link
      const signedOut = await request.get('/forms/nps-survey?first-answer=8', { maxRedirects: 0 })

      // THEN: She is sent to sign in, the link with its answer as the way back
      expect(signedOut.status()).toBe(302)
      expect(signedOut.headers()['location']).toBe(
        '/sign-in?redirect=%2Fforms%2Fnps-survey%3Ffirst-answer%3D8'
      )

      // WHEN: She signs in and follows the way back
      await createAuthenticatedUser({
        email: 'camille.durand@example.org',
        password: 'CamilleNps2026!',
        name: 'Camille Durand',
      })
      await page.goto('/forms/nps-survey?first-answer=8')

      // THEN: Her answer is kept
      await expect(
        page.getByRole('status').filter({ hasText: 'Your answer “8” was kept.' })
      ).toBeVisible()

      // GIVEN: The survey closed
      await startServerWithSchema(shopApp({ closed: true }), { freshDatabase: true })

      // WHEN: A customer opens a link from an old email
      await page.goto('/forms/nps-survey?first-answer=8')

      // THEN: The closed page is shown, with nothing kept
      await expect(page.locator('[data-form-closed]')).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: /was kept/ })).toHaveCount(0)
    }
  )

  // ============================================================================
  // @regression test
  // ============================================================================

  test(
    'APP-FORMS-QUESTION-IN-EMAIL-REGRESSION: a shop mails its NPS survey after a delivery, a customer clicks a score, adds a comment and sends, and a mail scanner opening every link records nothing',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      mailpit,
      executeQuery,
      createAuthenticatedUser,
    }) => {
      const { url } = await startServerWithSchema(shopApp())
      let nine = ''

      await test.step('APP-FORMS-QUESTION-IN-EMAIL-001: the email draws the question with one absolute link per answer', async () => {
        const mail = await mailSurvey(request, mailpit, 'reg-camille')
        const links = answerLinks(mail.html)
        expect([...links.keys()]).toHaveLength(11)
        nine = links.get('9') ?? ''
        expect(nine).toBe(`${url}/forms/nps-survey?first-answer=9`)
        expect(mail.text).toContain(`9: ${nine}`)
      })

      await test.step('APP-FORMS-QUESTION-IN-EMAIL-002: a link stores nothing and opens the second question with the answer kept', async () => {
        for (const href of answerLinks(
          (await mailSurvey(request, mailpit, 'reg-scanner')).html
        ).values()) {
          await request.get(href)
        }
        expect(await countSubmissionsByFormName(executeQuery, 'nps-survey')).toBe(0)
        await page.goto(nine)
        await expect(
          page.getByRole('status').filter({ hasText: 'Your answer “9” was kept.' })
        ).toBeVisible()
        await page.getByLabel('What should we do better?').fill('Early and well packed.')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect
          .poll(
            async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM nps_answers`)).count
          )
          .toBe(1)
      })

      await test.step('APP-FORMS-QUESTION-IN-EMAIL-003: the poll shows the answer selected and sends on Send my answer', async () => {
        await page.goto('/forms/pickup-day?first-answer=friday')
        await expect(page.getByRole('radio', { name: 'Friday' })).toBeChecked()
        expect(await countSubmissionsByFormName(executeQuery, 'pickup-day')).toBe(0)
        await page.getByRole('button', { name: 'Send my answer' }).click()
        await expect
          .poll(async () => countSubmissionsByFormName(executeQuery, 'pickup-day'))
          .toBe(1)
      })

      await test.step('APP-FORMS-QUESTION-IN-EMAIL-004: an answer not offered opens the form at its start', async () => {
        await page.goto('/forms/nps-survey?first-answer=42')
        await expect(page.getByLabel('What should we do better?')).toBeHidden()
        await expect(page.getByRole('status').filter({ hasText: /was kept/ })).toHaveCount(0)
      })

      await test.step('APP-FORMS-QUESTION-IN-EMAIL-005: a text first question is refused', async () => {
        await expect(startServerWithSchema(shopApp({ firstQuestion: 'text' }))).rejects.toThrow(
          /nps-survey[\s\S]*comment|comment[\s\S]*nps-survey/
        )
      })

      await test.step('APP-FORMS-QUESTION-IN-EMAIL-006: a signed-in survey keeps the answer through the sign-in', async () => {
        await startServerWithSchema(shopApp({ signedIn: true }), { freshDatabase: true })
        const signedOut = await request.get('/forms/nps-survey?first-answer=8', { maxRedirects: 0 })
        expect(signedOut.headers()['location']).toBe(
          '/sign-in?redirect=%2Fforms%2Fnps-survey%3Ffirst-answer%3D8'
        )
        await createAuthenticatedUser({
          email: 'reg.camille@example.org',
          password: 'CamilleNps2026!',
          name: 'Camille Durand',
        })
        await page.goto('/forms/nps-survey?first-answer=8')
        await expect(
          page.getByRole('status').filter({ hasText: 'Your answer “8” was kept.' })
        ).toBeVisible()
      })
    }
  )
})
