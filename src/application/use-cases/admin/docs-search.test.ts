/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DOCS_SEARCH_ANSWER_BYTES,
  DOCS_SEARCH_RESULT_CAP,
  renderSearchAnswer,
  renderSearchResults,
  searchDocs,
} from '@/application/use-cases/admin/docs-search'
import type { SearchableArticle } from '@/application/use-cases/admin/docs-search'

const article = (
  overrides: Partial<SearchableArticle> & { readonly address: string }
): SearchableArticle => ({
  title: overrides.address,
  description: '',
  keywords: [],
  body: '',
  ...overrides,
})

const addresses = (articles: readonly SearchableArticle[], query: string): readonly string[] =>
  searchDocs(articles, query).hits.map((hit) => hit.address)

/** Reference pages that mention common words, so a word's weight means something. */
const FILLER: readonly SearchableArticle[] = Array.from({ length: 12 }, (_unused, index) =>
  article({
    address: `reference/page-${String(index).padStart(2, '0')}`,
    title: `Reference page ${index}`,
    body: 'An email is sent by an automation. A table holds records. A page shows them.',
  })
)

const OVERDUE = article({
  address: 'use-cases-automations/overdue-invoice-reminder',
  title: 'Overdue invoice reminder',
  description: 'Every weekday morning, email each client whose invoice is past due and unpaid.',
  keywords: ['use case', 'reminder', 'overdue', 'invoice', 'chase'],
  body: 'Use when the person asks: "send a reminder email when an invoice is overdue".\n\nA daily automation emails each one.',
})

const EMAIL_REFERENCE = article({
  address: 'automation-actions/email',
  title: 'Send an email',
  description: 'The email action of an automation, sent once or every week.',
  keywords: ['email', 'send'],
  body: 'Sends one email per record, weekly or daily.',
})

const WEEKLY = article({
  address: 'use-cases-automations/weekly-summary-email',
  title: 'Weekly summary email',
  description: 'Every Monday, email the team a summary of last week.',
  keywords: ['use case', 'weekly', 'summary', 'email'],
  body: 'Use when the person asks: "send me a summary every Monday".\n\nA cron automation.',
})

const CORPUS: readonly SearchableArticle[] = [...FILLER, OVERDUE, EMAIL_REFERENCE, WEEKLY]

describe('a request read word by word', () => {
  test('words match in any order, so a sentence no page contains still finds the page', () => {
    expect(addresses(CORPUS, 'email a reminder for each overdue invoice')[0]).toBe(OVERDUE.address)
    expect(addresses(CORPUS, 'invoice overdue')[0]).toBe(OVERDUE.address)
  })

  test('a plural or another form of a word finds the page written with its base form', () => {
    expect(addresses(CORPUS, 'overdue invoices')[0]).toBe(OVERDUE.address)
    expect(addresses(CORPUS, 'invoice reminders')[0]).toBe(OVERDUE.address)
  })

  test('a keyword finds its article, so a synonym is declared beside the page it serves', () => {
    expect(addresses(CORPUS, 'chase invoices')[0]).toBe(OVERDUE.address)
  })

  test('a use case comes before the reference articles that also match', () => {
    const found = addresses(CORPUS, 'send an email every week')
    expect(found[0]).toBe(WEEKLY.address)
    expect(found).toContain(EMAIL_REFERENCE.address)
  })

  test('sharing one word with a page is not covering a request', () => {
    // `invoice` is on a page; `flight` and `rome` are nowhere. The answer is
    // nothing, never the nearest page.
    expect(searchDocs(CORPUS, 'book an invoice flight to Rome').hits).toEqual([])
  })

  test('a reference page that only mentions the words in passing is not offered', () => {
    // `video` is what the page is about; `host`, `call` and `client` are only
    // in its body. It is not about a video call, and a small model trusting it
    // would promise one.
    const media = article({
      address: 'components/media',
      title: 'Media components',
      keywords: ['video', 'audio'],
      body: 'Embed a video. Host the file anywhere; a client can call its address.',
    })
    expect(searchDocs([...CORPUS, media], 'host a video call with a client').hits).toEqual([])
  })

  test('a reference page whose title, keywords or description carry the request is offered', () => {
    const calls = article({
      address: 'guides/video-calls',
      title: 'Video calls',
      description: 'Host a call with a client from the app.',
      body: 'Start one from a record.',
    })
    expect(addresses([...CORPUS, calls], 'host a video call with a client')).toEqual([
      calls.address,
    ])
  })

  test('a reference page whose body writes the request whole is offered', () => {
    const submissions = article({
      address: 'forms/submissions',
      title: 'Form submissions',
      body: 'To embed a form on a page, name it with formRef.',
    })
    expect(addresses([...CORPUS, submissions], 'embed a form')).toEqual([submissions.address])
  })

  test('a use case found only through its body is not offered', () => {
    // A use case's body counts whole, but the page must still be ABOUT part
    // of the request: these words are a note on another subject.
    const clients = article({
      address: 'use-cases-pages/clients-page',
      title: 'Clients page',
      keywords: ['use case', 'clients', 'grid'],
      body: 'Use when the person asks: "list my clients in a grid".\n\nRemove the background colour of the photos column.',
    })
    expect(searchDocs([...CORPUS, clients], 'remove the background from my photos').hits).toEqual(
      []
    )
    expect(addresses([...CORPUS, clients], 'a grid of my clients')[0]).toBe(clients.address)
  })

  test('an empty query matches nothing rather than everything', () => {
    // The caller reports that as a refusal. Returning the whole manual for a
    // blank query would be the "confident wrong answer" shape.
    expect(searchDocs(CORPUS, '   ').hits).toEqual([])
  })
})

describe('a misspelled word', () => {
  test('is read as the manual word one edit away, and the answer says so', () => {
    const answer = searchDocs(CORPUS, 'overdeu invoice')
    expect(answer.hits[0]?.address).toBe(OVERDUE.address)
    expect(answer.didYouMean).toBe('overdue invoice')
  })

  test('a word the manual uses is never corrected', () => {
    expect(searchDocs(CORPUS, 'overdue invoice').didYouMean).toBeUndefined()
  })

  test('a quoted phrase is searched as typed, never corrected', () => {
    const answer = searchDocs(CORPUS, '"overdeu invoice"')
    expect(answer.didYouMean).toBeUndefined()
    expect(answer.hits).toEqual([])
  })

  test('the first two letters are never changed', () => {
    expect(searchDocs(CORPUS, 'ovredue invoice').didYouMean).toBe('overdue invoice')
    expect(searchDocs(CORPUS, 'voerdue invoice').didYouMean).toBeUndefined()
  })

  test('read as a common word, it never lets a page cover the rest of the request', () => {
    // "tablr" is read as "table", a word most pages use: the weekly page covers
    // "weekly" alone, so the guess must not shrink what it has to cover.
    const answer = searchDocs(CORPUS, 'weekly tablr')
    expect(answer.hits).toEqual([])
    expect(answer.didYouMean).toBeUndefined()
  })

  test('read as a word few pages use, it still finds the page that uses it', () => {
    const answer = searchDocs(CORPUS, 'weekly sumary')
    expect(answer.didYouMean).toBe('weekly summary')
    expect(answer.hits[0]?.address).toBe(WEEKLY.address)
  })

  test('a page found through it must be about the other words too', () => {
    // "goat" is read as "goal". The goals page is about goals, and only its
    // body mentions feeding, a word most pages use: it does not answer
    // "feed the goat".
    const feeding = FILLER.map((page) => ({ ...page, body: `${page.body} Feed it a record.` }))
    const goals = article({
      address: 'automation-actions/goals',
      title: 'Goals',
      description: 'Give an agent a goal to reach.',
      keywords: ['goal', 'target'],
      body: 'Feed the agent a goal and a starting page.',
    })
    const corpus = [...feeding, OVERDUE, goals]
    const answer = searchDocs(corpus, 'feed the goat')
    expect(answer.hits).toEqual([])
    expect(answer.didYouMean).toBeUndefined()
    // The same guess beside a word the page is about still finds it.
    expect(addresses(corpus, 'agent goat')[0]).toBe(goals.address)
    expect(searchDocs(corpus, 'overdeu invoice').hits[0]?.address).toBe(OVERDUE.address)
  })
})

describe('an identifier typed alone', () => {
  test('is found whole in a table row, its excerpt showing it whole', () => {
    const body =
      '| Variable | Purpose |\n| --- | --- |\n| `SOVRIUM_PREVIEW_TOKEN` | Guards the preview. |'
    const [hit] = searchDocs([article({ address: 'c/env', body })], 'SOVRIUM_PREVIEW_TOKEN').hits
    expect(hit?.address).toBe('c/env')
    expect(hit?.inHeading).toBe(false)
    expect(hit?.excerpt).toContain('SOVRIUM_PREVIEW_TOKEN')
  })

  test('a snake_case option key is found whole in a table row', () => {
    const body = '| Key | Meaning |\n| --- | --- |\n| `site_name` | The og:site_name tag. |'
    const [hit] = searchDocs([article({ address: 'p/seo', body })], 'site_name').hits
    expect(hit?.address).toBe('p/seo')
    expect(hit?.excerpt).toContain('site_name')
  })

  test('is not found inside a longer name', () => {
    const body = 'Set `SOVRIUM_PREVIEW_TOKEN_FILE` instead.'
    expect(searchDocs([article({ address: 'c/env', body })], 'SOVRIUM_PREVIEW_TOKEN').hits).toEqual(
      []
    )
  })

  test('a heading hit outranks a body hit, and ties break on the address', () => {
    const corpus = [
      article({ address: 'z/aside', body: 'Mentions llms.txt once.' }),
      article({ address: 'b/one', body: 'llms.txt again.' }),
      article({ address: 'app-schema/llms-txt', title: 'Publish llms.txt' }),
    ]
    expect(addresses(corpus, 'llms.txt')).toEqual(['app-schema/llms-txt', 'b/one', 'z/aside'])
  })
})

describe('the owner of an exact option name', () => {
  test('comes first, even when the words never reach it', () => {
    const owner = article({ address: 'app-schema/llms-txt', title: 'Publish the AI index' })
    const passing = article({ address: 'cli-tools/docs', body: 'Try `llms.full`.' })
    const hits = searchDocs([passing, owner], 'llms.full', { owner: owner.address }).hits
    expect(hits.map((hit) => hit.address)).toEqual([owner.address, passing.address])
  })
})

describe('rendering the answer', () => {
  test('every hit carries the ADDRESS a reader types next, not only a title', () => {
    // A search result whose title a reader cannot turn into a command is a
    // dead end: an unknown address is a refusal, so guessing one from a title
    // fails. The address is the whole point of the result line.
    const rendered = renderSearchResults(
      'llms',
      searchDocs([article({ address: 'app-schema/llms-txt', title: 'Publish llms.txt' })], 'llms')
    )
    expect(rendered).toContain('`app-schema/llms-txt`')
    expect(rendered).toContain('Publish llms.txt')
    expect(rendered).toContain('sovrium docs <address>')
  })

  test('a correction opens the answer, in Markdown and in JSON', () => {
    const answer = searchDocs(CORPUS, 'overdeu invoice')
    expect(renderSearchAnswer('overdeu invoice', answer, 'markdown')).toStartWith(
      'Did you mean "overdue invoice"?'
    )
    expect(JSON.parse(renderSearchAnswer('overdeu invoice', answer, 'json'))).toMatchObject({
      didYouMean: 'overdue invoice',
    })
  })

  test('results are capped, so a broad word is still readable', () => {
    const many = Array.from({ length: DOCS_SEARCH_RESULT_CAP + 5 }, (_unused, index) =>
      article({ address: `s/a${String(index).padStart(2, '0')}`, title: `Needle ${index}` })
    )
    expect(searchDocs(many, 'needle').hits.length).toBe(DOCS_SEARCH_RESULT_CAP)
  })

  test('an answer fits the byte budget by dropping the last hits, never the first', () => {
    const long = 'needle '.repeat(400)
    const many = Array.from({ length: DOCS_SEARCH_RESULT_CAP }, (_unused, index) =>
      article({
        address: `s/a${index}`,
        title: `Needle ${'x'.repeat(600)} ${index}`,
        body: long,
      })
    )
    const answer = searchDocs(many, 'needle')
    for (const format of ['markdown', 'json'] as const) {
      const rendered = renderSearchAnswer('needle', answer, format)
      expect(Buffer.byteLength(rendered, 'utf8')).toBeLessThanOrEqual(DOCS_SEARCH_ANSWER_BYTES)
      expect(rendered).toContain('s/a0')
    }
  })
})
