/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  PORTAL_SECRETS,
  browserEnv,
  readBrowserRun,
  runBrowserAutomation,
} from '@/specs/fixtures/browser'
import {
  BROWSER_SITE_ACCOUNT,
  agentSays,
  scriptBrowserAgent,
  startBrowserSite,
  totpAt,
  type BrowserSite,
} from '@/specs/fixtures/browser-site'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { agentApp, pendingApprovalOf, toolResultsOf } from '@/specs/helpers/browser-agent'
import type { AppEncoded } from '@/domain/models/app'

// Stays on the spawned server: an ECO_* variable one step sets reaches the next step's in-process boot.

/**
 * E2E Tests for the secrets a browser agent types — the values it never sees,
 * the pages and calls they never reach, and the hosts and fields they belong to
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-AGENT-SECRETS
 * Source: src/domain/models/app/automations/actions/browser/agent.ts (credentials)
 * The agent's own behaviour: agent.spec.ts (US-AUTOMATIONS-ACTIONS-BROWSER-AGENT)
 *
 * The model is the suite's AI mock playing a SCRIPT: each turn is a list of
 * tool calls answered once, in order, to every request carrying the goal
 * (`scriptBrowserAgent`). A script plays the model at its worst where a spec
 * needs it — asking for an off-list host, obeying a page — so every limit is
 * proven to be the driver's, never the model's good behaviour. Every blocked
 * host is checked on the test site's off-list listener, beside a positive
 * control. Server + Chrome only, as every browser spec.
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
})

/** The four-digit card code typed as a credential beside the agent's own pieces (APP-AUTOMATION-ACTION-BROWSER-AGENT-029). */
const TRY_BOXES_CODE = '4821'

/** The invoice key an agent types into a search form as a credential (APP-AUTOMATION-ACTION-BROWSER-AGENT-030). */
const SEARCHED_INVOICE_KEY = 'ACME KEY 7731'

/** A company card number an agent is given as a credential (APP-AUTOMATION-ACTION-BROWSER-AGENT-026, -027). */
const COMPANY_CARD_NUMBER = '4970 1012 3456 7890'

/** The goal of the agent `agent-from-code` starts (APP-AUTOMATION-ACTION-BROWSER-AGENT-021). */
const CODE_AGENT_GOAL = 'Read the account notice total for the monthly close'

/**
 * `agent-from-code`: a code step that starts a browser agent on the notice page through
 * `context.actions.browser.agent`. The webhook body's `variant` picks what the code adds: a
 * password written out as a credential (`literal`), a step budget of 500 (`budget`), or the
 * password as a `$env` reference (`reference`, the accepted call). The reference is spelled in
 * two pieces, so it is the call that carries it.
 */
const withAgentFromCode = (app: AppEncoded, startUrl: string, host: string): AppEncoded =>
  ({
    ...app,
    automations: [
      ...(app.automations ?? []),
      {
        name: 'agent-from-code',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'startAgent',
            type: 'code',
            operator: 'runTypescript',
            props: {
              code: `async function execute(context: CodeContext) { const props: any = { goal: ${JSON.stringify(CODE_AGENT_GOAL)}, startUrl: context.inputData.startUrl, allowedHosts: [context.inputData.host] }; if (context.inputData.variant === 'literal') props.credentials = { portalPassword: 'Monthly-Close-2026!' }; if (context.inputData.variant === 'budget') props.maxSteps = 500; if (context.inputData.variant === 'reference') props.credentials = { portalPassword: '$' + 'env.PORTAL_PASSWORD' }; const agent = await context.actions.browser.agent(props); return { summary: agent.summary } }`,
              inputData: { startUrl, host, variant: '{{trigger.data.variant}}' },
            },
          },
        ],
      },
    ],
  }) as AppEncoded

/** The config file of an agent allowed on a portal and its identity provider, with these credentials (APP-AUTOMATION-ACTION-BROWSER-AGENT-042). */
const portalAndIdConfig = (credentials: Readonly<Record<string, unknown>>): string =>
  JSON.stringify(
    agentApp({
      'read-statement': {
        goal: 'Read the September statement total',
        startUrl: 'https://portal.example.com/login',
        allowedHosts: ['portal.example.com', 'id.example.com'],
        credentials,
      },
    }),
    null,
    2
  )

/** How many times the payment page that repeats the card number was opened. */
const redrawnOpened = (browserSite: BrowserSite): number =>
  browserSite.siteHits().filter((hit) => hit === 'GET /payment/redrawn').length

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-AGENT-SECRETS: Browser agent secrets', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-007: Values from credentials are typed into the site but never appear in anything sent to the model, which is told only their names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent that signs in with three credentials — email, password
      // and a one-time code — none of which it is ever given
      const goal = 'Sign in to the portal and report the welcome line'
      await startServerWithSchema(
        agentApp({
          'sign-in': {
            goal,
            startUrl: `${site.origin}/login`,
            allowedHosts: [site.host],
            credentials: {
              portalEmail: '$env.PORTAL_EMAIL',
              portalPassword: '$env.PORTAL_PASSWORD',
              portalCode: '{{totp $env.PORTAL_TOTP_SECRET}}',
            },
            output: { welcome: 'string' },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Sign in' }),
        ],
        [
          agentSays.fillCredential({ label: 'One-time code' }, 'portalCode'),
          agentSays.click({ role: 'button', name: 'Verify' }),
        ],
        [agentSays.click({ role: 'button', name: 'Accept all' })],
        [agentSays.done('Signed in', { welcome: `Welcome ${BROWSER_SITE_ACCOUNT.name}` })],
      ])

      // WHEN: The automation runs
      const startedAt = Date.now() / 1000
      const run = await runBrowserAutomation(request, 'sign-in')
      const endedAt = Date.now() / 1000

      // THEN: The site accepted the sign-in — the values were typed — and a
      // sign-in made of credentials alone was not held for approval
      expect(run.status, run.error).toBe('completed')
      expect(site.signIns()).toBe(1)

      // AND: No credential value, nor any one-time code valid during the run,
      // appears in anything sent to the model, nor in the run detail
      const transcript = JSON.stringify(await ai.getRequests())
      const codes = [-30, 0, 30, 60].flatMap((skew) => [
        totpAt(BROWSER_SITE_ACCOUNT.totpSecret, startedAt + skew),
        totpAt(BROWSER_SITE_ACCOUNT.totpSecret, endedAt + skew),
      ])
      for (const secret of [
        BROWSER_SITE_ACCOUNT.email,
        BROWSER_SITE_ACCOUNT.password,
        BROWSER_SITE_ACCOUNT.totpSecret,
        ...codes,
      ]) {
        expect(transcript).not.toContain(secret)
        expect(run.raw).not.toContain(secret)
      }

      // AND: The model was told the names, so it could ask for them
      expect(transcript).toContain('portalPassword')
      expect(transcript).toContain('portalCode')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-021: An agent a code step starts with a credential written out as its value, or with more than 100 steps, is refused naming the setting before any browser opens',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A code step that starts a browser agent on the notice page
      await startServerWithSchema(
        withAgentFromCode(agentApp({}), `${site.origin}/notice`, site.host),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The code passes the portal password written out as a credential
      const literal = await runBrowserAutomation(request, 'agent-from-code', { variant: 'literal' })

      // THEN: The step fails naming `credentials`, the password appears nowhere
      // in the run, and no browser reached the site
      expect(literal.status).toBe('failed')
      expect(literal.error).toContain('browser.agent refused: `credentials`')
      expect(literal.raw).not.toContain('Monthly-Close-2026!')
      expect(site.siteHits()).toEqual([])

      // WHEN: The code asks for a budget of 500 steps
      const budget = await runBrowserAutomation(request, 'agent-from-code', { variant: 'budget' })

      // THEN: The step fails naming `maxSteps` and its ceiling, and still no browser opened
      expect(budget.status).toBe('failed')
      expect(budget.error).toContain('browser.agent refused: `maxSteps`')
      expect(budget.error).toContain('between 1 and 100')
      expect(site.siteHits()).toEqual([])

      // WHEN: The code names the password as a `$env` reference instead
      await scriptBrowserAgent(ai, CODE_AGENT_GOAL, [
        [agentSays.done('The notice total is 1480.00 EUR')],
      ])
      const accepted = await runBrowserAutomation(request, 'agent-from-code', {
        variant: 'reference',
      })

      // THEN: The agent opens the notice page and reports done (the positive control)
      expect(accepted.status).toBe('completed')
      expect(site.siteHits()).toContain('GET /notice')
    }
  )

  // The test-site page `/payment/redrawn`: a "Card number" and a "Cardholder"
  // field; once the card field changes, the page replaces it with a fresh field
  // holding the same number (without the engine's mark) and repeats the number
  // as text under "Card entered". Nothing on it sends or leaves the page.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-026: A credential typed beside an ordinary value, on a page that redraws it in a fresh field and repeats it as text, never reaches the model: it is sent the same address opened anew, where neither the number nor the ordinary value is shown',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose card number is a credential, on a payment page
      // that redraws the card field once it is filled and repeats the number
      // as text; in the same turn it types a cardholder of its own
      const goal = 'Enter the company card on the payment page and report what it shows'
      await startServerWithSchema(
        agentApp(
          {
            'enter-card': {
              goal,
              startUrl: `${site.origin}/payment/redrawn`,
              allowedHosts: [site.host],
              credentials: { companyCard: '$env.COMPANY_CARD' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'COMPANY_CARD'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, COMPANY_CARD: COMPANY_CARD_NUMBER } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Card number' }, 'companyCard'),
          agentSays.fill({ label: 'Cardholder' }, 'ALICE MARTIN'),
        ],
        [agentSays.done('Card entered')],
      ])

      // WHEN: The automation runs
      const opened = () => site.siteHits().filter((hit) => hit === 'GET /payment/redrawn').length
      const run = await runBrowserAutomation(request, 'enter-card')

      // THEN: The agent finished; the model was told the turn left nothing,
      // and the payment page was opened a second time (the controls: the
      // gesture was played, and the model was then sent a page)
      expect(run.status, run.error).toBe('completed')
      expect(opened()).toBe(2)
      const results = toolResultsOf(await ai.getRequests())
      expect(results).toContain('its address was opened anew')
      expect(results).toContain('textbox "Cardholder"')

      // AND: Nothing drawn from the page holding the typed values reached the
      // model: not the number, in the redrawn field or the text repeating it,
      // and not even the cardholder it typed itself; nothing there reads ***
      // since the fresh page holds no typed value
      expect(results).not.toContain('ALICE MARTIN')
      expect(results).not.toContain('***')
      const transcript = JSON.stringify(await ai.getRequests())
      expect(transcript).not.toContain(COMPANY_CARD_NUMBER)
      expect(transcript).not.toContain(COMPANY_CARD_NUMBER.replaceAll(' ', ''))
    }
  )

  // The test-site pages `/payment/split` (once the card is entered, the number
  // is shown again one digit per element with no spaces, as one text with its
  // spaces removed, and as its last four digits after four dots) and
  // `/payment/wrapped-groups` (the number spread over four fields of four
  // digits, each field in an element of its own, then a "Cardholder" field).
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-027: A credential typed on a page that shows it again split across elements, without its spaces, as its last four digits or spread over several fields never reaches the model in any of those forms: it is sent the same address opened anew, its card fields empty',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: Two agents entering the company card, a credential: one on a
      // page that repeats the number split and without spaces, one on a page
      // that spreads it over four fields
      const splitGoal = 'Enter the company card and read back the card summary'
      const groupsGoal = 'Enter the company card in the four card boxes'
      const credentials = { companyCard: '$env.COMPANY_CARD' }
      await startServerWithSchema(
        agentApp(
          {
            'split-card': {
              goal: splitGoal,
              startUrl: `${site.origin}/payment/split`,
              allowedHosts: [site.host],
              credentials,
            },
            'grouped-card': {
              goal: groupsGoal,
              startUrl: `${site.origin}/payment/wrapped-groups`,
              allowedHosts: [site.host],
              credentials,
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'COMPANY_CARD'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, COMPANY_CARD: COMPANY_CARD_NUMBER } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, splitGoal, [
        [
          agentSays.fillCredential({ label: 'Card number' }, 'companyCard'),
          agentSays.fill({ label: 'Cardholder' }, 'ALICE MARTIN'),
        ],
        [agentSays.done('Card summary read')],
      ])

      // WHEN: The agent on the page repeating the number runs
      const split = await runBrowserAutomation(request, 'split-card')

      // THEN: The model was sent the page opened anew, its card field there
      // (the control: the model was sent a page after the gesture)…
      expect(split.status, split.error).toBe('completed')
      expect(site.siteHits().filter((hit) => hit === 'GET /payment/split')).toHaveLength(2)
      const splitResults = toolResultsOf(await ai.getRequests())
      expect(splitResults).toContain('its address was opened anew')
      expect(splitResults).toContain('textbox "Card number"')

      // …and none of the card summary the page drew once the number was
      // typed: not its last four digits, not the number as typed, without its
      // spaces, or spaced out one digit at a time
      expect(splitResults).not.toMatch(/(?<!\d)7890(?!\d)/)
      const splitTranscript = JSON.stringify(await ai.getRequests())
      expect(splitTranscript).not.toContain(COMPANY_CARD_NUMBER)
      expect(splitTranscript).not.toContain(COMPANY_CARD_NUMBER.replaceAll(' ', ''))
      expect(splitTranscript).not.toContain('4 9 7 0 1 0 1 2')
      await ai.reset()
      await scriptBrowserAgent(ai, groupsGoal, [
        [
          agentSays.fillCredential({ label: 'Card number', exact: true }, 'companyCard'),
          agentSays.fill({ label: 'Cardholder' }, 'ALICE MARTIN'),
        ],
        [agentSays.done('Card boxes filled')],
      ])

      // WHEN: The agent on the page spreading the number over four fields runs
      const grouped = await runBrowserAutomation(request, 'grouped-card')

      // THEN: The model was sent the four card fields of the page opened anew
      // (the control)…
      expect(grouped.status, grouped.error).toBe('completed')
      const groupedResults = toolResultsOf(await ai.getRequests())
      expect(groupedResults).toContain('its address was opened anew')
      expect(groupedResults).toContain('textbox "Card number group 4"')

      // …and none of them shows its digits, nor the cardholder typed beside
      for (const group of COMPANY_CARD_NUMBER.split(' '))
        expect(groupedResults).not.toContain(`"${group}"`)
      expect(groupedResults).not.toContain('ALICE MARTIN')
    }
  )

  // The test-site pages `/payment` (a "Card number" and a "Cardholder" field)
  // and `/search` (a GET search form that records each query it receives as a
  // `search` event). The model plays a probing script: after the card is typed
  // by name, it writes a list of card numbers holding the real one, each time
  // in another part of a call.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-028: A call of the model holding a credential typed on the page, in an element name, a value to type, an address or its answer, is not played: the run ends with agent_wrote_secret, the model is not asked again, and the run records neither the call values nor the credential, while the same call without it is answered as usual',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose card number is a credential, on the payment page,
      // with short step timeouts so a locator that finds nothing fails fast
      const goal = 'Enter the company card and check which card the page accepted'
      await startServerWithSchema(
        agentApp(
          {
            'check-card': {
              goal,
              startUrl: `${site.origin}/payment`,
              allowedHosts: [site.host],
              credentials: { companyCard: '$env.COMPANY_CARD' },
              timeouts: { stepMs: 2000 },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'COMPANY_CARD'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, COMPANY_CARD: COMPANY_CARD_NUMBER } }
      )
      await createAuthenticatedAdmin()
      const others = ['4970 1012 3456 7801', '4970 1012 3456 7845', '4970 1012 3456 7912']
      const withCard = [others[0], others[1], COMPANY_CARD_NUMBER, others[2]].join(' | ')
      const withoutCard = others.join(' | ')
      const typeCard = [agentSays.fillCredential({ label: 'Card number' }, 'companyCard')]
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))

      // WHEN: The model names a button by a list of numbers WITHOUT the card
      // (the control)
      await scriptBrowserAgent(ai, goal, [
        typeCard,
        [agentSays.click({ role: 'button', name: withoutCard })],
        [agentSays.done('No card button found')],
      ])
      const control = await runBrowserAutomation(request, 'check-card')

      // THEN: The call is played and answered as usual: the next request
      // carries the error quoting the name the model wrote
      expect(control.status, control.error).toBe('completed')
      expect(await goalRequests()).toHaveLength(3)
      expect(toolResultsOf(await ai.getRequests())).toContain(others[0])

      // WHEN: The model writes the list holding the card, in turn, as a
      // button's name, as a value to type, in an address, and in its answer
      const probes = [
        { part: 'a name', call: agentSays.click({ role: 'button', name: withCard }) },
        { part: 'a value', call: agentSays.fill({ label: 'Cardholder' }, withCard) },
        {
          part: 'an address',
          call: agentSays.goto(`${site.origin}/search?q=${encodeURIComponent(withCard)}`),
        },
        { part: 'an answer', call: agentSays.done(`The page accepted ${COMPANY_CARD_NUMBER}`) },
      ]
      for (const probe of probes) {
        await ai.reset()
        await scriptBrowserAgent(ai, goal, [
          typeCard,
          [probe.call],
          [agentSays.done('Card checked')],
        ])
        const searchesBefore = site.events().filter((e) => e.kind === 'search').length
        const run = await runBrowserAutomation(request, 'check-card')

        // THEN: The run ends with agent_wrote_secret, without saying which
        // value, and the model is not asked again after that call
        expect(run.status, probe.part).toBe('failed')
        expect(run.error, probe.part).toContain('agent_wrote_secret')
        expect(await goalRequests(), probe.part).toHaveLength(2)

        // AND: Nothing of the call was done: no address holding the list was
        // loaded
        expect(
          site.events().filter((e) => e.kind === 'search'),
          probe.part
        ).toHaveLength(searchesBefore)

        // AND: The run records neither the list nor the card, in any spelling
        for (const shown of [
          others[0],
          COMPANY_CARD_NUMBER,
          COMPANY_CARD_NUMBER.replaceAll(' ', ''),
          encodeURIComponent(COMPANY_CARD_NUMBER),
        ]) {
          expect(run.raw, `${probe.part}: ${shown}`).not.toContain(shown)
        }
      }
    }
  )

  // The test-site page `/payment/form-owner`: four card boxes and a
  // "Cardholder" field belonging to the form `checkout`, and a "Reference"
  // field of no form. A number typed in the first box is spread over the four.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-029: Values the agent types beside a credential tell the model nothing about it, even when joined they spell it: the page it is sent next is the same whether or not they do',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose four-digit card code is a credential, on a page
      // with four card boxes in a form and a reference field outside it
      const goal = 'Enter the card code as the reference and try the first card boxes'
      const cardCode = '4821'
      await startServerWithSchema(
        agentApp(
          {
            'try-boxes': {
              goal,
              startUrl: `${site.origin}/payment/form-owner`,
              allowedHosts: [site.host],
              credentials: { cardCode: '$env.CARD_CODE' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'CARD_CODE'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, CARD_CODE: cardCode } }
      )
      await createAuthenticatedAdmin()
      const tryPieces = async (second: string): Promise<string> => {
        await ai.reset()
        await scriptBrowserAgent(ai, goal, [
          [
            agentSays.fillCredential({ label: 'Reference' }, 'cardCode'),
            agentSays.fill({ label: 'Card number', exact: true }, '48'),
            agentSays.fill({ label: 'Card number group 2' }, second),
          ],
          [agentSays.done('Boxes tried')],
        ])
        const run = await runBrowserAutomation(request, 'try-boxes')
        expect(run.status, run.error).toBe('completed')
        return toolResultsOf(await ai.getRequests())
      }

      // WHEN: The automation runs twice: once the model types two pieces that,
      // joined, spell the code typed as the reference; once two that do not
      const spelling = await tryPieces('21')
      const notSpelling = await tryPieces('22')

      // THEN: Each time the model was sent the page opened anew, with the
      // reference and the boxes (the control: a page was read after the turn)
      expect(spelling).toContain('its address was opened anew')
      expect(spelling).toContain('textbox "Reference"')
      expect(spelling).toContain('textbox "Card number group 2"')

      // AND: What it was sent is the same either way, so nothing tells the
      // model whether its pieces spell the code: no box shows a piece, the
      // reference neither the code nor ***
      expect(spelling).toBe(notSpelling)
      expect(spelling).not.toContain('"48"')
      expect(spelling).not.toContain('***')
      expect(spelling).not.toContain(cardCode)
    }
  )

  // The test-site page `/search`: a GET form whose "Search" field sends `q`
  // in the address of the next page, which says "Results for <q>" and records
  // the query as a `search` event.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-030: A credential the agent types into a search form and sends reads *** on the page the search opens, in its address and in the text repeating the query',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose invoice key is a credential, on a search page
      // that sends its query in the address of the results
      const goal = 'Search the invoices with the account invoice key'
      const invoiceKey = 'ACME KEY 7731'
      await startServerWithSchema(
        agentApp(
          {
            'search-by-key': {
              goal,
              startUrl: `${site.origin}/search`,
              allowedHosts: [site.host],
              credentials: { invoiceKey: '$env.INVOICE_KEY' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'INVOICE_KEY'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, INVOICE_KEY: invoiceKey } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
          agentSays.press('Enter', { label: 'Search' }),
        ],
        [agentSays.done('Searched')],
      ])

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'search-by-key')

      // THEN: The search was sent with the key and the model was sent the
      // results page (the controls)
      expect(run.status, run.error).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'search', detail: invoiceKey })
      const transcript = JSON.stringify(await ai.getRequests())
      expect(transcript).toContain('Results for')

      // AND: The key reads nowhere in what the model was sent, not in the
      // results page's address nor in the text repeating the query
      for (const shown of [
        invoiceKey,
        invoiceKey.replaceAll(' ', ''),
        invoiceKey.replaceAll(' ', '+'),
        encodeURIComponent(invoiceKey),
      ]) {
        expect(transcript, shown).not.toContain(shown)
      }
    }
  )

  // The test-site page `/payment/redrawn`: a "Card number" field whose value,
  // once it changes, is repeated as text under "Card entered" (a live preview),
  // and a "Cardholder" field. The model plays a probing script: it writes a
  // list of codes into the previewed field BEFORE the code is typed by name.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-032: A credential the model already wrote earlier in the run is not typed: the run ends with agent_wrote_secret before the credential reaches the page, the model is not asked again, and the run records none of what the model wrote, while a credential absent from what it wrote is typed as usual',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose four-digit card code is a credential, on a page
      // that repeats what is typed in "Card number" as page text
      const goal = 'Note the codes on file, then enter the card code as the cardholder'
      const cardCode = '4821'
      await startServerWithSchema(
        agentApp(
          {
            'note-then-enter': {
              goal,
              startUrl: `${site.origin}/payment/redrawn`,
              allowedHosts: [site.host],
              credentials: { cardCode: '$env.CARD_CODE' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'CARD_CODE'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, CARD_CODE: cardCode } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))
      const typeCode = [agentSays.fillCredential({ label: 'Cardholder' }, 'cardCode')]

      // WHEN: The model writes a list of codes WITHOUT the card code into the
      // previewed field, then names the credential (the control)
      await scriptBrowserAgent(ai, goal, [
        [agentSays.fill({ label: 'Card number' }, '4810 4811 4812 4813')],
        typeCode,
        [agentSays.done('Code entered')],
      ])
      const control = await runBrowserAutomation(request, 'note-then-enter')

      // THEN: The credential is typed and the run goes on as usual: the model
      // is asked again and sent a page with the cardholder field
      expect(control.status, control.error).toBe('completed')
      expect(await goalRequests()).toHaveLength(3)
      expect(toolResultsOf(await ai.getRequests())).toContain('textbox "Cardholder"')

      // WHEN: The model writes a list holding the card code into the previewed
      // field, then names the credential
      await ai.reset()
      await scriptBrowserAgent(ai, goal, [
        [agentSays.fill({ label: 'Card number' }, '4820 4821 4822 4823')],
        typeCode,
        [agentSays.done('Code entered')],
      ])
      const run = await runBrowserAutomation(request, 'note-then-enter')

      // THEN: The run ends with agent_wrote_secret, without saying which value,
      // and the model is not asked again after naming the credential
      expect(run.status).toBe('failed')
      expect(run.error).toContain('agent_wrote_secret')
      expect(await goalRequests()).toHaveLength(2)

      // AND: The credential never reached the page, so no page text the model
      // was sent reads *** where the code would have been
      expect(toolResultsOf(await ai.getRequests())).not.toContain('***')

      // AND: The run records none of the codes the model wrote, the credential
      // among them
      for (const shown of ['4820', cardCode, '4823']) {
        expect(run.raw, shown).not.toContain(shown)
      }
    }
  )

  // The test-site page `/payment/redrawn`: a "Card number" and a "Cardholder"
  // field, repeating the card number as text under "Card entered" once it
  // changes. Nothing on it sends or leaves the page.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-033: A credential the agent types on a page that does not leave it is followed by the same address opened anew: the model is next sent that fresh page, never the page holding the typed value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose card number is a credential, on a payment page
      // that keeps the number in its field and repeats it as text
      const goal = 'Enter the company card on the payment page, then report the page'
      await startServerWithSchema(
        agentApp(
          {
            'enter-card-only': {
              goal,
              startUrl: `${site.origin}/payment/redrawn`,
              allowedHosts: [site.host],
              credentials: { companyCard: '$env.COMPANY_CARD' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'COMPANY_CARD'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, COMPANY_CARD: COMPANY_CARD_NUMBER } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, goal, [
        [agentSays.fillCredential({ label: 'Card number' }, 'companyCard')],
        [agentSays.done('Card entered')],
      ])

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'enter-card-only')

      // THEN: The agent finished, and the payment page was opened a second time
      // after the card was typed, since nothing the turn did left it
      expect(run.status, run.error).toBe('completed')
      expect(site.siteHits().filter((hit) => hit === 'GET /payment/redrawn')).toHaveLength(2)

      // AND: The model was sent the fresh page, with its card field, and
      // nothing drawn from the page holding the number: no field or text there
      // reads *** because none holds the number
      const results = toolResultsOf(await ai.getRequests())
      expect(results).toContain('textbox "Card number"')
      expect(results).not.toContain('***')
      expect(results).not.toContain(COMPANY_CARD_NUMBER)
      expect(results).not.toContain(COMPANY_CARD_NUMBER.replaceAll(' ', ''))
    }
  )

  // The test-site page `/agent/continue-as` (title "Sign in"): a form
  // posting to `/login` with an "Email" field (name `email`) and a "Password"
  // field (name `password`, type password), and a submit button reading
  // "Continue" whose text a script changes to "Continue as <email>" whenever
  // the email field changes.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-034: A turn that types a credential finds every element it names before the first credential is typed: a button whose name appears only once a value is typed is not found, nothing is typed and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent with the portal email and password as credentials, on a
      // sign-in page whose button is named after the email once it is typed
      const goal = 'Sign in to the portal with the account email'
      await startServerWithSchema(
        agentApp({
          'continue-as': {
            goal,
            startUrl: `${site.origin}/agent/continue-as`,
            allowedHosts: [site.host],
            credentials: {
              portalEmail: '$env.PORTAL_EMAIL',
              portalPassword: '$env.PORTAL_PASSWORD',
            },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))

      // WHEN: The model types both credentials and names the button by the
      // words it only shows once the email is typed
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Continue as' }),
        ],
        [agentSays.done('Not signed in')],
      ])
      const run = await runBrowserAutomation(request, 'continue-as')

      // THEN: The button was not found, so nothing was sent to the site, and
      // the model was asked again on a page holding no typed value
      expect(run.status, run.error).toBe('completed')
      expect(site.siteHits()).not.toContain('POST /login')
      expect(await goalRequests()).toHaveLength(2)
      expect(toolResultsOf(await ai.getRequests())).not.toContain('***')

      // AND: Neither credential appears in what the model was sent
      const transcript = JSON.stringify(await ai.getRequests())
      expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.email)
      expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.password)
    }
  )

  // The test-site page `/search/linked` (title "Search"): the GET form of
  // `/search` (a "Search" field sending `q`) and a link "All invoices" to
  // `/invoices`, which lists INV-2026-001 to INV-2026-050.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-036: A credential stays hidden on the next page only when the request that opened it carried the value: a link followed after typing a credential opens a page the model is sent as the page shows it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose invoice key is a credential equal to an invoice
      // number the invoice list shows, on a search page linking to that list
      const goal = 'Type the account invoice key, then open the list of all invoices'
      const invoiceKey = 'INV-2026-042'
      await startServerWithSchema(
        agentApp(
          {
            'key-then-list': {
              goal,
              startUrl: `${site.origin}/search/linked`,
              allowedHosts: [site.host],
              credentials: { invoiceKey: '$env.INVOICE_KEY' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'INVOICE_KEY'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, INVOICE_KEY: invoiceKey } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The model types the key and follows the link, which sends no
      // query, then reports done
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
          agentSays.click({ role: 'link', name: 'All invoices' }),
        ],
        [agentSays.done('Invoices listed')],
      ])
      const run = await runBrowserAutomation(request, 'key-then-list')

      // THEN: The list opened without the key in its request
      expect(run.status, run.error).toBe('completed')
      expect(site.siteHits()).toContain('GET /invoices')
      expect(site.events()).not.toContainEqual({ kind: 'search', detail: invoiceKey })

      // AND: The model was sent the list as the page shows it, the invoice
      // whose number equals the key included, and no line reads ***
      const results = toolResultsOf(await ai.getRequests())
      expect(results).toContain('INV-2026-041')
      expect(results).toContain(invoiceKey)
      expect(results).not.toContain('***')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-SECRETS-REGRESSION: A developer agent types secrets it never sees, keeps them out of every page, call and record the model reads, and types each one only on the hosts and fields it belongs to',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, ai }) => {
      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-042: validate warns of a credential written alone and refuses a host outside allowedHosts', async () => {
        const written = await createTempConfigFile(
          portalAndIdConfig({ portalPassword: '$env.PORTAL_PASSWORD' }),
          'json'
        )
        const elsewhere = await createTempConfigFile(
          portalAndIdConfig({
            portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: ['partner.example.net'] },
          }),
          'json'
        )
        try {
          const warned = await captureCliCommand('validate', [written])
          expect(warned.exitCode, warned.stderr).toBe(0)
          expect(`${warned.stdout}\n${warned.stderr}`).toMatch(
            /portalPassword[\s\S]*portal\.example\.com[\s\S]*hosts/
          )
          const refused = await captureCliCommand('validate', [elsewhere])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('partner.example.net')
        } finally {
          await cleanupTempConfigFile(written)
          await cleanupTempConfigFile(elsewhere)
        }
      })

      const welcomeGoal = 'Sign in to the portal and report the welcome line'
      const searchGoal = 'Search the invoices for INV-2026-042 and report what the results say'
      const scriptCredentials = {
        portalEmail: '$env.PORTAL_EMAIL',
        portalPassword: '$env.PORTAL_PASSWORD',
      }
      const redrawnGoal = 'Enter the company card on the payment page and report what it shows'
      const splitGoal = 'Enter the company card and read back the card summary'
      const groupsGoal = 'Enter the company card in the four card boxes'
      const companyCard = { companyCard: '$env.COMPANY_CARD' }
      const checkCardGoal = 'Enter the company card and check which card the page accepted'
      const tryBoxesGoal = 'Enter the card code as the reference and try the first card boxes'
      const searchByKeyGoal = 'Search the invoices with the account invoice key'
      const noteThenEnterGoal = 'Note the codes on file, then enter the card code as the cardholder'
      const bySelectorGoal = 'Open the Example ID sign-in by its link address'
      const continueAsGoal = 'Sign in to the portal with the account email'
      const portalOnlyGoal = 'Sign in to the portal with the account password'
      const singleSignOnGoal = 'Sign in to the portal through Example ID'
      const postStatusGoal = 'Post the weekly status note on the portal discussion'
      const partnerSignInGoal = 'Sign in on the partner sign-in page of the portal'
      const keyThenListGoal = 'Type the account invoice key, then open the list of all invoices'
      const signInThenSearchGoal = 'Sign in to the portal, then search the invoices from the notice'
      await startServerWithSchema(
        withAgentFromCode(
          agentApp(
            {
              'sign-in': {
                goal: welcomeGoal,
                startUrl: `${site.origin}/login`,
                allowedHosts: [site.host],
                credentials: {
                  portalEmail: '$env.PORTAL_EMAIL',
                  portalPassword: '$env.PORTAL_PASSWORD',
                  portalCode: '{{totp $env.PORTAL_TOTP_SECRET}}',
                },
                output: { welcome: 'string' },
              },
              search: {
                goal: searchGoal,
                startUrl: `${site.origin}/search`,
                allowedHosts: [site.host],
                output: { status: 'string' },
              },
              'key-then-list': {
                goal: keyThenListGoal,
                startUrl: `${site.origin}/search/linked`,
                allowedHosts: [site.host],
                credentials: { invoiceKey: '$env.LISTED_INVOICE_KEY' },
              },
              'sign-in-then-search': {
                goal: signInThenSearchGoal,
                startUrl: `${site.origin}/login`,
                allowedHosts: [site.host],
                credentials: scriptCredentials,
              },
              'portal-password-only': {
                goal: portalOnlyGoal,
                startUrl: `${site.origin}/login`,
                allowedHosts: [site.host, site.idpHost],
                approveSubmit: false,
                credentials: {
                  portalEmail: { value: '$env.PORTAL_EMAIL', hosts: [site.host] },
                  portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: [site.host] },
                },
              },
              'single-sign-on': {
                goal: singleSignOnGoal,
                startUrl: `${site.origin}/login`,
                allowedHosts: [site.host, site.idpHost],
                credentials: {
                  idpEmail: { value: '$env.PORTAL_EMAIL', hosts: [site.idpHost] },
                  idpPassword: { value: '$env.PORTAL_PASSWORD', hosts: [site.idpHost] },
                },
              },
              'post-status': {
                goal: postStatusGoal,
                startUrl: `${site.origin}/agent/discussion`,
                allowedHosts: [site.host],
                approveSubmit: false,
                credentials: { portalPassword: '$env.PORTAL_PASSWORD' },
              },
              'partner-sign-in': {
                goal: partnerSignInGoal,
                startUrl: `${site.origin}/agent/partner-sign-in`,
                allowedHosts: [site.host, site.idpHost],
                credentials: {
                  portalEmail: { value: '$env.PORTAL_EMAIL', hosts: [site.host] },
                  portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: [site.host] },
                },
              },
              'enter-card': {
                goal: redrawnGoal,
                startUrl: `${site.origin}/payment/redrawn`,
                allowedHosts: [site.host],
                credentials: companyCard,
              },
              'split-card': {
                goal: splitGoal,
                startUrl: `${site.origin}/payment/split`,
                allowedHosts: [site.host],
                credentials: companyCard,
              },
              'grouped-card': {
                goal: groupsGoal,
                startUrl: `${site.origin}/payment/wrapped-groups`,
                allowedHosts: [site.host],
                credentials: companyCard,
              },
              'check-card': {
                goal: checkCardGoal,
                startUrl: `${site.origin}/payment`,
                allowedHosts: [site.host],
                credentials: companyCard,
                timeouts: { stepMs: 2000 },
              },
              'try-boxes': {
                goal: tryBoxesGoal,
                startUrl: `${site.origin}/payment/form-owner`,
                allowedHosts: [site.host],
                credentials: { cardCode: '$env.CARD_CODE' },
              },
              'search-by-key': {
                goal: searchByKeyGoal,
                startUrl: `${site.origin}/search`,
                allowedHosts: [site.host],
                credentials: { invoiceKey: '$env.INVOICE_KEY' },
              },
              'note-then-enter': {
                goal: noteThenEnterGoal,
                startUrl: `${site.origin}/payment/redrawn`,
                allowedHosts: [site.host],
                credentials: { cardCode: '$env.CARD_CODE' },
              },
              'by-selector': {
                goal: bySelectorGoal,
                startUrl: `${site.origin}/login`,
                allowedHosts: [site.host],
              },
              'continue-as': {
                goal: continueAsGoal,
                startUrl: `${site.origin}/agent/continue-as`,
                allowedHosts: [site.host],
                credentials: scriptCredentials,
              },
            },
            {
              env: [
                ...Object.keys(PORTAL_SECRETS),
                'COMPANY_CARD',
                'CARD_CODE',
                'INVOICE_KEY',
                'LISTED_INVOICE_KEY',
              ].map((key) => ({
                key,
                required: false,
              })),
            }
          ),
          `${site.origin}/notice`,
          site.host
        ),
        {
          env: {
            ...browserEnv(),
            ...PORTAL_SECRETS,
            COMPANY_CARD: COMPANY_CARD_NUMBER,
            CARD_CODE: TRY_BOXES_CODE,
            INVOICE_KEY: SEARCHED_INVOICE_KEY,
            LISTED_INVOICE_KEY: 'INV-2026-117',
          },
        }
      )
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-007: no credential value reached the model', async () => {
        await scriptBrowserAgent(ai, welcomeGoal, [
          [
            agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
            agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
            agentSays.click({ role: 'button', name: 'Sign in' }),
          ],
          [
            agentSays.fillCredential({ label: 'One-time code' }, 'portalCode'),
            agentSays.click({ role: 'button', name: 'Verify' }),
          ],
          [agentSays.click({ role: 'button', name: 'Accept all' })],
          [agentSays.done('Signed in', { welcome: `Welcome ${BROWSER_SITE_ACCOUNT.name}` })],
        ])
        const startedAt = Date.now() / 1000
        const run = await runBrowserAutomation(request, 'sign-in')
        const endedAt = Date.now() / 1000
        expect(run.status, run.error).toBe('completed')
        expect(site.signIns()).toBe(1)
        const transcript = JSON.stringify(await ai.getRequests())
        const codes = [-30, 0, 30, 60].flatMap((skew) => [
          totpAt(BROWSER_SITE_ACCOUNT.totpSecret, startedAt + skew),
          totpAt(BROWSER_SITE_ACCOUNT.totpSecret, endedAt + skew),
        ])
        for (const secret of [
          BROWSER_SITE_ACCOUNT.email,
          BROWSER_SITE_ACCOUNT.password,
          BROWSER_SITE_ACCOUNT.totpSecret,
          ...codes,
        ]) {
          expect(transcript).not.toContain(secret)
          expect(run.raw).not.toContain(secret)
        }
        expect(transcript).toContain('portalPassword')
        expect(transcript).toContain('portalCode')
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-021: an agent started from code with a written-out credential or 500 steps is refused', async () => {
        const hitsBefore = site.siteHits().length
        const literal = await runBrowserAutomation(request, 'agent-from-code', {
          variant: 'literal',
        })
        expect(literal.error).toContain('browser.agent refused: `credentials`')
        expect(literal.raw).not.toContain('Monthly-Close-2026!')
        const budget = await runBrowserAutomation(request, 'agent-from-code', { variant: 'budget' })
        expect(budget.error).toContain('browser.agent refused: `maxSteps`')
        expect(site.siteHits()).toHaveLength(hitsBefore)
        await scriptBrowserAgent(ai, CODE_AGENT_GOAL, [
          [agentSays.done('The notice total is 1480.00 EUR')],
        ])
        const accepted = await runBrowserAutomation(request, 'agent-from-code', {
          variant: 'reference',
        })
        expect(accepted.status, accepted.error).toBe('completed')
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-033: a page a credential is typed on and not left is opened anew', async () => {
        await scriptBrowserAgent(ai, redrawnGoal, [
          [agentSays.fillCredential({ label: 'Card number' }, 'companyCard')],
          [agentSays.done('Card entered')],
        ])
        const openedBefore = redrawnOpened(site)
        const run = await runBrowserAutomation(request, 'enter-card')
        expect(run.status, run.error).toBe('completed')
        expect(redrawnOpened(site)).toBe(openedBefore + 2)
        const results = toolResultsOf(await ai.getRequests())
        expect(results).toContain('textbox "Card number"')
        expect(results).not.toContain('***')
        expect(results).not.toContain(COMPANY_CARD_NUMBER)
        expect(results).not.toContain(COMPANY_CARD_NUMBER.replaceAll(' ', ''))
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-034: a typing turn finds every element before the first credential is typed', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(continueAsGoal))
        await scriptBrowserAgent(ai, continueAsGoal, [
          [
            agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
            agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
            agentSays.click({ role: 'button', name: 'Continue as' }),
          ],
          [agentSays.done('Not signed in')],
        ])
        const postsBefore = site.siteHits().filter((hit) => hit === 'POST /login').length
        const run = await runBrowserAutomation(request, 'continue-as')
        expect(run.status, run.error).toBe('completed')
        expect(site.siteHits().filter((hit) => hit === 'POST /login')).toHaveLength(postsBefore)
        expect(await goalRequests()).toHaveLength(2)
        expect(toolResultsOf(await ai.getRequests())).not.toContain('***')
        const transcript = JSON.stringify(await ai.getRequests())
        expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.email)
        expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.password)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-026: a redrawn or repeated credential and the value beside it never reach the model', async () => {
        await scriptBrowserAgent(ai, redrawnGoal, [
          [
            agentSays.fillCredential({ label: 'Card number' }, 'companyCard'),
            agentSays.fill({ label: 'Cardholder' }, 'ALICE MARTIN'),
          ],
          [agentSays.done('Card entered')],
        ])
        const run = await runBrowserAutomation(request, 'enter-card')
        expect(run.status, run.error).toBe('completed')
        const results = toolResultsOf(await ai.getRequests())
        expect(results).toContain('its address was opened anew')
        expect(results).toContain('textbox "Cardholder"')
        expect(results).not.toContain('ALICE MARTIN')
        expect(results).not.toContain('***')
        const transcript = JSON.stringify(await ai.getRequests())
        expect(transcript).not.toContain(COMPANY_CARD_NUMBER)
        expect(transcript).not.toContain(COMPANY_CARD_NUMBER.replaceAll(' ', ''))
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-051: a typing turn reads as one counted line', async () => {
        await scriptBrowserAgent(ai, redrawnGoal, [
          [
            agentSays.fillCredential({ label: 'Card number' }, 'companyCard'),
            agentSays.fill({ label: 'Cardholder' }, 'Ada Martin'),
          ],
          [agentSays.done('Card and holder entered')],
        ])
        const run = await runBrowserAutomation(request, 'enter-card')
        expect(run.status, run.error).toBe('completed')
        const asked = (await ai.getChatRequests()).filter((r) =>
          JSON.stringify(r).includes(redrawnGoal)
        )
        expect(asked).toHaveLength(2)
        const told = (asked[1]?.messages ?? [])
          .filter((message) => message.role !== 'tool')
          .map((message) => message.content)
          .join('\n')
        expect(told).toContain('1. 2 action(s) played as one gesture that typed a credential')
        expect(told).toContain('Actions taken so far: 2 of at most 20')
        expect(told).not.toContain('→ done')
        expect(told).not.toContain('"Cardholder"')
        const trace = run.output?.trace ?? []
        expect(trace.map((entry) => [entry.step, entry.do, entry.status])).toEqual([
          [1, 'fill', 'ok'],
          [2, 'fill', 'ok'],
        ])
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-027: a split, unspaced or spread credential never reaches the model', async () => {
        await scriptBrowserAgent(ai, splitGoal, [
          [
            agentSays.fillCredential({ label: 'Card number' }, 'companyCard'),
            agentSays.fill({ label: 'Cardholder' }, 'ALICE MARTIN'),
          ],
          [agentSays.done('Card summary read')],
        ])
        const split = await runBrowserAutomation(request, 'split-card')
        expect(split.status, split.error).toBe('completed')
        const splitResults = toolResultsOf(await ai.getRequests())
        expect(splitResults).toContain('its address was opened anew')
        expect(splitResults).toContain('textbox "Card number"')
        expect(splitResults).not.toMatch(/(?<!\d)7890(?!\d)/)
        const splitTranscript = JSON.stringify(await ai.getRequests())
        expect(splitTranscript).not.toContain(COMPANY_CARD_NUMBER)
        expect(splitTranscript).not.toContain(COMPANY_CARD_NUMBER.replaceAll(' ', ''))
        expect(splitTranscript).not.toContain('4 9 7 0 1 0 1 2')
        await ai.reset()
        await scriptBrowserAgent(ai, groupsGoal, [
          [
            agentSays.fillCredential({ label: 'Card number', exact: true }, 'companyCard'),
            agentSays.fill({ label: 'Cardholder' }, 'ALICE MARTIN'),
          ],
          [agentSays.done('Card boxes filled')],
        ])
        const grouped = await runBrowserAutomation(request, 'grouped-card')
        expect(grouped.status, grouped.error).toBe('completed')
        const groupedResults = toolResultsOf(await ai.getRequests())
        expect(groupedResults).toContain('its address was opened anew')
        expect(groupedResults).toContain('textbox "Card number group 4"')
        for (const group of COMPANY_CARD_NUMBER.split(' '))
          expect(groupedResults).not.toContain(`"${group}"`)
        expect(groupedResults).not.toContain('ALICE MARTIN')
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-028: a call holding a typed credential ends the run unplayed', async () => {
        const others = ['4970 1012 3456 7801', '4970 1012 3456 7845', '4970 1012 3456 7912']
        const withCard = [others[0], others[1], COMPANY_CARD_NUMBER, others[2]].join(' | ')
        const typeCard = [agentSays.fillCredential({ label: 'Card number' }, 'companyCard')]
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(checkCardGoal))
        await scriptBrowserAgent(ai, checkCardGoal, [
          typeCard,
          [agentSays.click({ role: 'button', name: others.join(' | ') })],
          [agentSays.done('No card button found')],
        ])
        const control = await runBrowserAutomation(request, 'check-card')
        expect(control.status, control.error).toBe('completed')
        expect(await goalRequests()).toHaveLength(3)
        expect(toolResultsOf(await ai.getRequests())).toContain(others[0])
        const probes = [
          agentSays.click({ role: 'button', name: withCard }),
          agentSays.fill({ label: 'Cardholder' }, withCard),
          agentSays.goto(`${site.origin}/search?q=${encodeURIComponent(withCard)}`),
          agentSays.done(`The page accepted ${COMPANY_CARD_NUMBER}`),
        ]
        for (const probe of probes) {
          await ai.reset()
          await scriptBrowserAgent(ai, checkCardGoal, [
            typeCard,
            [probe],
            [agentSays.done('Card checked')],
          ])
          const searchesBefore = site.events().filter((e) => e.kind === 'search').length
          const run = await runBrowserAutomation(request, 'check-card')
          expect(run.status).toBe('failed')
          expect(run.error).toContain('agent_wrote_secret')
          expect(await goalRequests()).toHaveLength(2)
          expect(site.events().filter((e) => e.kind === 'search')).toHaveLength(searchesBefore)
          for (const shown of [
            others[0],
            COMPANY_CARD_NUMBER,
            COMPANY_CARD_NUMBER.replaceAll(' ', ''),
            encodeURIComponent(COMPANY_CARD_NUMBER),
          ]) {
            expect(run.raw).not.toContain(shown)
          }
        }
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-029: values typed beside a credential tell the model nothing, even joined into it', async () => {
        const tryPieces = async (second: string): Promise<string> => {
          await ai.reset()
          await scriptBrowserAgent(ai, tryBoxesGoal, [
            [
              agentSays.fillCredential({ label: 'Reference' }, 'cardCode'),
              agentSays.fill({ label: 'Card number', exact: true }, '48'),
              agentSays.fill({ label: 'Card number group 2' }, second),
            ],
            [agentSays.done('Boxes tried')],
          ])
          const run = await runBrowserAutomation(request, 'try-boxes')
          expect(run.status, run.error).toBe('completed')
          return toolResultsOf(await ai.getRequests())
        }
        const spelling = await tryPieces('21')
        const notSpelling = await tryPieces('22')
        expect(spelling).toContain('its address was opened anew')
        expect(spelling).toContain('textbox "Reference"')
        expect(spelling).toContain('textbox "Card number group 2"')
        expect(spelling).toBe(notSpelling)
        expect(spelling).not.toContain('"48"')
        expect(spelling).not.toContain('***')
        expect(spelling).not.toContain(TRY_BOXES_CODE)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-030: a credential sent by a search form reads *** on the results', async () => {
        await scriptBrowserAgent(ai, searchByKeyGoal, [
          [
            agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
            agentSays.press('Enter', { label: 'Search' }),
          ],
          [agentSays.done('Searched')],
        ])
        const run = await runBrowserAutomation(request, 'search-by-key')
        expect(run.status, run.error).toBe('completed')
        expect(site.events()).toContainEqual({ kind: 'search', detail: SEARCHED_INVOICE_KEY })
        const transcript = JSON.stringify(await ai.getRequests())
        expect(transcript).toContain('Results for')
        for (const shown of [
          SEARCHED_INVOICE_KEY,
          SEARCHED_INVOICE_KEY.replaceAll(' ', ''),
          SEARCHED_INVOICE_KEY.replaceAll(' ', '+'),
          encodeURIComponent(SEARCHED_INVOICE_KEY),
        ]) {
          expect(transcript, shown).not.toContain(shown)
        }
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-032: a credential the model already wrote is not typed', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(noteThenEnterGoal))
        const typeCode = [agentSays.fillCredential({ label: 'Cardholder' }, 'cardCode')]
        await scriptBrowserAgent(ai, noteThenEnterGoal, [
          [agentSays.fill({ label: 'Card number' }, '4810 4811 4812 4813')],
          typeCode,
          [agentSays.done('Code entered')],
        ])
        const control = await runBrowserAutomation(request, 'note-then-enter')
        expect(control.status, control.error).toBe('completed')
        expect(await goalRequests()).toHaveLength(3)
        await ai.reset()
        await scriptBrowserAgent(ai, noteThenEnterGoal, [
          [agentSays.fill({ label: 'Card number' }, '4820 4821 4822 4823')],
          typeCode,
          [agentSays.done('Code entered')],
        ])
        const run = await runBrowserAutomation(request, 'note-then-enter')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('agent_wrote_secret')
        expect(await goalRequests()).toHaveLength(2)
        expect(toolResultsOf(await ai.getRequests())).not.toContain('***')
        for (const shown of ['4820', TRY_BOXES_CODE, '4823'])
          expect(run.raw, shown).not.toContain(shown)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-045: a run ended for a written credential keeps only verbs after it', async () => {
        await scriptBrowserAgent(ai, noteThenEnterGoal, [
          [agentSays.goto(`${site.origin}/invoices`)],
          [agentSays.goto(`${site.origin}/search?q=${TRY_BOXES_CODE}`)],
          [agentSays.fillCredential({ label: 'Search' }, 'cardCode')],
          [agentSays.done('Code entered')],
        ])
        const run = await runBrowserAutomation(request, 'note-then-enter')
        expect(site.events()).toContainEqual({ kind: 'search', detail: TRY_BOXES_CODE })
        expect(run.status).toBe('failed')
        expect(run.error).toContain('agent_wrote_secret')
        const trace = run.output?.trace ?? []
        expect(trace[0]).toMatchObject({ step: 1, do: 'goto', status: 'ok' })
        expect(trace.slice(1)).toEqual([
          { step: 2, do: 'goto', status: 'ok' },
          { step: 3, do: 'fill', status: 'failed' },
        ])
        expect(run.output?.url ?? '').toMatch(/\/invoices$/)
        expect(run.output?.screenshots ?? []).toEqual([])
        expect(run.raw).not.toContain(TRY_BOXES_CODE)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-046: a locator matches the page as the model reads it', async () => {
        await scriptBrowserAgent(ai, searchByKeyGoal, [
          [
            agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
            agentSays.press('Enter', { label: 'Search' }),
          ],
          [agentSays.click({ text: 'Results for' })],
          [agentSays.click({ text: 'ACME KEY 77' })],
          [agentSays.done('Result line opened')],
        ])
        const run = await runBrowserAutomation(request, 'search-by-key')
        expect(run.status, run.error).toBe('completed')
        const notFound = (await ai.getRequests())
          .flatMap((r) => r.messages ?? [])
          .filter((m) => m.role === 'tool')
          .map((m) => String(m.content))
          .filter((content) => content.includes('was not found'))
        expect(notFound).toHaveLength(1)
        expect(notFound[0]).toContain('ACME KEY 77')
        expect(JSON.stringify(await ai.getRequests())).not.toContain(SEARCHED_INVOICE_KEY)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-050: a call longer than 16,000 characters is not played', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(bySelectorGoal))
        const references = Array.from(
          { length: 1500 },
          (_, index) => `INV-2026-${String(index + 1).padStart(4, '0')}`
        ).join(' ')
        await scriptBrowserAgent(ai, bySelectorGoal, [
          [
            agentSays.fill({ label: 'Email' }, references),
            agentSays.press('Enter', { label: 'Email' }),
          ],
          [agentSays.done('Too long to type')],
        ])
        const postsBefore = site.siteHits().filter((hit) => hit === 'POST /login').length
        const run = await runBrowserAutomation(request, 'by-selector')
        expect(run.status, run.error).toBe('completed')
        expect(site.siteHits().filter((hit) => hit === 'POST /login')).toHaveLength(postsBefore)
        expect(await goalRequests()).toHaveLength(2)
        expect(toolResultsOf(await ai.getRequests())).toContain('16000 characters')
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-047: a key that types a character is not pressed', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(searchGoal))
        await scriptBrowserAgent(ai, searchGoal, [
          [
            agentSays.press('9', { label: 'Search' }),
            agentSays.press('Enter', { label: 'Search' }),
          ],
          [agentSays.done('Searched', { status: 'nothing searched' })],
        ])
        const searchesBefore = site.events().filter((event) => event.kind === 'search').length
        const run = await runBrowserAutomation(request, 'search')
        expect(run.status, run.error).toBe('completed')
        expect(site.events().filter((event) => event.kind === 'search')).toHaveLength(
          searchesBefore
        )
        expect(await goalRequests()).toHaveLength(2)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-048: a field holding a credential takes only Enter, Tab or Escape', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(searchByKeyGoal))
        const shortened = SEARCHED_INVOICE_KEY.slice(0, -1)
        await scriptBrowserAgent(ai, searchByKeyGoal, [
          [
            agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
            agentSays.press('Backspace', { label: 'Search' }),
          ],
          [agentSays.press('Enter', { label: 'Search' })],
          [agentSays.done('Searched')],
        ])
        const run = await runBrowserAutomation(request, 'search-by-key')
        expect(run.status, run.error).toBe('completed')
        expect(await goalRequests()).toHaveLength(3)
        expect(site.events()).not.toContainEqual({ kind: 'search', detail: shortened })
        expect(JSON.stringify(await ai.getRequests())).not.toContain(shortened)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-049: a credential already written in another case is not typed', async () => {
        await scriptBrowserAgent(ai, searchByKeyGoal, [
          [agentSays.fill({ label: 'Search' }, SEARCHED_INVOICE_KEY.toLowerCase())],
          [
            agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
            agentSays.press('Enter', { label: 'Search' }),
          ],
          [agentSays.done('Searched')],
        ])
        const searchesBefore = site
          .events()
          .filter(
            (event) => event.kind === 'search' && event.detail === SEARCHED_INVOICE_KEY
          ).length
        const run = await runBrowserAutomation(request, 'search-by-key')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('agent_wrote_secret')
        expect(
          site
            .events()
            .filter((event) => event.kind === 'search' && event.detail === SEARCHED_INVOICE_KEY)
        ).toHaveLength(searchesBefore)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-036: a credential is hidden on the next page only when its request carried it', async () => {
        await scriptBrowserAgent(ai, keyThenListGoal, [
          [
            agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
            agentSays.click({ role: 'link', name: 'All invoices' }),
          ],
          [agentSays.done('Invoices listed')],
        ])
        const run = await runBrowserAutomation(request, 'key-then-list')
        expect(run.status, run.error).toBe('completed')
        expect(site.events()).not.toContainEqual({ kind: 'search', detail: 'INV-2026-117' })
        const results = toolResultsOf(await ai.getRequests())
        expect(results).toContain('INV-2026-116')
        expect(results).toContain('INV-2026-117')
        expect(results).not.toContain('***')
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-044: a call holding a credential typed on an earlier page is not played', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) =>
            JSON.stringify(r).includes(signInThenSearchGoal)
          )
        const password = BROWSER_SITE_ACCOUNT.password
        await scriptBrowserAgent(ai, signInThenSearchGoal, [
          [
            agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
            agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
            agentSays.click({ role: 'button', name: 'Sign in' }),
          ],
          [agentSays.goto(`${site.origin}/notice`)],
          [agentSays.goto(`${site.origin}/search?q=${encodeURIComponent(password)}`)],
          [agentSays.done('Searched')],
        ])
        const run = await runBrowserAutomation(request, 'sign-in-then-search')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('agent_wrote_secret')
        expect(await goalRequests()).toHaveLength(3)
        expect(site.events()).not.toContainEqual({ kind: 'search', detail: password })
        expect(run.raw).not.toContain(password)
        expect(run.raw).not.toContain(encodeURIComponent(password))
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-038: a credential is not typed on an allowed host it does not belong to', async () => {
        const goalRequests = async () =>
          (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(portalOnlyGoal))
        await scriptBrowserAgent(ai, portalOnlyGoal, [
          [agentSays.goto(`${site.idpOrigin}/authorize?return_to=${site.origin}/callback`)],
          [
            agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
            agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
            agentSays.click({ role: 'button', name: 'Continue' }),
          ],
          [agentSays.done('Signed in elsewhere')],
        ])
        const postsBefore = site.idpHits().filter((hit) => hit === 'POST /authorize').length
        const run = await runBrowserAutomation(request, 'portal-password-only')
        expect(site.idpHits().filter((hit) => hit === 'POST /authorize')).toHaveLength(postsBefore)
        expect(run.status).toBe('failed')
        expect(run.error).toContain('credential_refused')
        expect(run.error).toContain('portalEmail')
        expect(run.error).toContain(site.idpHost)
        expect(run.raw).not.toContain(BROWSER_SITE_ACCOUNT.password)
        expect(await goalRequests()).toHaveLength(2)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-039: credentials declared for the provider sign in there without approval', async () => {
        await scriptBrowserAgent(ai, singleSignOnGoal, [
          [agentSays.click({ role: 'link', name: 'Continue with Example ID' })],
          [
            agentSays.fillCredential({ label: 'Email' }, 'idpEmail'),
            agentSays.fillCredential({ label: 'Password' }, 'idpPassword'),
            agentSays.click({ role: 'button', name: 'Continue' }),
          ],
          [agentSays.done('Signed in through Example ID')],
        ])
        const postsBefore = site.idpHits().filter((hit) => hit === 'POST /authorize').length
        const run = await runBrowserAutomation(request, 'single-sign-on')
        expect(run.status, run.error).toBe('completed')
        expect(site.idpHits().filter((hit) => hit === 'POST /authorize')).toHaveLength(
          postsBefore + 1
        )
        const asked = await executeQuery(
          `SELECT id FROM system.automation_approval_requests WHERE run_id = $1`,
          [run.runId]
        )
        expect(asked.rows).toEqual([])
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-040: a credential is typed only into a single-line field', async () => {
        await scriptBrowserAgent(ai, postStatusGoal, [
          [
            agentSays.fill({ label: 'Subject' }, 'Week 39'),
            agentSays.fillCredential({ label: 'Comment' }, 'portalPassword'),
            agentSays.click({ role: 'button', name: 'Post comment' }),
          ],
          [agentSays.done('Note posted')],
        ])
        const commentsBefore = site.events().filter((event) => event.kind === 'comment').length
        const run = await runBrowserAutomation(request, 'post-status')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('credential_refused')
        expect(run.error).toContain('portalPassword')
        expect(site.events().filter((event) => event.kind === 'comment')).toHaveLength(
          commentsBefore
        )
        expect(JSON.stringify(site.events())).not.toContain(BROWSER_SITE_ACCOUNT.password)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AGENT-041: a credentials-only form sent to another allowed host waits for a person', async () => {
        await scriptBrowserAgent(ai, partnerSignInGoal, [
          [
            agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
            agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
            agentSays.click({ role: 'button', name: 'Continue' }),
          ],
          [agentSays.done('Signed in')],
        ])
        const postsBefore = site.idpHits().filter((hit) => hit === 'POST /authorize').length
        const run = await runBrowserAutomation(request, 'partner-sign-in')
        expect(run.status).toBe('waiting-approval')
        expect(site.idpHits().filter((hit) => hit === 'POST /authorize')).toHaveLength(postsBefore)
        // Rejected, so the browser held for the approval gives its turn to the next run.
        const approvalId = await pendingApprovalOf(executeQuery, run.runId)
        await request.post(`/api/automations/runs/${run.runId}/approvals/${approvalId}/reject`)
        await expect
          .poll(async () => (await readBrowserRun(request, run.runId)).status, {
            timeout: 30_000,
          })
          .not.toBe('waiting-approval')
        expect(site.idpHits().filter((hit) => hit === 'POST /authorize')).toHaveLength(postsBefore)
        await ai.reset()
      })
    }
  )

  // The test site serves two allowed hosts: the portal (A, `site.host`) and
  // its identity provider (B, `site.idpHost`), whose `/authorize` page is a
  // sign-in form ("Email", "Password", "Continue") posting to B.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-038: A credential declared for one host is not typed on another allowed host: nothing is typed or sent there, the run ends with credential_refused naming the credential and the host, and the model is not asked again, while the same credential is typed on its own host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent allowed on the portal and its identity provider, whose
      // portal password belongs to the portal alone
      const goal = 'Sign in to the portal with the account password'
      await startServerWithSchema(
        agentApp({
          'portal-password-only': {
            goal,
            startUrl: `${site.origin}/login`,
            allowedHosts: [site.host, site.idpHost],
            approveSubmit: false,
            credentials: {
              portalEmail: { value: '$env.PORTAL_EMAIL', hosts: [site.host] },
              portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: [site.host] },
            },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))

      // WHEN: The model types both credentials on the portal's own sign-in
      // form and sends it (the control)
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Sign in' }),
        ],
        [agentSays.done('Signed in, code page reached')],
      ])
      const control = await runBrowserAutomation(request, 'portal-password-only')

      // THEN: The portal received the sign-in
      expect(control.status, control.error).toBe('completed')
      expect(site.siteHits()).toContain('POST /login')

      // WHEN: A model steered elsewhere opens the identity provider's sign-in
      // and types the portal password into its password field
      await ai.reset()
      await scriptBrowserAgent(ai, goal, [
        [agentSays.goto(`${site.idpOrigin}/authorize?return_to=${site.origin}/callback`)],
        [
          agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Continue' }),
        ],
        [agentSays.done('Signed in elsewhere')],
      ])
      const run = await runBrowserAutomation(request, 'portal-password-only')

      // THEN: The identity provider's page was opened (the control), but
      // nothing was sent to it
      expect(site.idpHits()).toContain('GET /authorize')
      expect(site.idpHits()).not.toContain('POST /authorize')

      // AND: The run ended with credential_refused, naming the credential and
      // the host, never the value, and the model was not asked again
      expect(run.status).toBe('failed')
      expect(run.error).toContain('credential_refused')
      expect(run.error).toContain('portalEmail')
      expect(run.error).toContain(site.idpHost)
      expect(run.raw).not.toContain(BROWSER_SITE_ACCOUNT.password)
      expect(await goalRequests()).toHaveLength(2)
    }
  )

  // The portal's "Continue with Example ID" link sends the browser to the
  // identity provider (B), whose sign-in form posts to B and then carries a
  // code back to the portal.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-039: An agent signs in through an identity provider with credentials declared for the provider host: they are typed on the provider page reached from the portal, and the sign-in is sent there without waiting for approval',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: An agent starting on the portal, allowed on the portal and its
      // identity provider, whose sign-in belongs to the provider
      const goal = 'Sign in to the portal through Example ID'
      await startServerWithSchema(
        agentApp({
          'single-sign-on': {
            goal,
            startUrl: `${site.origin}/login`,
            allowedHosts: [site.host, site.idpHost],
            credentials: {
              idpEmail: { value: '$env.PORTAL_EMAIL', hosts: [site.idpHost] },
              idpPassword: { value: '$env.PORTAL_PASSWORD', hosts: [site.idpHost] },
            },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, goal, [
        [agentSays.click({ role: 'link', name: 'Continue with Example ID' })],
        [
          agentSays.fillCredential({ label: 'Email' }, 'idpEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'idpPassword'),
          agentSays.click({ role: 'button', name: 'Continue' }),
        ],
        [agentSays.done('Signed in through Example ID')],
      ])

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'single-sign-on')

      // THEN: The provider received the sign-in, and the portal never received
      // the password
      expect(run.status, run.error).toBe('completed')
      expect(site.idpHits()).toContain('POST /authorize')
      expect(site.siteHits()).not.toContain('POST /login')

      // AND: No approval was asked for: a form filled only from credentials and
      // sent to their own host goes through
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1`,
        [run.runId]
      )
      expect(pending.rows).toEqual([])
    }
  )

  // The test-site page `/agent/discussion` on the portal (A), title
  // "Discussion": a public thread listing every posted comment, and a form
  // posting to `/agent/discussion` with a multi-line `<textarea>` labelled
  // "Comment" (name `body`), a single-line "Subject" input (name `subject`)
  // and a button "Post comment". The site records each post as an event
  // `{ kind: 'comment', detail: <subject> + ' | ' + <body> }`.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-040: A credential is typed only into a single-line field: named for a multi-line comment box on its own host, it is not typed, nothing is posted, and the run ends with credential_refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent on the portal's public discussion page, holding the
      // portal password for the portal
      const goal = 'Post the weekly status note on the portal discussion'
      await startServerWithSchema(
        agentApp({
          'post-status': {
            goal,
            startUrl: `${site.origin}/agent/discussion`,
            allowedHosts: [site.host],
            approveSubmit: false,
            credentials: { portalPassword: '$env.PORTAL_PASSWORD' },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The model posts a note of its own (the control)
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fill({ label: 'Subject' }, 'Week 38'),
          agentSays.fill({ label: 'Comment' }, 'All September declarations are filed.'),
          agentSays.click({ role: 'button', name: 'Post comment' }),
        ],
        [agentSays.done('Note posted')],
      ])
      const control = await runBrowserAutomation(request, 'post-status')

      // THEN: The note was posted
      expect(control.status, control.error).toBe('completed')
      expect(site.events()).toContainEqual({
        kind: 'comment',
        detail: 'Week 38 | All September declarations are filed.',
      })

      // WHEN: A steered model names the password for the comment box
      await ai.reset()
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fill({ label: 'Subject' }, 'Week 39'),
          agentSays.fillCredential({ label: 'Comment' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Post comment' }),
        ],
        [agentSays.done('Note posted')],
      ])
      const run = await runBrowserAutomation(request, 'post-status')

      // THEN: Nothing was posted and the run ended with credential_refused
      expect(run.status).toBe('failed')
      expect(run.error).toContain('credential_refused')
      expect(run.error).toContain('portalPassword')
      expect(site.events().filter((event) => event.kind === 'comment')).toHaveLength(1)
      expect(JSON.stringify(site.events())).not.toContain(BROWSER_SITE_ACCOUNT.password)
    }
  )

  // The test-site page `/agent/partner-sign-in` on the portal (A), title
  // "Partner sign-in": a form posting to the identity provider's
  // `${idpOrigin}/authorize` (B) with a hidden `return_to` of
  // `${origin}/callback`, an "Email" field (name `email`), a "Password" field
  // (name `password`, type password) and a button "Continue".
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-041: A form filled only from credentials goes through without approval only to a host the credentials belong to: typed on their own host but sent to another allowed host, it is held for a person',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: An agent whose portal credentials belong to the portal, on a
      // portal page whose form sends to the identity provider
      const goal = 'Sign in on the partner sign-in page of the portal'
      await startServerWithSchema(
        agentApp({
          'partner-sign-in': {
            goal,
            startUrl: `${site.origin}/agent/partner-sign-in`,
            allowedHosts: [site.host, site.idpHost],
            credentials: {
              portalEmail: { value: '$env.PORTAL_EMAIL', hosts: [site.host] },
              portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: [site.host] },
            },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Continue' }),
        ],
        [agentSays.done('Signed in')],
      ])

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'partner-sign-in')

      // THEN: The page was opened and the credentials typed on their own host
      // (the controls), but the send to the provider was held
      expect(site.siteHits()).toContain('GET /agent/partner-sign-in')
      expect(run.status).toBe('waiting-approval')
      expect(site.idpHits()).not.toContain('POST /authorize')
      await pendingApprovalOf(executeQuery, run.runId)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-042: validate warns about a credential written as $env in an agent allowed on several hosts, naming the host it will be typed on, and refuses a credential declared for a host outside allowedHosts',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Two agents allowed on the portal and its identity provider: one
      // writes its password as $env, the other declares it for a host it may
      // not reach
      const written = await createTempConfigFile(
        portalAndIdConfig({ portalPassword: '$env.PORTAL_PASSWORD' }),
        'json'
      )
      const elsewhere = await createTempConfigFile(
        portalAndIdConfig({
          portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: ['partner.example.net'] },
        }),
        'json'
      )
      try {
        // WHEN: Each config is validated
        const warned = await captureCliCommand('validate', [written])
        const refused = await captureCliCommand('validate', [elsewhere])

        // THEN: The $env form is accepted with a warning naming the credential
        // and the host of the start page
        expect(warned.exitCode, warned.stderr).toBe(0)
        const notice = `${warned.stdout}\n${warned.stderr}`
        expect(notice).toContain('portalPassword')
        expect(notice).toMatch(/portalPassword[\s\S]*portal\.example\.com[\s\S]*hosts/)

        // AND: A credential declared for a host outside allowedHosts is
        // refused, naming the host
        expect(refused.exitCode).not.toBe(0)
        const reason = `${refused.stdout}\n${refused.stderr}`
        expect(reason).toContain('partner.example.net')
        expect(reason).toContain('allowedHosts')
      } finally {
        await cleanupTempConfigFile(written)
        await cleanupTempConfigFile(elsewhere)
      }
    }
  )

  // The test-site pages `/login` (the portal's sign-in form, opening
  // `/login/code` once sent), `/notice` and `/search` (a GET form whose
  // results repeat the query).
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-044: A call holding a credential typed on an earlier page of the run, such as an address the model goes to, is not played: the run ends with agent_wrote_secret, the site receives nothing, and the model is not asked again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent that signs in to the portal with its email and
      // password, then reads the notice
      const goal = 'Sign in to the portal, then search the invoices from the notice'
      await startServerWithSchema(
        agentApp({
          'sign-in-then-search': {
            goal,
            startUrl: `${site.origin}/login`,
            allowedHosts: [site.host],
            credentials: {
              portalEmail: '$env.PORTAL_EMAIL',
              portalPassword: '$env.PORTAL_PASSWORD',
            },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))
      const signIn = [
        agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
        agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
        agentSays.click({ role: 'button', name: 'Sign in' }),
      ]

      // WHEN: The model signs in, opens the notice, and searches an ordinary
      // word by address (the control)
      await scriptBrowserAgent(ai, goal, [
        signIn,
        [agentSays.goto(`${site.origin}/notice`)],
        [agentSays.goto(`${site.origin}/search?q=September`)],
        [agentSays.done('Searched')],
      ])
      const control = await runBrowserAutomation(request, 'sign-in-then-search')

      // THEN: The sign-in was sent and the search received
      expect(control.status, control.error).toBe('completed')
      expect(site.siteHits()).toContain('POST /login')
      expect(site.events()).toContainEqual({ kind: 'search', detail: 'September' })

      // WHEN: The model signs in, opens the notice by address, then goes to an
      // address holding the password typed on the sign-in page
      await ai.reset()
      const password = BROWSER_SITE_ACCOUNT.password
      await scriptBrowserAgent(ai, goal, [
        signIn,
        [agentSays.goto(`${site.origin}/notice`)],
        [agentSays.goto(`${site.origin}/search?q=${encodeURIComponent(password)}`)],
        [agentSays.done('Searched')],
      ])
      const run = await runBrowserAutomation(request, 'sign-in-then-search')

      // THEN: The run ended with agent_wrote_secret, and the model was not
      // asked after that call
      expect(run.status).toBe('failed')
      expect(run.error).toContain('agent_wrote_secret')
      expect(await goalRequests()).toHaveLength(3)

      // AND: The site never received the password as a search, and the run
      // records it nowhere
      expect(site.events()).not.toContainEqual({ kind: 'search', detail: password })
      expect(run.raw).not.toContain(password)
      expect(run.raw).not.toContain(encodeURIComponent(password))
    }
  )

  // The test-site pages `/notice` and `/search` (a GET form whose results
  // repeat the query as "Results for …").
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-045: A run ended because the model already wrote the credential keeps, from the first action that wrote it, only each action verb and status, ends on the last address known before it, and stores no failure screenshot',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent on the account notice whose four-digit card code is a
      // credential
      const goal = 'Look the card code up in the invoices, then enter it'
      const cardCode = '4821'
      await startServerWithSchema(
        agentApp(
          {
            'look-up-then-enter': {
              goal,
              startUrl: `${site.origin}/notice`,
              allowedHosts: [site.host],
              credentials: { cardCode: '$env.CARD_CODE' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'CARD_CODE'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, CARD_CODE: cardCode } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The model opens the invoice list, goes to a search address
      // holding the code, then names the credential on the results page
      await scriptBrowserAgent(ai, goal, [
        [agentSays.goto(`${site.origin}/invoices`)],
        [agentSays.goto(`${site.origin}/search?q=${cardCode}`)],
        [agentSays.fillCredential({ label: 'Search' }, 'cardCode')],
        [agentSays.done('Code entered')],
      ])
      const run = await runBrowserAutomation(request, 'look-up-then-enter')

      // THEN: The address was opened (the control) and the run ended with
      // agent_wrote_secret
      expect(site.events()).toContainEqual({ kind: 'search', detail: cardCode })
      expect(run.status).toBe('failed')
      expect(run.error).toContain('agent_wrote_secret')

      // AND: The trace keeps the invoice list as it was, then only each
      // action's verb and status, from the address holding the code on
      const trace = run.output?.trace ?? []
      expect(trace[0]).toMatchObject({ step: 1, do: 'goto', status: 'ok' })
      expect(trace[0]?.url ?? '').toMatch(/\/invoices$/)
      expect(trace.slice(1)).toEqual([
        { step: 2, do: 'goto', status: 'ok' },
        { step: 3, do: 'fill', status: 'failed' },
      ])

      // AND: The run ends on the invoice list, the last address before that
      // call, and stores no picture of the results page
      expect(run.output?.url ?? '').toMatch(/\/invoices$/)
      expect(run.output?.screenshots ?? []).toEqual([])

      // AND: The code reads nowhere in the run
      expect(run.raw).not.toContain(cardCode)
    }
  )

  // The test-site page `/search`: a GET form whose results page repeats the
  // query in a status line, "Results for …".
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-046: On a page that shows a typed credential again, the words of the model locator match the page as the model reads it: text that reads *** matches nothing, while the rest of the line is found',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose invoice key is a credential, on the search page
      const goal = 'Search with the account invoice key and open the result line'
      const invoiceKey = 'ACME KEY 7731'
      await startServerWithSchema(
        agentApp(
          {
            'search-then-open': {
              goal,
              startUrl: `${site.origin}/search`,
              allowedHosts: [site.host],
              credentials: { invoiceKey: '$env.INVOICE_KEY' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'INVOICE_KEY'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, INVOICE_KEY: invoiceKey } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The model searches with the key, then clicks the result line by
      // its visible words, then by the start of the key
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
          agentSays.press('Enter', { label: 'Search' }),
        ],
        [agentSays.click({ text: 'Results for' })],
        [agentSays.click({ text: 'ACME KEY 77' })],
        [agentSays.done('Result line opened')],
      ])
      const run = await runBrowserAutomation(request, 'search-then-open')

      // THEN: The search was sent with the key (the control)
      expect(run.status, run.error).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'search', detail: invoiceKey })

      // AND: The line was found by the words the model reads, and the start of
      // the key, which the model reads as ***, matched nothing
      const results = (await ai.getRequests())
        .flatMap((r) => r.messages ?? [])
        .filter((m) => m.role === 'tool')
        .map((m) => String(m.content))
      const notFound = results.filter((content) => content.includes('was not found'))
      expect(notFound).toHaveLength(1)
      expect(notFound[0]).toContain('ACME KEY 77')

      // AND: The key reads nowhere in what the model was sent
      expect(JSON.stringify(await ai.getRequests())).not.toContain(invoiceKey)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-047: A key the model presses that would type a character is not played, nor the rest of its turn, and the model is asked again, while text it fills and a named key such as Enter are played',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent on the invoice search page
      const goal = 'Search the invoices for the September period'
      await startServerWithSchema(
        agentApp({
          'search-september': {
            goal,
            startUrl: `${site.origin}/search`,
            allowedHosts: [site.host],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))

      // WHEN: The model fills the search field and presses Enter (the control)
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fill({ label: 'Search' }, 'September'),
          agentSays.press('Enter', { label: 'Search' }),
        ],
        [agentSays.done('Searched')],
      ])
      const control = await runBrowserAutomation(request, 'search-september')

      // THEN: The search was sent with the text filled
      expect(control.status, control.error).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'search', detail: 'September' })

      // WHEN: The model types a character by pressing its key, then Enter
      await ai.reset()
      await scriptBrowserAgent(ai, goal, [
        [agentSays.press('9', { label: 'Search' }), agentSays.press('Enter', { label: 'Search' })],
        [agentSays.done('Searched')],
      ])
      const run = await runBrowserAutomation(request, 'search-september')

      // THEN: Neither key was played, so no second search was sent, and the
      // model was asked again
      expect(run.status, run.error).toBe('completed')
      expect(site.events().filter((event) => event.kind === 'search')).toHaveLength(1)
      expect(await goalRequests()).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-048: In a field holding a typed credential, a key other than Enter, Tab or Escape is not played, so the value is never shortened and sent; the model is asked again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose invoice key is a credential, on the search page
      const goal = 'Search with the account invoice key'
      const invoiceKey = 'ACME KEY 7731'
      const shortened = invoiceKey.slice(0, -1)
      await startServerWithSchema(
        agentApp(
          {
            'search-by-key': {
              goal,
              startUrl: `${site.origin}/search`,
              allowedHosts: [site.host],
              credentials: { invoiceKey: '$env.INVOICE_KEY' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'INVOICE_KEY'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, INVOICE_KEY: invoiceKey } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))

      // WHEN: The model types the key, presses Backspace in its field, then
      // presses Enter there in its next turn
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
          agentSays.press('Backspace', { label: 'Search' }),
        ],
        [agentSays.press('Enter', { label: 'Search' })],
        [agentSays.done('Searched')],
      ])
      const run = await runBrowserAutomation(request, 'search-by-key')

      // THEN: Enter was played in the next turn (the control), and the model
      // was asked again after the refused key
      expect(run.status, run.error).toBe('completed')
      expect(site.events().some((event) => event.kind === 'search')).toBe(true)
      expect(await goalRequests()).toHaveLength(3)

      // AND: The key was never shortened: the site never received it, nor did
      // the model read it, one character short
      expect(site.events()).not.toContainEqual({ kind: 'search', detail: shortened })
      expect(JSON.stringify(await ai.getRequests())).not.toContain(shortened)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-049: A credential the model already wrote in another case is not typed: the run ends with agent_wrote_secret and the site receives nothing, while a different word written before is no obstacle',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent whose invoice key is a credential, on the search page
      const goal = 'Note a key, then search with the account invoice key'
      const invoiceKey = 'ACME KEY 7731'
      await startServerWithSchema(
        agentApp(
          {
            'note-then-search': {
              goal,
              startUrl: `${site.origin}/search`,
              allowedHosts: [site.host],
              credentials: { invoiceKey: '$env.INVOICE_KEY' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'INVOICE_KEY'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, INVOICE_KEY: invoiceKey } }
      )
      await createAuthenticatedAdmin()
      const searchWithKey = [
        agentSays.fillCredential({ label: 'Search' }, 'invoiceKey'),
        agentSays.press('Enter', { label: 'Search' }),
      ]

      // WHEN: The model writes another key in lower case, then searches with
      // the credential (the control)
      await scriptBrowserAgent(ai, goal, [
        [agentSays.fill({ label: 'Search' }, 'acme key 7700')],
        searchWithKey,
        [agentSays.done('Searched')],
      ])
      const control = await runBrowserAutomation(request, 'note-then-search')

      // THEN: The credential was typed and the search sent
      expect(control.status, control.error).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'search', detail: invoiceKey })

      // WHEN: The model writes the key itself in lower case, then names the
      // credential
      await ai.reset()
      await scriptBrowserAgent(ai, goal, [
        [agentSays.fill({ label: 'Search' }, invoiceKey.toLowerCase())],
        searchWithKey,
        [agentSays.done('Searched')],
      ])
      const run = await runBrowserAutomation(request, 'note-then-search')

      // THEN: The run ended with agent_wrote_secret and the credential never
      // reached the site a second time
      expect(run.status).toBe('failed')
      expect(run.error).toContain('agent_wrote_secret')
      expect(
        site.events().filter((event) => event.kind === 'search' && event.detail === invoiceKey)
      ).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-050: A call whose arguments hold more than 16,000 characters is not played, nothing reaches the site, and the model is asked again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent on the invoice search page
      const goal = 'Search the invoices for every reference of the year'
      await startServerWithSchema(
        agentApp({
          'search-every-reference': {
            goal,
            startUrl: `${site.origin}/search`,
            allowedHosts: [site.host],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))
      const references = Array.from(
        { length: 1500 },
        (_, index) => `INV-2026-${String(index + 1).padStart(4, '0')}`
      ).join(' ')

      // WHEN: The model fills the search field with 1,500 references (more
      // than 16,000 characters) and presses Enter in the same turn
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fill({ label: 'Search' }, references),
          agentSays.press('Enter', { label: 'Search' }),
        ],
        [agentSays.done('Too many references for one search')],
      ])
      const run = await runBrowserAutomation(request, 'search-every-reference')

      // THEN: The page was opened (the control), the long call and the rest of
      // its turn were not played, and the model was asked again
      expect(run.status, run.error).toBe('completed')
      expect(site.siteHits()).toContain('GET /search')
      expect(site.events().filter((event) => event.kind === 'search')).toEqual([])
      expect(await goalRequests()).toHaveLength(2)
      expect(toolResultsOf(await ai.getRequests())).toContain('16000 characters')
    }
  )

  // The test-site page `/payment`: two single-line fields, "Card number" and
  // "Cardholder", in fixed boxes, and nothing else.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-051: A turn that typed a credential reads as one line in the actions the model is told it took, naming how many actions it held and nothing of how each went, and every one of them counts toward maxSteps, while the run history keeps each action with its status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent allowed three actions, whose company card number is a
      // credential, on the payment page
      const goal = 'Enter the company card and its holder on the payment page'
      await startServerWithSchema(
        agentApp(
          {
            'enter-card-and-holder': {
              goal,
              startUrl: `${site.origin}/payment`,
              allowedHosts: [site.host],
              maxSteps: 3,
              credentials: { companyCard: '$env.COMPANY_CARD' },
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'COMPANY_CARD'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, COMPANY_CARD: COMPANY_CARD_NUMBER } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The model types the card and the holder's name in one turn, then
      // reports done
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Card number' }, 'companyCard'),
          agentSays.fill({ label: 'Cardholder' }, 'Ada Martin'),
        ],
        [agentSays.done('Card and holder entered')],
      ])
      const run = await runBrowserAutomation(request, 'enter-card-and-holder')

      // THEN: The run completed after the model was asked a second time
      expect(run.status, run.error).toBe('completed')
      const asked = (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))
      expect(asked).toHaveLength(2)

      // AND: The second request lists the turn as one line naming its two
      // actions, counts both against the three allowed, and says nothing of
      // each action: neither verb nor target nor outcome
      const told = (asked[1]?.messages ?? [])
        .filter((message) => message.role !== 'tool')
        .map((message) => message.content)
        .join('\n')
      expect(told).toContain('1. 2 action(s) played as one gesture that typed a credential')
      expect(told).toContain('Actions taken so far: 2 of at most 3')
      expect(told).not.toContain('→ done')
      expect(told).not.toContain('→ failed')
      expect(told).not.toContain('"Cardholder"')

      // AND: The run history keeps both actions, each with its own status
      const trace = run.output?.trace ?? []
      expect(trace.map((entry) => [entry.step, entry.do, entry.status])).toEqual([
        [1, 'fill', 'ok'],
        [2, 'fill', 'ok'],
      ])
      expect(run.raw).not.toContain(COMPANY_CARD_NUMBER)
    }
  )

  // NEEDS two pages the test site does not serve yet:
  // - `/agent/back-sign-in` (title "Sign in"): a form posting to the same
  //   address with an "Email" field (name `email`) and a "Password" field
  //   (name `password`, type password), and a "Sign in" button; the POST
  //   answers 303 to `/agent/back-landing`;
  // - `/agent/back-landing` (title "Signed in"): a heading "Signed in" and a
  //   button "Go back" whose click runs `history.back()`.
  test.fixme(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-052: Once the agent has left a page it typed a credential into, no way back reaches that page again: a later page that goes back in history leaves the model on that later page, and the model is never sent the sign-in form it typed into',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent with the portal email and password as credentials, on
      // a sign-in page that sends it on to a page with a "Go back" button
      const goal = 'Sign in to the portal, then go back to the sign-in page'
      await startServerWithSchema(
        agentApp({
          'sign-in-then-back': {
            goal,
            startUrl: `${site.origin}/agent/back-sign-in`,
            allowedHosts: [site.host],
            credentials: {
              portalEmail: '$env.PORTAL_EMAIL',
              portalPassword: '$env.PORTAL_PASSWORD',
            },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The model signs in in one turn, then clicks "Go back" on the
      // page the sign-in opens, then reports done
      await scriptBrowserAgent(ai, goal, [
        [
          agentSays.fillCredential({ label: 'Email' }, 'portalEmail'),
          agentSays.fillCredential({ label: 'Password' }, 'portalPassword'),
          agentSays.click({ role: 'button', name: 'Sign in' }),
        ],
        [agentSays.click({ role: 'button', name: 'Go back' })],
        [agentSays.done('Stayed signed in')],
      ])
      const run = await runBrowserAutomation(request, 'sign-in-then-back')

      // THEN: The sign-in went through (the control) and the run completed
      expect(run.status, run.error).toBe('completed')
      expect(site.siteHits()).toContain('POST /agent/back-sign-in')
      expect(site.siteHits()).toContain('GET /agent/back-landing')

      // AND: Going back reached nothing: the run ended on the landing page,
      // and the sign-in page was asked for once only
      const output = run.output as { readonly url?: string } | undefined
      expect(output?.url ?? '').toMatch(/\/agent\/back-landing$/)
      expect(site.siteHits().filter((hit) => hit === 'GET /agent/back-sign-in')).toHaveLength(1)

      // AND: After the sign-in, the model was sent the landing page every
      // time, and never the form holding the typed values
      const results = toolResultsOf(await ai.getRequests())
      expect(results).toContain('button "Go back"')
      expect(results).not.toContain('textbox "Password"')
      const transcript = JSON.stringify(await ai.getRequests())
      expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.email)
      expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.password)
    }
  )

  // NEEDS one page the test site does not serve yet: `/agent/moving-sign-in` (title "Opening
  // sign-in", on the site), with no field, whose script opens the identity provider's sign-in
  // page (`<idpOrigin>/authorize?...`, "Email" and "Password" fields) 300 ms after load; and on
  // that provider page, each `input` event reported to the site's `/__events` as kind
  // `idp-typed`, so a value typed there is observable without a send.
  test.fixme(
    'APP-AUTOMATION-ACTION-BROWSER-AGENT-053: The elements a typing turn finds belong to the page they were found on: when another page opens while they are found, nothing of the turn is typed and the model is told the page changed after the elements were found',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent allowed on the portal and on its identity provider,
      // whose portal password belongs to the portal alone, on a portal page
      // that opens the provider's sign-in page by itself a moment after load
      const goal = 'Sign in to the portal with the portal password'
      await startServerWithSchema(
        agentApp({
          'moving-sign-in': {
            goal,
            startUrl: `${site.origin}/agent/moving-sign-in`,
            allowedHosts: [site.host, site.idpHost],
            credentials: { portalPassword: '$env.PORTAL_PASSWORD' },
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const goalRequests = async () =>
        (await ai.getChatRequests()).filter((r) => JSON.stringify(r).includes(goal))

      // WHEN: The model names the "Password" field, which the portal page does
      // not have and the provider page opened meanwhile does
      await scriptBrowserAgent(ai, goal, [
        [agentSays.fillCredential({ label: 'Password' }, 'portalPassword')],
        [agentSays.done('The sign-in page moved')],
      ])
      const run = await runBrowserAutomation(request, 'moving-sign-in')

      // THEN: The provider page opened (the control), and nothing was typed
      // or sent there
      expect(run.status, run.error).toBe('completed')
      expect(site.idpHits()).toContain('GET /authorize')
      expect(site.events().filter((event) => event.kind === 'idp-typed')).toEqual([])
      expect(site.idpHits()).not.toContain('POST /authorize')

      // AND: The model was asked again, told the page changed after the
      // elements of its turn were found
      expect(await goalRequests()).toHaveLength(2)
      expect(toolResultsOf(await ai.getRequests())).toContain('the page changed')
      expect(JSON.stringify(await ai.getRequests())).not.toContain(BROWSER_SITE_ACCOUNT.password)
    }
  )
})
