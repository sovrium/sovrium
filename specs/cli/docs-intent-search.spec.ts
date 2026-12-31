/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { SECTIONS } from '@/docs/sections'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium docs search` answering a person's request
 *
 * Source: docs/user-stories/as-developer/cli/docs-intent-search.md
 *
 * The reader is an AI, down to a 7B local model, that passes the person's
 * own words to `sovrium docs search` and opens the first address it gets. So
 * every criterion here asserts the FIRST hit, not "somewhere in the list".
 *
 * TWO LISTS, KEPT APART. Criteria 001 to 011 are built from design examples,
 * the requests the feature was designed from. Criterion 012 measures a bar
 * over HELD_OUT_REQUESTS below, which were written for measuring only: no
 * keyword, synonym or request line may be added to the manual because a
 * held-out request needs it (DEC-1893 point 5). A held-out request that
 * becomes a design example is replaced, never kept.
 *
 * THE ORACLES ARE INDEPENDENT OF THE SEARCH. The owner of an option is what
 * `sovrium docs config <path>` names; a use case's address is read off the
 * section registry; its request sentences off its own body. None of them is
 * computed by the matcher under test.
 *
 * EVERY "NOTHING" HAS A POSITIVE CONTROL: a request the manual covers, run
 * the same way, exits 0 with a hit. Without it a broken `docs` verb satisfies
 * every refusal assertion.
 */

/** The JSON a search prints, as far as these criteria read it. */
interface SearchAnswer {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly hits: readonly string[]
  readonly didYouMean: string | undefined
}

/** Run one search as JSON and read the addresses it returned, in order. */
const searchAsJson = async (
  request: string,
  options?: { readonly cwd?: string; readonly clearEnv?: boolean }
): Promise<SearchAnswer> => {
  const result = await captureCliCommand('docs', ['search', request, '--format', 'json'], options)
  const parsed: { hits?: { address: string }[]; didYouMean?: string } =
    result.exitCode === 0 ? JSON.parse(result.stdout) : {}
  return {
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    hits: (parsed.hits ?? []).map((hit) => hit.address),
    didYouMean: parsed.didYouMean,
  }
}

/** The address `sovrium docs config <path>` names as the owner of an option. */
const ownerOfOption = async (path: string): Promise<string> => {
  const result = await captureCliCommand('docs', ['config', path, '--format', 'json'])
  expect(result.exitCode, `docs config ${path} resolves`).toBe(0)
  return (JSON.parse(result.stdout) as { owner: string }).owner
}

/** Every registered article, with its address and keywords, off the registry. */
const registeredArticles = (): readonly {
  readonly address: string
  readonly slug: string
  readonly keywords: readonly string[]
}[] =>
  SECTIONS.flatMap((section) =>
    section.articles.map((article) => ({
      address: `${section.slug}/${article.slug}`,
      slug: article.slug,
      keywords: article.keywords,
    }))
  )

/** The registered address of a use case, by its file slug. */
const useCaseAddress = (slug: string): string => {
  const found = registeredArticles().find(
    (article) => article.address.startsWith('use-cases-') && article.slug === slug
  )
  expect(found, `use case ${slug} is registered`).toBeDefined()
  return found!.address
}

/** The use cases and the request sentences each lists in its own body. */
const useCaseRequestSentences = async (): Promise<
  readonly { readonly slug: string; readonly sentences: readonly string[] }[]
> => {
  const directory = join(process.cwd(), 'src', 'docs', 'use-cases')
  const files = (await readdir(directory)).filter((name) => name.endsWith('.md')).toSorted()
  return Promise.all(
    files.map(async (file) => {
      const body = await readFile(join(directory, file), 'utf8')
      const line = body.split('\n').find((text) => text.startsWith('Use when the person asks:'))
      return {
        slug: file.replace(/\.md$/, ''),
        sentences: [...(line ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1]!),
      }
    })
  )
}

/** The plain answer to a request nothing covers. */
const NOTHING_COVERS = /Nothing in the manual covers/

/** The context budget an answer must fit (ADR-092 D4). */
const ANSWER_BUDGET_BYTES = 4096

/**
 * HELD OUT. Written to measure criterion 012, never to design from. Each
 * intent request names a use case in words its page does not use; each path
 * is an option `sovrium docs config` resolves; each "nothing" request is a
 * thing Sovrium does not do.
 */
const HELD_OUT_REQUESTS: {
  readonly intent: readonly { readonly request: string; readonly useCase: string }[]
  readonly optionPaths: readonly string[]
  readonly nothingCovers: readonly string[]
} = {
  intent: [
    { request: 'email customers whose bills are late', useCase: 'overdue-invoice-reminder' },
    {
      request: 'track whether each job is planned, in progress or finished',
      useCase: 'project-status',
    },
    {
      request: 'managers only should view the wages column',
      useCase: 'only-managers-see-salaries',
    },
    { request: 'upload our logo and set the business name', useCase: 'logo-and-app-name' },
    { request: 'a form on my site so people can reach us', useCase: 'contact-form' },
    { request: 'move deals between columns', useCase: 'deals-board-by-stage' },
    { request: 'notify our Slack channel about new sales', useCase: 'slack-message-when-deal-won' },
    {
      request: 'my auditor may look at records but never edit them',
      useCase: 'accountant-read-only',
    },
    {
      request: 'the same email address cannot be entered twice',
      useCase: 'no-duplicate-customers',
    },
    { request: 'bar chart of turnover each month', useCase: 'sales-chart-by-month' },
    { request: 'pick our brand font and main colour', useCase: 'brand-colours-and-font' },
    { request: 'agenda view of client meetings', useCase: 'appointments-calendar' },
    { request: 'let applicants attach a resume', useCase: 'job-application-with-cv' },
    { request: 'save the finish date when a job is completed', useCase: 'stamp-date-when-done' },
    {
      request: 'salespeople see only the clients they own',
      useCase: 'staff-see-only-their-own-records',
    },
    { request: 'compute the price including VAT', useCase: 'price-with-vat' },
    { request: "every Monday email me last week's figures", useCase: 'weekly-summary-email' },
    {
      request: 'ask buyers for a review after their order ships',
      useCase: 'review-request-after-delivery',
    },
    {
      request: 'an email to me each time someone places an order',
      useCase: 'email-me-on-new-order',
    },
    {
      request: 'attendees sign up for an event and receive a confirmation',
      useCase: 'event-registration-with-confirmation',
    },
    { request: 'list of tasks past their due date', useCase: 'late-tasks-view' },
    {
      request: 'store a signed agreement on each customer record',
      useCase: 'attach-contract-to-client',
    },
    { request: 'count the orders of every client', useCase: 'orders-count-per-customer' },
    { request: 'one-sentence summary of meeting notes', useCase: 'ai-summary-of-notes' },
    {
      request: 'nobody outside the company can create an account',
      useCase: 'team-only-sign-in',
    },
    { request: 'a front page that introduces my company', useCase: 'business-home-page' },
    { request: 'show products as picture cards', useCase: 'product-photos-gallery' },
    {
      request: 'revenue this month and open deals on one screen',
      useCase: 'dashboard-key-figures',
    },
    { request: 'a table screen listing every customer', useCase: 'clients-page' },
    { request: 'which client bought what', useCase: 'customers-and-their-orders' },
  ],
  optionPaths: [
    'pages[].meta.title',
    'tables[].permissions',
    'languages.default',
    'buckets[].maxFileSize',
    'automations[].trigger',
  ],
  nothingCovers: [
    'record my screen as a video',
    'mine bitcoin on the server',
    'order a pizza for the team',
    "predict tomorrow's weather",
    'translate a podcast into Spanish',
  ],
}

test.describe("US-CLI-DOCS-INTENT-SEARCH: find the page from the person's words", () => {
  // ── @spec tests ────────────────────────────────────────────────────────────

  test(
    'CLI-DOCS-INTENT-SEARCH-001: should match a request word by word so a request worded unlike any page finds its use case first',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The overdue invoice use case, whose body never says this sentence
      const wanted = useCaseAddress('overdue-invoice-reminder')
      const body = await readFile(
        join(process.cwd(), 'src', 'docs', 'use-cases', 'overdue-invoice-reminder.md'),
        'utf8'
      )
      const request = 'email a reminder for each overdue invoice'
      expect(body.toLowerCase()).not.toContain(request)

      // WHEN: The AI passes the person's request as they said it
      const answer = await searchAsJson(request)

      // THEN: The use case comes first, found by its words rather than by the phrase
      expect(answer.exitCode).toBe(0)
      expect(answer.hits[0]).toBe(wanted)
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-002: should find the page written with a base form from a plural or another form of the word',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A use case titled "Overdue invoice reminder", in the singular
      const wanted = useCaseAddress('overdue-invoice-reminder')

      // WHEN: The request says "invoices" and "reminders"
      const plural = await searchAsJson('overdue invoices')
      const reminders = await searchAsJson('invoice reminders')

      // THEN: Both forms find the page the singular names
      expect(plural.exitCode).toBe(0)
      expect(plural.hits[0]).toBe(wanted)
      expect(reminders.exitCode).toBe(0)
      expect(reminders.hits[0]).toBe(wanted)
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-003: should find first the article whose keywords list a business synonym of the request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The read-only accountant use case declares "bookkeeper" beside itself,
      // among its own keywords in its section manifest, and nowhere else
      const wanted = useCaseAddress('accountant-read-only')
      const declaring = registeredArticles().filter((article) =>
        article.keywords.some((keyword) => keyword.toLowerCase() === 'bookkeeper')
      )
      expect(declaring.map((article) => article.address)).toEqual([wanted])

      // WHEN: The person says "bookkeeper", a word the page's prose never uses
      const answer = await searchAsJson('give my bookkeeper a look-only access')

      // THEN: The use case that declares the synonym comes first
      expect(answer.exitCode).toBe(0)
      expect(answer.hits[0]).toBe(wanted)
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-004: should read a misspelled word as the manual word one edit away and say so, never correcting a known word or a quoted phrase',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: "overdeu" is a word the manual never uses, one swap from "overdue"
      const wanted = useCaseAddress('overdue-invoice-reminder')

      // WHEN: The request carries the typo
      const typo = await searchAsJson('overdeu invoice')
      const typoAsMarkdown = await captureCliCommand('docs', ['search', 'overdeu invoice'])

      // THEN: The page comes first and the answer names the correction, in JSON and in Markdown
      expect(typo.exitCode).toBe(0)
      expect(typo.hits[0]).toBe(wanted)
      expect(typo.didYouMean).toBe('overdue invoice')
      expect(typoAsMarkdown.exitCode).toBe(0)
      expect(typoAsMarkdown.stdout).toContain('Did you mean "overdue invoice"?')

      // WHEN: Every word of the request is a word the manual uses
      const known = await searchAsJson('overdue invoice')

      // THEN: Nothing is corrected, so nothing is offered as a correction
      expect(known.exitCode).toBe(0)
      expect(known.hits[0]).toBe(wanted)
      expect(known.didYouMean).toBeUndefined()

      // WHEN: The typo is inside a quoted phrase, meant as typed
      const quoted = await captureCliCommand('docs', ['search', '"overdeu invoice"'])

      // THEN: It is not corrected: no correction is offered
      expect(`${quoted.stdout}${quoted.stderr}`).not.toContain('Did you mean')
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-005: should list the use case before the reference articles that also match a request in plain words',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A weekly summary use case, and reference articles about email and schedules
      const wanted = useCaseAddress('weekly-summary-email')

      // WHEN: The person asks in plain words
      const answer = await searchAsJson('send an email every week')

      // THEN: The use case is first, and reference articles still follow it,
      // so the order is a ranking rather than a filter
      expect(answer.exitCode).toBe(0)
      expect(answer.hits[0]).toBe(wanted)
      expect(answer.hits.slice(1).some((address) => !address.startsWith('use-cases-'))).toBe(true)
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-006: should list first the article that documents an option named exactly',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The articles `sovrium docs config` names as the owners of two options
      const destructiveOwner = await ownerOfOption('tables[].allowDestructive')
      const llmsOwner = await ownerOfOption('llms.full')

      // WHEN: The AI searches an option's name and an option's path, as written in config
      const byName = await searchAsJson('allowDestructive')
      const byPath = await searchAsJson('llms.full')

      // THEN: Each owner comes first, ahead of the pages that mention the option in passing
      expect(byName.exitCode).toBe(0)
      expect(byName.hits[0]).toBe(destructiveOwner)
      expect(byPath.exitCode).toBe(0)
      expect(byPath.hits[0]).toBe(llmsOwner)
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-007: should answer plainly with nothing, never an unrelated page, when the manual does not cover a request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two things Sovrium does not do, each sharing a word with some page
      for (const request of ['book a flight to Rome', 'play music in the background']) {
        // WHEN: The AI searches the request
        const result = await captureCliCommand('docs', ['search', request])

        // THEN: It is told nothing covers it, and that the manual is written in English
        expect(result.exitCode, request).toBe(1)
        expect(result.stderr, request).toMatch(NOTHING_COVERS)
        expect(result.stderr, request).toContain(request)
        expect(result.stderr, request).toMatch(/English/)
        expect(result.stdout, request).not.toMatch(/^## /m)
      }

      // THEN (positive control): a request the manual covers, run the same way, answers with a page
      const covered = await captureCliCommand('docs', ['search', 'send an email every week'])
      expect(covered.exitCode).toBe(0)
      expect(covered.stdout).toMatch(/^## /m)
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-008: should either find the page or answer with nothing for a request in French, never an unrelated page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two French requests and the English pages that answer them
      const requests = [
        {
          french: 'relancer les factures impayées',
          english: 'send a reminder email when an invoice is overdue',
          useCase: 'overdue-invoice-reminder',
        },
        {
          french: 'seuls les managers voient les salaires',
          english: 'only managers can see salaries',
          useCase: 'only-managers-see-salaries',
        },
      ]

      for (const { french, english, useCase } of requests) {
        const wanted = useCaseAddress(useCase)

        // WHEN: The AI passes the French request untranslated
        const answer = await searchAsJson(french)

        // THEN: Either the right page comes first, or the plain answer tells it to search in English
        if (answer.exitCode === 0) {
          expect(answer.hits[0], french).toBe(wanted)
        } else {
          expect(answer.exitCode, french).toBe(1)
          expect(answer.stderr, french).toMatch(NOTHING_COVERS)
          expect(answer.stderr, french).toMatch(/English/)
        }

        // THEN (positive control): the same request in English finds the page
        const translated = await searchAsJson(english)
        expect(translated.hits[0], english).toBe(wanted)
      }
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-009: should answer in at most 4096 bytes in Markdown and in JSON however broad the request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Words found in hundreds of articles, a variable named everywhere, and a long request
      const requests = [
        'page',
        'field',
        'automation',
        'email',
        'DATABASE_URL',
        'I want a page that lists my clients with their email and phone and the date of their last order',
      ]

      for (const request of requests) {
        // WHEN: The AI searches it, in the default Markdown and in JSON
        const markdown = await captureCliCommand('docs', ['search', request])
        const json = await captureCliCommand('docs', ['search', request, '--format', 'json'])

        // THEN: Both answer with at least one page and fit the context budget
        expect(markdown.exitCode, request).toBe(0)
        expect(markdown.stdout, request).toMatch(/^## /m)
        expect(Buffer.byteLength(markdown.stdout, 'utf8'), request).toBeLessThanOrEqual(
          ANSWER_BUDGET_BYTES
        )
        expect(json.exitCode, request).toBe(0)
        expect(Buffer.byteLength(json.stdout, 'utf8'), request).toBeLessThanOrEqual(
          ANSWER_BUDGET_BYTES
        )
      }
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-010: should answer a request from an empty directory with no environment, the same bytes on every run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty directory, no config, no database, no network settings
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-docs-intent-'))
      try {
        const wanted = useCaseAddress('overdue-invoice-reminder')

        // WHEN: The same request is searched twice
        const first = await searchAsJson('overdue invoices', { cwd: emptyDir, clearEnv: true })
        const second = await searchAsJson('overdue invoices', { cwd: emptyDir, clearEnv: true })

        // THEN: It answers with the page, reaching for nothing outside the binary, byte for byte the same
        expect(first.exitCode).toBe(0)
        expect(first.hits[0]).toBe(wanted)
        expect(first.stderr).toBe('')
        expect(second.stdout).toBe(first.stdout)
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-011: should find first the use case of every request sentence a use case lists',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: Every use case and the request sentences its own body lists
      const useCases = await useCaseRequestSentences()
      expect(useCases.length).toBeGreaterThanOrEqual(30)

      for (const { slug, sentences } of useCases) {
        const wanted = useCaseAddress(slug)
        expect(sentences.length, `${slug} lists the person's requests`).toBeGreaterThan(0)

        for (const sentence of sentences) {
          // WHEN: The AI passes that sentence
          const answer = await searchAsJson(sentence)

          // THEN: The use case that lists it comes first
          expect(answer.hits[0], sentence).toBe(wanted)
        }
      }
    }
  )

  test.fixme(
    'CLI-DOCS-INTENT-SEARCH-012: should find the right page first for at least four in five requests kept apart from every design example',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: The held-out list: 30 requests in other words, 5 option paths, 5 things Sovrium does not do
      const misses: string[] = []
      let first = 0
      let topThree = 0

      // WHEN: Each intent request is searched
      for (const { request, useCase } of HELD_OUT_REQUESTS.intent) {
        const answer = await searchAsJson(request)
        const rank = answer.hits.indexOf(useCaseAddress(useCase))
        if (rank === 0) first += 1
        if (rank >= 0 && rank < 3) topThree += 1
        if (rank !== 0) misses.push(`${request} -> ${answer.hits[0] ?? 'nothing'}`)
        expect(Buffer.byteLength(answer.stdout, 'utf8'), request).toBeLessThanOrEqual(
          ANSWER_BUDGET_BYTES
        )
      }

      // THEN: The use case is first for at least 24 of 30, in the first three for at least 27
      expect(first, `first for ${first}/30; misses:\n${misses.join('\n')}`).toBeGreaterThanOrEqual(
        24
      )
      expect(topThree, `top three for ${topThree}/30`).toBeGreaterThanOrEqual(27)

      // WHEN / THEN: Each option path lists its owning article first
      for (const path of HELD_OUT_REQUESTS.optionPaths) {
        const owner = await ownerOfOption(path)
        const answer = await searchAsJson(path)
        expect(answer.hits[0], path).toBe(owner)
      }

      // WHEN / THEN: Each thing Sovrium does not do gets the plain answer, never a page
      for (const request of HELD_OUT_REQUESTS.nothingCovers) {
        const result = await captureCliCommand('docs', ['search', request])
        expect(result.exitCode, request).toBe(1)
        expect(result.stderr, request).toMatch(NOTHING_COVERS)
      }
    }
  )

  test(
    'CLI-DOCS-INTENT-SEARCH-013: should find nothing for a request about something else whose word is one letter from a common word, the correction never making it easier to cover',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two things Sovrium does not do. "rain" and "goat" are words no
      // page uses, each one letter from a word many pages use ("ran", "goal"),
      // so the search reads them as those words. The same requests with a word
      // nothing is one letter from ("snow", "horse") already find nothing.
      for (const [request, control] of [
        ['will it rain on Monday', 'will it snow on Monday'],
        ['feed the goat', 'feed the horse'],
      ] as const) {
        // WHEN: The AI searches the request, and the same request with the uncorrected word
        const result = await captureCliCommand('docs', ['search', request])
        const uncorrected = await captureCliCommand('docs', ['search', control])

        // THEN: Both get the plain answer: the guess did not turn a refusal into a page
        expect(uncorrected.exitCode, control).toBe(1)
        expect(result.exitCode, request).toBe(1)
        expect(result.stderr, request).toMatch(NOTHING_COVERS)
        expect(result.stdout, request).not.toMatch(/^## /m)
        expect(result.stdout, request).not.toContain('Did you mean')
      }

      // THEN (positive control): a guess onto a word few pages use still finds its page, and says so
      const typo = await searchAsJson('overdeu invoice')
      expect(typo.exitCode).toBe(0)
      expect(typo.hits[0]).toBe(useCaseAddress('overdue-invoice-reminder'))
      expect(typo.didYouMean).toBe('overdue invoice')
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    "CLI-DOCS-INTENT-SEARCH-REGRESSION: an AI passes a person's request and reads the page that answers it, offline",
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)

      await test.step('CLI-DOCS-INTENT-SEARCH-001: a request worded unlike any page finds its use case first', async () => {
        const answer = await searchAsJson('email a reminder for each overdue invoice')
        expect(answer.exitCode).toBe(0)
        expect(answer.hits[0]).toBe(useCaseAddress('overdue-invoice-reminder'))
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-002: a plural or another form of a word finds the base form', async () => {
        const wanted = useCaseAddress('overdue-invoice-reminder')
        const plural = await searchAsJson('overdue invoices')
        const reminders = await searchAsJson('invoice reminders')
        expect(plural.hits[0]).toBe(wanted)
        expect(reminders.hits[0]).toBe(wanted)
      })

      await test.step("CLI-DOCS-INTENT-SEARCH-003: a synonym declared among an article's keywords finds that article first", async () => {
        const wanted = useCaseAddress('accountant-read-only')
        const declaring = registeredArticles().filter((article) =>
          article.keywords.some((keyword) => keyword.toLowerCase() === 'bookkeeper')
        )
        expect(declaring.map((article) => article.address)).toEqual([wanted])
        const answer = await searchAsJson('give my bookkeeper a look-only access')
        expect(answer.hits[0]).toBe(wanted)
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-004: a typo is corrected and said; a known word and a quoted phrase are not', async () => {
        const wanted = useCaseAddress('overdue-invoice-reminder')
        const typo = await searchAsJson('overdeu invoice')
        expect(typo.hits[0]).toBe(wanted)
        expect(typo.didYouMean).toBe('overdue invoice')
        const typoAsMarkdown = await captureCliCommand('docs', ['search', 'overdeu invoice'])
        expect(typoAsMarkdown.stdout).toContain('Did you mean "overdue invoice"?')
        const known = await searchAsJson('overdue invoice')
        expect(known.didYouMean).toBeUndefined()
        const quoted = await captureCliCommand('docs', ['search', '"overdeu invoice"'])
        expect(`${quoted.stdout}${quoted.stderr}`).not.toContain('Did you mean')
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-005: the use case comes before the reference articles that also match', async () => {
        const answer = await searchAsJson('send an email every week')
        expect(answer.hits[0]).toBe(useCaseAddress('weekly-summary-email'))
        expect(answer.hits.slice(1).some((address) => !address.startsWith('use-cases-'))).toBe(true)
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-006: an exact option path or name lists its owning article first', async () => {
        const byName = await searchAsJson('allowDestructive')
        const byPath = await searchAsJson('llms.full')
        expect(byName.hits[0]).toBe(await ownerOfOption('tables[].allowDestructive'))
        expect(byPath.hits[0]).toBe(await ownerOfOption('llms.full'))
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-007: a request the manual does not cover is answered plainly with nothing', async () => {
        for (const request of ['book a flight to Rome', 'play music in the background']) {
          const result = await captureCliCommand('docs', ['search', request])
          expect(result.exitCode, request).toBe(1)
          expect(result.stderr, request).toMatch(NOTHING_COVERS)
          expect(result.stderr, request).toContain(request)
          expect(result.stderr, request).toMatch(/English/)
        }
        const covered = await captureCliCommand('docs', ['search', 'send an email every week'])
        expect(covered.exitCode).toBe(0)
        expect(covered.stdout).toMatch(/^## /m)
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-008: a French request finds the page or is answered with nothing', async () => {
        const wanted = useCaseAddress('overdue-invoice-reminder')
        const answer = await searchAsJson('relancer les factures impayées')
        if (answer.exitCode === 0) expect(answer.hits[0]).toBe(wanted)
        else expect(answer.stderr).toMatch(/English/)
        const translated = await searchAsJson('send a reminder email when an invoice is overdue')
        expect(translated.hits[0]).toBe(wanted)
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-009: an answer is at most 4096 bytes in Markdown and in JSON', async () => {
        for (const request of ['page', 'DATABASE_URL']) {
          const markdown = await captureCliCommand('docs', ['search', request])
          const json = await captureCliCommand('docs', ['search', request, '--format', 'json'])
          expect(markdown.stdout, request).toMatch(/^## /m)
          expect(Buffer.byteLength(markdown.stdout, 'utf8'), request).toBeLessThanOrEqual(
            ANSWER_BUDGET_BYTES
          )
          expect(Buffer.byteLength(json.stdout, 'utf8'), request).toBeLessThanOrEqual(
            ANSWER_BUDGET_BYTES
          )
        }
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-010: a request answers from an empty directory, the same bytes twice', async () => {
        const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-docs-intent-'))
        try {
          const first = await searchAsJson('overdue invoices', { cwd: emptyDir, clearEnv: true })
          const second = await searchAsJson('overdue invoices', { cwd: emptyDir, clearEnv: true })
          expect(first.hits[0]).toBe(useCaseAddress('overdue-invoice-reminder'))
          expect(first.stderr).toBe('')
          expect(second.stdout).toBe(first.stdout)
        } finally {
          await rm(emptyDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-011: every request sentence a use case lists finds that use case first', async () => {
        const useCases = await useCaseRequestSentences()
        expect(useCases.length).toBeGreaterThanOrEqual(30)
        for (const { slug, sentences } of useCases) {
          const wanted = useCaseAddress(slug)
          expect(sentences.length, `${slug} lists the person's requests`).toBeGreaterThan(0)
          for (const sentence of sentences) {
            const answer = await searchAsJson(sentence)
            expect(answer.hits[0], sentence).toBe(wanted)
          }
        }
      })

      await test.step('CLI-DOCS-INTENT-SEARCH-013: a word read as a common word never turns a refusal into a page', async () => {
        for (const [request, control] of [
          ['will it rain on Monday', 'will it snow on Monday'],
          ['feed the goat', 'feed the horse'],
        ] as const) {
          const result = await captureCliCommand('docs', ['search', request])
          const uncorrected = await captureCliCommand('docs', ['search', control])
          expect(uncorrected.exitCode, control).toBe(1)
          expect(result.exitCode, request).toBe(1)
          expect(result.stderr, request).toMatch(NOTHING_COVERS)
          expect(result.stdout, request).not.toMatch(/^## /m)
          expect(result.stdout, request).not.toContain('Did you mean')
        }
        const typo = await searchAsJson('overdeu invoice')
        expect(typo.exitCode).toBe(0)
        expect(typo.hits[0]).toBe(useCaseAddress('overdue-invoice-reminder'))
        expect(typo.didYouMean).toBe('overdue invoice')
      })
    }
  )
})
