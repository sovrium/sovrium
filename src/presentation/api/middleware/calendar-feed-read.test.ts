/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchesCalendarFeedRead, matchesViewFeedRead } from './calendar-feed-read'

const token = 'a'.repeat(64)
const feed = `/api/tables/meetings/calendar-feed/${token}.ics`

describe('matchesCalendarFeedRead', () => {
  test('admits a GET of a feed address, and a HEAD probing it', () => {
    expect(matchesCalendarFeedRead('GET', feed)).toBe(true)
    expect(matchesCalendarFeedRead('HEAD', feed)).toBe(true)
  })

  test('admits no other method, OPTIONS included', () => {
    for (const method of ['OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'get', 'head']) {
      expect(matchesCalendarFeedRead(method, feed)).toBe(false)
    }
  })

  test('refuses the token routes, which need a session', () => {
    expect(matchesCalendarFeedRead('GET', '/api/tables/meetings/calendar-feed/token')).toBe(false)
    expect(matchesCalendarFeedRead('HEAD', '/api/tables/meetings/calendar-feed/token')).toBe(false)
    expect(matchesCalendarFeedRead('POST', '/api/tables/meetings/calendar-feed/token')).toBe(false)
  })

  test('refuses a trailing segment, a trailing slash or a query-less extension elsewhere', () => {
    for (const path of [
      `${feed}/`,
      `${feed}/records`,
      `/api/tables/meetings/calendar-feed/${token}.ics.json`,
      `/api/tables/meetings/calendar-feed/${token}`,
      `/api/tables/meetings/calendar-feed/`,
      `/api/tables/meetings/calendar-feed/.ics/x`,
    ]) {
      expect(matchesCalendarFeedRead('GET', path)).toBe(false)
      expect(matchesCalendarFeedRead('HEAD', path)).toBe(false)
    }
  })

  test('refuses `.ics` on every other route of the table API', () => {
    for (const path of [
      '/api/tables/meetings/records/1.ics',
      '/api/tables/meetings/records.ics',
      '/api/tables/meetings.ics',
      '/api/tables/meetings/views/v/records/x.ics',
      '/api/tables/meetings/records/1/comments/x.ics',
      '/api/tables/meetings/a/calendar-feed/x.ics',
      '/api/tables/calendar-feed/x.ics',
    ]) {
      expect(matchesCalendarFeedRead('GET', path)).toBe(false)
      expect(matchesCalendarFeedRead('HEAD', path)).toBe(false)
    }
  })

  test('refuses a path the router would not route to the feed: letter case, doubled or missing slashes', () => {
    for (const path of [
      `/API/tables/meetings/calendar-feed/${token}.ics`,
      `/api/tables/meetings/Calendar-Feed/${token}.ics`,
      `/api/tables/meetings/calendar-feed/${token}.ICS`,
      `//api/tables/meetings/calendar-feed/${token}.ics`,
      `/api/tables//calendar-feed/${token}.ics`,
      `/api/tables/meetings/calendar-feed//${token}.ics`,
      `api/tables/meetings/calendar-feed/${token}.ics`,
    ]) {
      expect(matchesCalendarFeedRead('GET', path)).toBe(false)
    }
  })

  test('a traversal or an encoded slash stays one segment, which only the feed route answers', () => {
    // The router routes on this same path: `..` is not collapsed and `%2F` is
    // not decoded, so each of these reaches the feed handler, whose token
    // shape check answers 404 — never another table route.
    expect(
      matchesCalendarFeedRead('GET', '/api/tables/meetings/calendar-feed/..%2Frecords.ics')
    ).toBe(true)
    expect(matchesCalendarFeedRead('GET', '/api/tables/..%2F..%2Fadmin/calendar-feed/x.ics')).toBe(
      true
    )
    expect(
      matchesCalendarFeedRead('GET', '/api/tables/meetings/../records/calendar-feed/x.ics')
    ).toBe(false)
  })
})

describe('matchesViewFeedRead', () => {
  test('a GET or HEAD of a view feed in either format', () => {
    for (const file of ['feed.csv', 'feed.xlsx']) {
      expect(matchesViewFeedRead('GET', `/api/tables/t/views/v/${file}`)).toBe(true)
      expect(matchesViewFeedRead('HEAD', `/api/tables/t/views/v/${file}`)).toBe(true)
    }
  })

  test('nothing else under the views', () => {
    expect(matchesViewFeedRead('POST', '/api/tables/t/views/v/feed.csv')).toBe(false)
    expect(matchesViewFeedRead('GET', '/api/tables/t/views/v/records')).toBe(false)
    expect(matchesViewFeedRead('GET', '/api/tables/t/views/v/feed.json')).toBe(false)
    expect(matchesViewFeedRead('GET', '/api/tables/t/views/v/x/feed.csv')).toBe(false)
  })
})

describe('matchesViewFeedRead, exactly the feed address', () => {
  const viewFeed = '/api/tables/registrations/views/confirmed/feed.csv'

  test('admits a GET or HEAD of a CSV or workbook feed, and nothing else', () => {
    expect(matchesViewFeedRead('GET', viewFeed)).toBe(true)
    expect(matchesViewFeedRead('HEAD', viewFeed.replace('.csv', '.xlsx'))).toBe(true)
    expect(matchesViewFeedRead('POST', viewFeed)).toBe(false)
  })

  test('lets no other route skip the session gate: a trailing segment, a case, a view or table named feed.csv', () => {
    for (const path of [
      `${viewFeed}/`,
      `${viewFeed}/records`,
      '/api/tables/registrations/views/confirmed/FEED.CSV',
      '/api/tables/registrations/views/confirmed/feed.CSV',
      '/api/tables/registrations/views/feed.csv',
      '/api/tables/registrations/views/feed.csv/records',
      '/api/tables/feed.csv/records',
      '/api/tables/registrations/views/confirmed/feed%2Ecsv',
      '/api/tables/registrations/views/confirmed/feed.json',
      '/api/tables/registrations/views/confirmed/records/feed.csv',
      '/api/tables/registrations/records/feed.csv',
    ]) {
      expect(matchesViewFeedRead('GET', path)).toBe(false)
    }
  })
})
