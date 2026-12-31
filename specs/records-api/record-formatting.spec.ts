/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Display Formatting
 *
 * Covers currency, date/time, duration, attachment, and JSON serialization
 * formatting via the records API. Each acceptance criterion is exercised by a
 * dedicated @spec test; the @regression test consolidates the workflow.
 */

test.describe('US-RECORDS-API-RECORD-FORMATTING: Record Display Formatting', () => {
  // ── @spec tests — Currency formatting (001-006) ──────────────────────────

  test(
    'API-TABLES-RECORDS-FORMAT-001: formats currency with USD symbol',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a USD currency field containing a value
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD' }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery('INSERT INTO invoices (id, amount) VALUES (1, 1234.56)')
      // WHEN: Record is fetched with format=display
      const response = await request.get('/api/tables/1/records/1?format=display')
      // THEN: Amount is formatted as "$1,234.56"
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).toContain('$')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-002: formats currency with EUR symbol',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a EUR currency field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'EUR' }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery('INSERT INTO invoices (id, amount) VALUES (1, 999.00)')
      // WHEN: Record is fetched with format=display
      const response = await request.get('/api/tables/1/records/1?format=display')
      // THEN: Amount is formatted with EUR symbol
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).toMatch(/€|EUR/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-003: formats currency with custom decimal places',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A currency field configured with 0 decimal places
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD', precision: 0 }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery('INSERT INTO invoices (id, amount) VALUES (1, 1234.56)')
      // WHEN: Record is fetched with display format
      const response = await request.get('/api/tables/1/records/1?format=display')
      // THEN: Amount shows no decimal places
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).not.toContain('.')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-004: formats negative currency values',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A currency field with a negative value
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD' }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery('INSERT INTO invoices (id, amount) VALUES (1, -500.00)')
      // WHEN: Record is fetched
      const response = await request.get('/api/tables/1/records/1?format=display')
      // THEN: Negative value is properly formatted (e.g., -$500.00 or ($500.00))
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).toMatch(/-|\(/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-005: formats currency with thousand separators (US locale)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A large currency value in US locale
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD' }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery('INSERT INTO invoices (id, amount) VALUES (1, 1234567.89)')
      // WHEN: Record is fetched with display format
      const response = await request.get('/api/tables/1/records/1?format=display')
      // THEN: Thousands are separated by commas
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).toContain(',')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-006: formats currency with thousand separators and the configured symbol',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A large currency value in EU locale
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'EUR' }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery('INSERT INTO invoices (id, amount) VALUES (1, 1234567.89)')
      // WHEN: Record is fetched with display format
      const response = await request.get('/api/tables/1/records/1?format=display')
      // THEN: the amount is grouped and carries the field's configured currency
      // symbol. `locale` is NOT a query parameter the records API reads, so grouping is
      // locale-independent: US-style separators with the EUR symbol.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).toBe('€1,234,567.89')
    }
  )

  // ── @spec tests — Date and time formatting (007-011) ─────────────────────

  test(
    'API-TABLES-RECORDS-FORMAT-007: formats date in ISO format',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a datetime field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'events', fields: [{ id: 1, name: 'start_date', type: 'datetime' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO events (id, start_date) VALUES (1, '2025-06-15T10:30:00Z')")
      // WHEN: Record is fetched (default format is ISO)
      const response = await request.get('/api/tables/1/records/1')
      // THEN: Date is in ISO 8601 format
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.start_date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-008: formats date in US locale (MM/DD/YYYY)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A datetime field with a known value
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'events', fields: [{ id: 1, name: 'start_date', type: 'datetime' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO events (id, start_date) VALUES (1, '2025-06-15T10:30:00Z')")
      // WHEN: Record is fetched with US locale format
      const response = await request.get('/api/tables/1/records/1?format=display&locale=en-US')
      // THEN: Date is formatted as MM/DD/YYYY
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.start_date).toMatch(/06\/15\/2025|6\/15\/2025/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-009: formats date in EU locale (DD/MM/YYYY)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A datetime field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'events', fields: [{ id: 1, name: 'start_date', type: 'datetime' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO events (id, start_date) VALUES (1, '2025-06-15T10:30:00Z')")
      // WHEN: Record is fetched with EU locale format
      const response = await request.get('/api/tables/1/records/1?format=display&locale=de-DE')
      // THEN: Date is formatted as DD.MM.YYYY or DD/MM/YYYY
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.start_date).toMatch(/15/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-010: includes timezone offset in response',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A datetime field with timezone data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'events', fields: [{ id: 1, name: 'start_date', type: 'datetime' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        "INSERT INTO events (id, start_date) VALUES (1, '2025-06-15T10:30:00+02:00')"
      )
      // WHEN: Record is fetched
      const response = await request.get('/api/tables/1/records/1')
      // THEN: Response includes timezone information
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.start_date).toMatch(/[Z+-]\d{2}:?\d{2}|Z$/)
    }
  )

  // The SINGLE-RECORD route honours the `timezone` query parameter as the LIST route does. The list
  // route is the positive control below: it pins that the seeded instant is real and the formatter
  // can convert it, so a failure is never ambiguous between "the route drops the zone" and "nothing
  // was stored".
  //
  // Note the assertions read `fields.start_date` as a flat STRING. That is the
  // single-record envelope: `programs.ts` deliberately collapses
  // `{ value, displayValue }` down to `displayValue` on this route, and the currency/date siblings
  // above (`-001`…`-009`) all depend on it. The LIST route keeps the object — hence the two
  // different readers below. This criterion is about the ZONE, not the envelope; the other tests
  // pin that one.
  test(
    'API-TABLES-RECORDS-FORMAT-011: converts datetime to specified timezone',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: one instant stored in UTC
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'events', fields: [{ id: 1, name: 'start_date', type: 'datetime' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO events (id, start_date) VALUES (1, '2025-06-15T10:00:00Z')")

      const readOne = async (timezone: string): Promise<string> => {
        const response = await request.get(
          `/api/tables/1/records/1?format=display&timezone=${encodeURIComponent(timezone)}`
        )
        expect(response.status()).toBe(200)
        return (await response.json()).fields.start_date
      }
      const readViaList = async (timezone: string) => {
        const response = await request.get(
          `/api/tables/1/records?format=display&timezone=${encodeURIComponent(timezone)}`
        )
        expect(response.status()).toBe(200)
        return (await response.json()).records[0].fields.start_date
      }

      // CONTROL: the list route honours the parameter on this very row, so the seeded instant is
      // real and the formatter can convert it. Without this, a failure below would be ambiguous
      // between "the route drops the zone" and "nothing was stored". It also fixes the expected
      // values from a working implementation rather than from arithmetic done in a comment.
      const listNewYork = await readViaList('America/New_York')
      const listTokyo = await readViaList('Asia/Tokyo')
      expect(listNewYork.displayValue).toBe('6/15/2025 6:00')
      expect(listTokyo.displayValue).toBe('6/15/2025 19:00')
      expect(listNewYork.displayTimezone).toBe('America/New_York')

      // WHEN: the same record is read back through the single-record route in
      // three different zones
      const utc = await readOne('UTC')
      const newYork = await readOne('America/New_York')
      const tokyo = await readOne('Asia/Tokyo')

      // THEN: each zone renders that one instant as its own wall-clock time.
      // 2025-06-15T10:00:00Z is 06:00 in New York (EDT, UTC-4) and 19:00 in
      // Tokyo (JST, UTC+9) on the same calendar day. Three KNOWN strings, not
      // merely three distinct ones — "they differ" is also satisfied by a
      // server rendering its own local clock inconsistently, and says nothing
      // about WHICH clock any of them is.
      expect(newYork).toBe('6/15/2025 6:00')
      expect(tokyo).toBe('6/15/2025 19:00')
      expect(utc).toBe('6/15/2025 10:00')

      // AND: the two routes agree. The single-record and list readers are
      // separate code paths over the same row, and a zone-aware fix to one that
      // leaves the other behind is exactly the divergence this criterion exists
      // to close.
      expect(newYork).toBe(listNewYork.displayValue)
      expect(tokyo).toBe(listTokyo.displayValue)
    }
  )

  // ── @spec tests — Duration / time formatting (012-018) ───────────────────

  test(
    'API-TABLES-RECORDS-FORMAT-012: should display time in 12-hour format with AM/PM',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with datetime field configured with 12-hour time format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'appointments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'scheduled_time', type: 'datetime', timeFormat: '12-hour' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO appointments (id, scheduled_time) VALUES (1, '2024-06-15 14:30:00+00')"
      )

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting (UTC timezone for consistent results)
      const response = await request.get('/api/tables/1/records?format=display&timezone=UTC')

      // THEN: time is displayed in 12-hour format with AM/PM
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.scheduled_time.displayValue).toMatch(/2:30\s*PM/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-013: should display time in 24-hour format',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with datetime field configured with 24-hour time format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'appointments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'scheduled_time', type: 'datetime', timeFormat: '24-hour' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO appointments (id, scheduled_time) VALUES (1, '2024-06-15 14:30:00+00')"
      )

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting (UTC timezone for consistent results)
      const response = await request.get('/api/tables/1/records?format=display&timezone=UTC')

      // THEN: time is displayed in 24-hour format (14:30)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.scheduled_time.displayValue).toMatch(/14:30/)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-014: should display datetime in specified timezone',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with datetime field configured with specific timezone
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'event_time', type: 'datetime', timeZone: 'America/Los_Angeles' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery("INSERT INTO events (id, event_time) VALUES (1, '2024-06-15 14:30:00+00')")

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting
      const response = await request.get('/api/tables/1/records?format=display')

      // THEN: datetime is displayed in specified timezone (PST/PDT)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.event_time.displayValue).toBeTruthy()
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-015: should use local timezone when timeZone is set to local',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with datetime field configured to use local timezone
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'meetings',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'meeting_time', type: 'datetime', timeZone: 'local' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO meetings (id, meeting_time) VALUES (1, '2024-06-15 14:30:00+00')"
      )

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting
      const response = await request.get('/api/tables/1/records?format=display')

      // THEN: datetime is returned with indication to use client's local timezone
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.meeting_time.displayValue).toBeTruthy()
      expect(data.records[0].fields.meeting_time.timezone).toBe('local')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-016: should format duration in h:mm format',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with duration field configured with h:mm format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'time_spent', type: 'duration', displayFormat: 'h:mm' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (id, time_spent) VALUES (1, '5400')")

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting
      const response = await request.get('/api/tables/1/records?format=display')

      // THEN: duration is formatted in h:mm format (1:30)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.time_spent.displayValue).toBe('1:30')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-017: should format duration in h:mm:ss format',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with duration field configured with h:mm:ss format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'videos',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'length', type: 'duration', displayFormat: 'h:mm:ss' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery("INSERT INTO videos (id, length) VALUES (1, '5445')")

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting
      const response = await request.get('/api/tables/1/records?format=display')

      // THEN: duration is formatted in h:mm:ss format (1:30:45)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.length.displayValue).toBe('1:30:45')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-018: should format duration in decimal format',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: table with duration field configured with decimal format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'timesheets',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'hours_worked', type: 'duration', displayFormat: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery("INSERT INTO timesheets (id, hours_worked) VALUES (1, '5400')")

      // Create authenticated user
      await createAuthenticatedUser()

      // WHEN: requesting record with display formatting
      const response = await request.get('/api/tables/1/records?format=display')

      // THEN: duration is formatted in decimal format (1.5)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.hours_worked.displayValue).toBe('1.5')
    }
  )

  // ── @spec tests — Attachment formatting (019-021) ────────────────────────

  test(
    'API-TABLES-RECORDS-FORMAT-019: returns attachment with URL and metadata',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with an attachment field containing a file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'documents', fields: [{ id: 1, name: 'file', type: 'attachment' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        `INSERT INTO documents (id, file) VALUES (1, '{"url": "/files/report.pdf", "filename": "report.pdf", "size": 1024, "type": "application/pdf"}')`
      )
      // WHEN: Record is fetched
      const response = await request.get('/api/tables/1/records/1')
      // THEN: Attachment includes URL, filename, size, and MIME type
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.file).toHaveProperty('url')
      expect(data.fields.file).toHaveProperty('filename')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-020: returns attachment array for multiple files',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a multi-attachment field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [{ id: 1, name: 'files', type: 'multiple-attachments' }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        `INSERT INTO documents (id, files) VALUES (1, '[{"url": "/a.pdf", "filename": "a.pdf"}, {"url": "/b.pdf", "filename": "b.pdf"}]')`
      )
      // WHEN: Record is fetched
      const response = await request.get('/api/tables/1/records/1')
      // THEN: Response contains an array of attachments
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(Array.isArray(data.fields.files)).toBe(true)
      expect(data.fields.files).toHaveLength(2)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-021: overrides attachment filename in response',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An attachment with a display name different from the stored filename
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'documents', fields: [{ id: 1, name: 'file', type: 'attachment' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        `INSERT INTO documents (id, file) VALUES (1, '{"url": "/files/abc123.pdf", "filename": "abc123.pdf", "displayName": "Annual Report 2025.pdf"}')`
      )
      // WHEN: Record is fetched
      const response = await request.get('/api/tables/1/records/1')
      // THEN: The response uses the display name for the filename
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.file.filename).toBe('Annual Report 2025.pdf')
    }
  )

  // ── @spec tests — Data serialization (022-024) ───────────────────────────

  test(
    'API-TABLES-RECORDS-FORMAT-022: serializes JSON fields as nested objects',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a JSON field containing nested data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, name: 'configs', fields: [{ id: 1, name: 'settings', type: 'json' }] }],
      })
      await createAuthenticatedUser()
      await executeQuery(
        `INSERT INTO configs (id, settings) VALUES (1, '{"theme": "dark", "notifications": {"email": true, "push": false}}')`
      )
      // WHEN: Record is fetched
      const response = await request.get('/api/tables/1/records/1')
      // THEN: JSON field is serialized as a nested object (not a string)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(typeof data.fields.settings).toBe('object')
      expect(data.fields.settings.theme).toBe('dark')
      expect(data.fields.settings.notifications.email).toBe(true)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-023: rejects invalid format parameter value',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'items', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO items (id, name) VALUES (1, 'Test')")
      // WHEN: Record is fetched with an invalid format parameter
      const response = await request.get('/api/tables/1/records/1?format=invalid_format')
      // THEN: API returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-024: applies query parameter format to response',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a currency field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'amount', type: 'currency', currency: 'USD' },
              { id: 2, name: 'description', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        "INSERT INTO invoices (id, amount, description) VALUES (1, 1500.50, 'Invoice #1')"
      )
      // WHEN: Record is fetched with format=display
      const displayResponse = await request.get('/api/tables/1/records/1?format=display')
      // THEN: Values are formatted for display (human-readable)
      expect(displayResponse.status()).toBe(200)

      // WHEN: Record is fetched with format=raw (or no format)
      const rawResponse = await request.get('/api/tables/1/records/1')
      // THEN: Values are in raw/machine-readable format
      expect(rawResponse.status()).toBe(200)
    }
  )

  // ── @spec tests — Whole-number currency grouping (025-026) ───────────────
  //
  // `formatCurrencyValue` (src/domain/kernel/format/currency-format.ts) groups thousands whatever
  // the precision: a whole-unit currency (JPY) is grouped too by `Intl.NumberFormat('ja-JP', {
  // style: 'currency', currency: 'JPY' })`, and a euro field rounded to whole units reads
  // `€48,500`. 003 above pins only "no decimal point" for `precision: 0`, so it holds whichever way
  // grouping goes; 006 pins that the API is LOCALE-NEUTRAL (US-style separators whatever the
  // caller), and these two keep that: the records API has no page, so it groups with a comma.
  //
  // 026 is the positive control for the option itself: an author who asks for
  // no grouping still gets none. Without it, "always group" would pass 025.

  test(
    'API-TABLES-RECORDS-FORMAT-025: groups thousands in a whole-number currency amount when no separator is declared',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a deals table whose amount is a euro currency rounded to whole
      // units, declaring no thousandsSeparator
      await startServerWithSchema({
        name: 'deals-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'currency', currency: 'EUR', precision: 0 },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        "INSERT INTO deals (id, name, amount) VALUES (1, 'Northwind renewal', 48500)"
      )

      // WHEN: the deal is read with display formatting
      const response = await request.get('/api/tables/1/records/1?format=display')

      // THEN: the amount is grouped by thousands, with no decimals
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.name).toBe('Northwind renewal')
      expect(data.fields.amount).toBe('€48,500')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-026: leaves a whole-number currency amount ungrouped when the field declares none as its separator',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the same euro amount, on a field that explicitly declares
      // `thousandsSeparator: none`
      await startServerWithSchema({
        name: 'deals-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'amount',
                type: 'currency',
                currency: 'EUR',
                precision: 0,
                thousandsSeparator: 'none',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        "INSERT INTO deals (id, name, amount) VALUES (1, 'Northwind renewal', 48500)"
      )

      // WHEN: the deal is read with display formatting
      const response = await request.get('/api/tables/1/records/1?format=display')

      // THEN: the declared option wins — no grouping at all
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.amount).toBe('€48500')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying record display formatting works end-to-end
  // across all five field types (currency, date/time, duration, attachment, JSON).
  // Single-server strategy: one boot serves a unioned tables[] schema (24 distinct rf_NNN tables).
  // Each test.step hits its own table via /api/tables/N/... and uses a distinct user email
  // (signOut() between fixture calls). @spec tests cover the identical scenarios with their own
  // per-test server.
  // ============================================================================

  test(
    'API-TABLES-RECORDS-FORMAT-REGRESSION: record display formatting works end-to-end',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 24 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // RF-001: currency USD
              {
                id: 1,
                name: 'rf_001',
                fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD' }],
              },
              // RF-002: currency EUR
              {
                id: 2,
                name: 'rf_002',
                fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'EUR' }],
              },
              // RF-003: currency USD precision 0
              {
                id: 3,
                name: 'rf_003',
                fields: [
                  { id: 1, name: 'amount', type: 'currency', currency: 'USD', precision: 0 },
                ],
              },
              // RF-004: negative currency USD
              {
                id: 4,
                name: 'rf_004',
                fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD' }],
              },
              // RF-005: thousand separators US
              {
                id: 5,
                name: 'rf_005',
                fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'USD' }],
              },
              // RF-006: thousand separators EU
              {
                id: 6,
                name: 'rf_006',
                fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'EUR' }],
              },
              // RF-007: ISO datetime
              {
                id: 7,
                name: 'rf_007',
                fields: [{ id: 1, name: 'start_date', type: 'datetime' }],
              },
              // RF-008: US locale date
              {
                id: 8,
                name: 'rf_008',
                fields: [{ id: 1, name: 'start_date', type: 'datetime' }],
              },
              // RF-009: EU locale date
              {
                id: 9,
                name: 'rf_009',
                fields: [{ id: 1, name: 'start_date', type: 'datetime' }],
              },
              // RF-010: timezone offset
              {
                id: 10,
                name: 'rf_010',
                fields: [{ id: 1, name: 'start_date', type: 'datetime' }],
              },
              // RF-011: timezone conversion
              {
                id: 11,
                name: 'rf_011',
                fields: [{ id: 1, name: 'start_date', type: 'datetime' }],
              },
              // RF-012: 12-hour format
              {
                id: 12,
                name: 'rf_012',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'scheduled_time', type: 'datetime', timeFormat: '12-hour' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-013: 24-hour format
              {
                id: 13,
                name: 'rf_013',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'scheduled_time', type: 'datetime', timeFormat: '24-hour' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-014: datetime in specified timezone
              {
                id: 14,
                name: 'rf_014',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'event_time', type: 'datetime', timeZone: 'America/Los_Angeles' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-015: timeZone local
              {
                id: 15,
                name: 'rf_015',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'meeting_time', type: 'datetime', timeZone: 'local' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-016: duration h:mm
              {
                id: 16,
                name: 'rf_016',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'time_spent', type: 'duration', displayFormat: 'h:mm' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-017: duration h:mm:ss
              {
                id: 17,
                name: 'rf_017',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'length', type: 'duration', displayFormat: 'h:mm:ss' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-018: duration decimal
              {
                id: 18,
                name: 'rf_018',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'hours_worked', type: 'duration', displayFormat: 'decimal' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              // RF-019: attachment single
              {
                id: 19,
                name: 'rf_019',
                fields: [{ id: 1, name: 'file', type: 'attachment' }],
              },
              // RF-020: multiple-attachments
              {
                id: 20,
                name: 'rf_020',
                fields: [{ id: 1, name: 'files', type: 'multiple-attachments' }],
              },
              // RF-021: attachment filename override
              {
                id: 21,
                name: 'rf_021',
                fields: [{ id: 1, name: 'file', type: 'attachment' }],
              },
              // RF-022: JSON serialization
              {
                id: 22,
                name: 'rf_022',
                fields: [{ id: 1, name: 'settings', type: 'json' }],
              },
              // RF-023: invalid format rejected
              {
                id: 23,
                name: 'rf_023',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
              // RF-024: format parameter
              {
                id: 24,
                name: 'rf_024',
                fields: [
                  { id: 1, name: 'amount', type: 'currency', currency: 'USD' },
                  { id: 2, name: 'description', type: 'single-line-text' },
                ],
              },
            ],
          },
          // Short rate-limit window so 24 sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-FORMAT-001: formats currency with USD symbol', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-001@example.com' })
        await executeQuery('INSERT INTO rf_001 (id, amount) VALUES (1, 1234.56)')
        const response = await request.get('/api/tables/1/records/1?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.amount).toContain('$')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-002: formats currency with EUR symbol', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-002@example.com' })
        await executeQuery('INSERT INTO rf_002 (id, amount) VALUES (1, 999.00)')
        const response = await request.get('/api/tables/2/records/1?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.amount).toMatch(/€|EUR/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-003: formats currency with custom decimal places', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-003@example.com' })
        await executeQuery('INSERT INTO rf_003 (id, amount) VALUES (1, 1234.56)')
        const response = await request.get('/api/tables/3/records/1?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.amount).not.toContain('.')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-004: formats negative currency values', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-004@example.com' })
        await executeQuery('INSERT INTO rf_004 (id, amount) VALUES (1, -500.00)')
        const response = await request.get('/api/tables/4/records/1?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.amount).toMatch(/-|\(/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-005: formats currency with thousand separators (US locale)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-005@example.com' })
        await executeQuery('INSERT INTO rf_005 (id, amount) VALUES (1, 1234567.89)')
        const response = await request.get('/api/tables/5/records/1?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.amount).toContain(',')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-006: formats currency with thousand separators and the configured symbol', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-006@example.com' })
        await executeQuery('INSERT INTO rf_006 (id, amount) VALUES (1, 1234567.89)')
        const response = await request.get('/api/tables/6/records/1?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.amount).toBe('€1,234,567.89')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-007: formats date in ISO format', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-007@example.com' })
        await executeQuery("INSERT INTO rf_007 (id, start_date) VALUES (1, '2025-06-15T10:30:00Z')")
        const response = await request.get('/api/tables/7/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.start_date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-008: formats date in US locale (MM/DD/YYYY)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-008@example.com' })
        await executeQuery("INSERT INTO rf_008 (id, start_date) VALUES (1, '2025-06-15T10:30:00Z')")
        const response = await request.get('/api/tables/8/records/1?format=display&locale=en-US')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.start_date).toMatch(/06\/15\/2025|6\/15\/2025/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-009: formats date in EU locale (DD/MM/YYYY)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-009@example.com' })
        await executeQuery("INSERT INTO rf_009 (id, start_date) VALUES (1, '2025-06-15T10:30:00Z')")
        const response = await request.get('/api/tables/9/records/1?format=display&locale=de-DE')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.start_date).toMatch(/15/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-010: includes timezone offset in response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-010@example.com' })
        await executeQuery(
          "INSERT INTO rf_010 (id, start_date) VALUES (1, '2025-06-15T10:30:00+02:00')"
        )
        const response = await request.get('/api/tables/10/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.start_date).toMatch(/[Z+-]\d{2}:?\d{2}|Z$/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-011: converts datetime to specified timezone', async () => {
        // The single-record route converts to the zone the `timezone` parameter names.
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-011@example.com' })
        await executeQuery("INSERT INTO rf_011 (id, start_date) VALUES (1, '2025-06-15T10:00:00Z')")

        const readOne = async (timezone: string): Promise<string> => {
          const response = await request.get(
            `/api/tables/11/records/1?format=display&timezone=${encodeURIComponent(timezone)}`
          )
          expect(response.status()).toBe(200)
          return (await response.json()).fields.start_date
        }

        // One instant, three zones, three KNOWN wall-clock strings.
        // 2025-06-15T10:00:00Z is 06:00 in New York (EDT, UTC-4) and 19:00 in
        // Tokyo (JST, UTC+9). Asserting they merely DIFFER would also be
        // satisfied by a server rendering its own local clock inconsistently,
        // and would say nothing about which clock any of them is.
        expect(await readOne('UTC')).toBe('6/15/2025 10:00')
        expect(await readOne('America/New_York')).toBe('6/15/2025 6:00')
        expect(await readOne('Asia/Tokyo')).toBe('6/15/2025 19:00')

        // AND the list route — a separate code path over the same row — agrees.
        // A zone-aware fix to one reader that leaves the other behind is
        // exactly the divergence this criterion closes.
        const list = await request.get(
          '/api/tables/11/records?format=display&timezone=America/New_York'
        )
        expect(list.status()).toBe(200)
        const listed = (await list.json()).records[0].fields.start_date
        expect(listed.displayValue).toBe('6/15/2025 6:00')
        expect(listed.displayTimezone).toBe('America/New_York')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-012: should display time in 12-hour format with AM/PM', async () => {
        await signOut().catch(() => {})
        await executeQuery(
          "INSERT INTO rf_012 (id, scheduled_time) VALUES (1, '2024-06-15 14:30:00+00')"
        )
        await createAuthenticatedUser({ email: 'rf-012@example.com' })
        const response = await request.get('/api/tables/12/records?format=display&timezone=UTC')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.scheduled_time.displayValue).toMatch(/2:30\s*PM/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-013: should display time in 24-hour format', async () => {
        await signOut().catch(() => {})
        await executeQuery(
          "INSERT INTO rf_013 (id, scheduled_time) VALUES (1, '2024-06-15 14:30:00+00')"
        )
        await createAuthenticatedUser({ email: 'rf-013@example.com' })
        const response = await request.get('/api/tables/13/records?format=display&timezone=UTC')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.scheduled_time.displayValue).toMatch(/14:30/)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-014: should display datetime in specified timezone', async () => {
        await signOut().catch(() => {})
        await executeQuery(
          "INSERT INTO rf_014 (id, event_time) VALUES (1, '2024-06-15 14:30:00+00')"
        )
        await createAuthenticatedUser({ email: 'rf-014@example.com' })
        const response = await request.get('/api/tables/14/records?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.event_time.displayValue).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-FORMAT-015: should use local timezone when timeZone is set to local', async () => {
        await signOut().catch(() => {})
        await executeQuery(
          "INSERT INTO rf_015 (id, meeting_time) VALUES (1, '2024-06-15 14:30:00+00')"
        )
        await createAuthenticatedUser({ email: 'rf-015@example.com' })
        const response = await request.get('/api/tables/15/records?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.meeting_time.displayValue).toBeTruthy()
        expect(data.records[0].fields.meeting_time.timezone).toBe('local')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-016: should format duration in h:mm format', async () => {
        await signOut().catch(() => {})
        await executeQuery("INSERT INTO rf_016 (id, time_spent) VALUES (1, '5400')")
        await createAuthenticatedUser({ email: 'rf-016@example.com' })
        const response = await request.get('/api/tables/16/records?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.time_spent.displayValue).toBe('1:30')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-017: should format duration in h:mm:ss format', async () => {
        await signOut().catch(() => {})
        await executeQuery("INSERT INTO rf_017 (id, length) VALUES (1, '5445')")
        await createAuthenticatedUser({ email: 'rf-017@example.com' })
        const response = await request.get('/api/tables/17/records?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.length.displayValue).toBe('1:30:45')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-018: should format duration in decimal format', async () => {
        await signOut().catch(() => {})
        await executeQuery("INSERT INTO rf_018 (id, hours_worked) VALUES (1, '5400')")
        await createAuthenticatedUser({ email: 'rf-018@example.com' })
        const response = await request.get('/api/tables/18/records?format=display')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.hours_worked.displayValue).toBe('1.5')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-019: returns attachment with URL and metadata', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-019@example.com' })
        await executeQuery(
          `INSERT INTO rf_019 (id, file) VALUES (1, '{"url": "/files/report.pdf", "filename": "report.pdf", "size": 1024, "type": "application/pdf"}')`
        )
        const response = await request.get('/api/tables/19/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.file).toHaveProperty('url')
        expect(data.fields.file).toHaveProperty('filename')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-020: returns attachment array for multiple files', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-020@example.com' })
        await executeQuery(
          `INSERT INTO rf_020 (id, files) VALUES (1, '[{"url": "/a.pdf", "filename": "a.pdf"}, {"url": "/b.pdf", "filename": "b.pdf"}]')`
        )
        const response = await request.get('/api/tables/20/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(Array.isArray(data.fields.files)).toBe(true)
        expect(data.fields.files).toHaveLength(2)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-021: overrides attachment filename in response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-021@example.com' })
        await executeQuery(
          `INSERT INTO rf_021 (id, file) VALUES (1, '{"url": "/files/abc123.pdf", "filename": "abc123.pdf", "displayName": "Annual Report 2025.pdf"}')`
        )
        const response = await request.get('/api/tables/21/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.file.filename).toBe('Annual Report 2025.pdf')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-022: serializes JSON fields as nested objects', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-022@example.com' })
        await executeQuery(
          `INSERT INTO rf_022 (id, settings) VALUES (1, '{"theme": "dark", "notifications": {"email": true, "push": false}}')`
        )
        const response = await request.get('/api/tables/22/records/1')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(typeof data.fields.settings).toBe('object')
        expect(data.fields.settings.theme).toBe('dark')
        expect(data.fields.settings.notifications.email).toBe(true)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-023: rejects invalid format parameter value', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-023@example.com' })
        await executeQuery("INSERT INTO rf_023 (id, name) VALUES (1, 'Test')")
        const response = await request.get('/api/tables/23/records/1?format=invalid_format')
        expect(response.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-FORMAT-024: applies query parameter format to response', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'rf-024@example.com' })
        await executeQuery(
          "INSERT INTO rf_024 (id, amount, description) VALUES (1, 1500.50, 'Invoice #1')"
        )
        const displayResponse = await request.get('/api/tables/24/records/1?format=display')
        expect(displayResponse.status()).toBe(200)
        const rawResponse = await request.get('/api/tables/24/records/1')
        expect(rawResponse.status()).toBe(200)
      })

      // ── Story 1: a whole-number currency amount is grouped unless its field declares no grouping

      {
        await test.step('API-TABLES-RECORDS-FORMAT-GROUPING-REGRESSION: a whole-number currency amount is grouped unless its field declares no grouping', async () => {
          await startServerWithSchema(
            {
              name: 'deals-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'deals',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text' },
                    { id: 2, name: 'amount', type: 'currency', currency: 'EUR', precision: 0 },
                    {
                      id: 3,
                      name: 'amount_ungrouped',
                      type: 'currency',
                      currency: 'EUR',
                      precision: 0,
                      thousandsSeparator: 'none',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser()
          await executeQuery(
            "INSERT INTO deals (id, name, amount, amount_ungrouped) VALUES (1, 'Northwind renewal', 48500, 48500)"
          )
        })

        await test.step('API-TABLES-RECORDS-FORMAT-025: groups thousands in a whole-number currency amount when no separator is declared', async () => {
          const response = await request.get('/api/tables/1/records/1?format=display')
          expect(response.status()).toBe(200)
          expect((await response.json()).fields.amount).toBe('€48,500')
        })

        await test.step('API-TABLES-RECORDS-FORMAT-026: leaves a whole-number currency amount ungrouped when the field declares none as its separator', async () => {
          const response = await request.get('/api/tables/1/records/1?format=display')
          expect(response.status()).toBe(200)
          expect((await response.json()).fields.amount_ungrouped).toBe('€48500')
        })
      }

      // ── Story 2: only a trashed record carries a deletion timestamp on the wire

      {
        await test.step('API-TABLES-RECORDS-FORMAT-DELETION-STAMP-REGRESSION: only a trashed record carries a deletion timestamp on the wire', async () => {
          await startServerWithSchema(
            {
              name: 'support-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'tickets',
                  fields: [
                    { id: 1, name: 'subject', type: 'single-line-text', required: true },
                    { id: 2, name: 'priority', type: 'single-line-text' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser()
          await executeQuery(`
  INSERT INTO tickets (subject, priority) VALUES
    ('Invoice PDF will not download', 'high'),
    ('Change the billing email', 'low'),
    ('Duplicate of ticket 1', 'low')
`)
          await executeQuery('UPDATE tickets SET deleted_at = NOW() WHERE id = 3')
        })

        await test.step('API-TABLES-RECORDS-FORMAT-027: a live record read by list or get carries no deletion timestamp key', async () => {
          const list = await (await request.get('/api/tables/1/records')).json()
          expect(list.records).toHaveLength(2)
          for (const record of list.records) {
            expect(Object.keys(record.fields)).not.toContain('deleted_at')
          }
          const single = await (await request.get('/api/tables/1/records/1')).json()
          expect(Object.keys(single.fields)).not.toContain('deleted_at')
          const all = await (
            await request.get('/api/tables/1/records', { params: { includeDeleted: 'true' } })
          ).json()
          const trashed = all.records.find((r: { id: string | number }) => String(r.id) === '3')
          expect(Number.isNaN(Date.parse(trashed.fields.deleted_at))).toBe(false)
          for (const record of all.records.filter(
            (r: { id: string | number }) => String(r.id) !== '3'
          )) {
            expect(Object.keys(record.fields)).not.toContain('deleted_at')
          }
        })

        await test.step('API-TABLES-RECORDS-FORMAT-028: a record returned by create or update carries no deletion timestamp key', async () => {
          const createResponse = await request.post('/api/tables/1/records', {
            data: { fields: { subject: 'Export to CSV times out', priority: 'medium' } },
          })
          expect(createResponse.status()).toBe(201)
          const created = await createResponse.json()
          expect(Object.keys(created.fields)).not.toContain('deleted_at')
          const updateResponse = await request.patch(`/api/tables/1/records/${created.id}`, {
            data: { fields: { priority: 'high' } },
          })
          expect(updateResponse.status()).toBe(200)
          expect(Object.keys((await updateResponse.json()).fields)).not.toContain('deleted_at')
        })

        await test.step('API-TABLES-RECORDS-FORMAT-029: the trash lists each deleted record with its deletion timestamp and a restored record comes back without one', async () => {
          expect((await request.delete('/api/tables/1/records/2')).status()).toBe(204)
          const trash = await (await request.get('/api/tables/1/trash')).json()
          expect(trash.records.map((r: { id: string | number }) => String(r.id)).sort()).toEqual([
            '2',
            '3',
          ])
          for (const record of trash.records) {
            expect(Number.isNaN(Date.parse(record.fields.deleted_at))).toBe(false)
          }
          const restoreResponse = await request.post('/api/tables/1/records/2/restore', {})
          expect(restoreResponse.status()).toBe(200)
          const restored = await restoreResponse.json()
          expect(Object.keys(restored.record.fields)).not.toContain('deleted_at')
        })
      }

      // ── Story 3: a file names the one record a link points at, as the page does

      await test.step('API-TABLES-RECORDS-FORMAT-030: a CSV export names the record a link to one record points at, as the page does, and keeps the key for a reader who may not read that name; the JSON export keeps the id', async () => {
        await startServerWithSchema(
          {
            name: 'workshop-contacts',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'companies',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  fields: [{ field: 'name', read: ['admin'] }],
                },
              },
              {
                id: 2,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'full_name', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'company',
                    type: 'relationship',
                    relatedTable: 'companies',
                    relationType: 'many-to-one',
                    displayField: 'name',
                  },
                ],
                permissions: { read: 'authenticated', create: ['admin'] },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'nell@brindlecote.example' })
        const company = await request.post('/api/tables/companies/records', {
          data: { fields: { name: 'Halden Print, Leeds' } },
        })
        expect(company.status(), await company.text()).toBe(201)
        const { id: companyId } = (await company.json()) as { readonly id: string }
        for (const fields of [
          { full_name: 'Maren Holt', company: companyId },
          { full_name: 'Wren Hallam' },
        ]) {
          const person = await request.post('/api/tables/contacts/records', { data: { fields } })
          expect(person.status(), await person.text()).toBe(201)
        }

        const exportPath = '/api/tables/contacts/export?fields=full_name,company'
        const csv = await request.get(exportPath)
        expect(csv.status()).toBe(200)
        const [header, ...lines] = (await csv.text()).trimEnd().split('\n')
        expect(header).toBe('full_name,company')
        expect(lines.toSorted()).toEqual(['Maren Holt,"Halden Print, Leeds"', 'Wren Hallam,'])
        const rows = (await (
          await request.get(`${exportPath}&format=json`)
        ).json()) as readonly Readonly<Record<string, unknown>>[]
        expect(String(rows.find((row) => row['full_name'] === 'Maren Holt')?.['company'])).toBe(
          String(companyId)
        )

        await createAuthenticatedMember({ email: 'tomas@brindlecote.example' })
        const hers = await request.get(exportPath)
        expect(hers.status()).toBe(200)
        const text = await hers.text()
        expect(text).toContain(`Maren Holt,${companyId}`)
        expect(text).not.toContain('Halden Print')
      })

      await test.step('API-TABLES-RECORDS-FORMAT-031: a CSV export writes a link to a record named in several languages as one name, in the app’s default language, for a link to one record and to several', async () => {
        await startServerWithSchema(bilingualShopApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'nell@brindlecote.example' })
        await expectLinksNamedInDefaultLanguage(request)
      })
    }
  )

  // ============================================================================
  // @spec tests — a live record carries no deletion stamp (027-029)
  //
  // Every table is soft-delete capable, so the deletion timestamp column exists
  // on all of them. A record that has not been deleted has nothing to say there,
  // and the key is left off the wire rather than published as `null` on every
  // row of every response. A record read out of the trash carries it.
  // ============================================================================

  test(
    'API-TABLES-RECORDS-FORMAT-027: a live record read by list or get carries no deletion timestamp key',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A support desk whose tickets table declares no deletion field,
      // with two open tickets and one ticket already moved to the trash
      await startServerWithSchema({
        name: 'support-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              { id: 2, name: 'priority', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tickets (id, subject, priority) VALUES
          (1, 'Invoice PDF will not download', 'high'),
          (2, 'Change the billing email', 'low'),
          (3, 'Duplicate of ticket 1', 'low')
      `)
      await executeQuery('UPDATE tickets SET deleted_at = NOW() WHERE id = 3')

      // WHEN: The live tickets are listed, and one is read on its own
      const listResponse = await request.get('/api/tables/1/records')
      const getResponse = await request.get('/api/tables/1/records/1')

      // THEN: Both answer, and no live record carries a deletion timestamp key
      expect(listResponse.status()).toBe(200)
      const list = await listResponse.json()
      expect(list.records.map((r: { id: string | number }) => String(r.id)).sort()).toEqual([
        '1',
        '2',
      ])
      for (const record of list.records) {
        expect(record.fields.subject).toBeTruthy()
        expect(Object.keys(record.fields)).not.toContain('deleted_at')
      }

      expect(getResponse.status()).toBe(200)
      const single = await getResponse.json()
      expect(single.fields.subject).toBe('Invoice PDF will not download')
      expect(Object.keys(single.fields)).not.toContain('deleted_at')

      // WHEN: The same list is read with the trashed ticket included
      const withTrash = await request.get('/api/tables/1/records', {
        params: { includeDeleted: 'true' },
      })

      // THEN: The trashed ticket carries its deletion timestamp, the live ones still do not
      expect(withTrash.status()).toBe(200)
      const all = await withTrash.json()
      const trashed = all.records.find((r: { id: string | number }) => String(r.id) === '3')
      expect(trashed).toBeDefined()
      expect(Number.isNaN(Date.parse(trashed.fields.deleted_at))).toBe(false)
      const live = all.records.filter((r: { id: string | number }) => String(r.id) !== '3')
      expect(live).toHaveLength(2)
      for (const record of live) {
        expect(Object.keys(record.fields)).not.toContain('deleted_at')
      }
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-028: a record returned by create or update carries no deletion timestamp key',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The same support desk, with no ticket yet
      await startServerWithSchema({
        name: 'support-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              { id: 2, name: 'priority', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: A ticket is created
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { subject: 'Export to CSV times out', priority: 'medium' } },
      })

      // THEN: The created record comes back without a deletion timestamp key
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()
      expect(created.fields.subject).toBe('Export to CSV times out')
      expect(Object.keys(created.fields)).not.toContain('deleted_at')

      // WHEN: The ticket is escalated
      const updateResponse = await request.patch(`/api/tables/1/records/${created.id}`, {
        data: { fields: { priority: 'high' } },
      })

      // THEN: The updated record comes back without a deletion timestamp key either
      expect(updateResponse.status()).toBe(200)
      const updated = await updateResponse.json()
      expect(updated.fields.priority).toBe('high')
      expect(Object.keys(updated.fields)).not.toContain('deleted_at')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-029: the trash lists each deleted record with its deletion timestamp and a restored record comes back without one',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: The support desk, with one open ticket and one the agent deletes
      await startServerWithSchema({
        name: 'support-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              { id: 2, name: 'priority', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tickets (id, subject, priority) VALUES
          (1, 'Password reset email never arrives', 'high'),
          (2, 'Spam submission from the contact form', 'low')
      `)
      const deleteResponse = await request.delete('/api/tables/1/records/2')
      expect(deleteResponse.status()).toBe(204)

      // WHEN: The trash is opened
      const trashResponse = await request.get('/api/tables/1/trash')

      // THEN: The deleted ticket is listed with a real deletion timestamp
      expect(trashResponse.status()).toBe(200)
      const trash = await trashResponse.json()
      expect(trash.records).toHaveLength(1)
      expect(String(trash.records[0].id)).toBe('2')
      expect(Number.isNaN(Date.parse(trash.records[0].fields.deleted_at))).toBe(false)

      // WHEN: The ticket is restored
      const restoreResponse = await request.post('/api/tables/1/records/2/restore', {})

      // THEN: The restored ticket is live again and carries no deletion timestamp key
      expect(restoreResponse.status()).toBe(200)
      const restored = await restoreResponse.json()
      expect(restored.record.fields.subject).toBe('Spam submission from the contact form')
      expect(Object.keys(restored.record.fields)).not.toContain('deleted_at')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-030: a CSV export names the record a link to one record points at, as the page does, and keeps the key for a reader who may not read that name; the JSON export keeps the id',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one contact of a company, one with none, and company names kept to admins
      await startServerWithSchema({
        name: 'workshop-contacts',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'companies',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              fields: [{ field: 'name', read: ['admin'] }],
            },
          },
          {
            id: 2,
            name: 'contacts',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' },
              {
                id: 2,
                name: 'company',
                type: 'relationship',
                relatedTable: 'companies',
                relationType: 'many-to-one',
                displayField: 'name',
              },
            ],
            permissions: { read: 'authenticated', create: ['admin'] },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'nell@brindlecote.example' })
      const company = await request.post('/api/tables/companies/records', {
        data: { fields: { name: 'Halden Print, Leeds' } },
      })
      expect(company.status(), await company.text()).toBe(201)
      const { id: companyId } = (await company.json()) as { readonly id: string }
      for (const fields of [
        { full_name: 'Maren Holt', company: companyId },
        { full_name: 'Wren Hallam' },
      ]) {
        const person = await request.post('/api/tables/contacts/records', { data: { fields } })
        expect(person.status(), await person.text()).toBe(201)
      }

      // WHEN: the admin exports the contacts, as CSV then JSON
      const csv = await request.get('/api/tables/contacts/export?fields=full_name,company')
      const json = await request.get(
        '/api/tables/contacts/export?format=json&fields=full_name,company'
      )

      // THEN: the CSV names the company, and leaves the cell empty for the contact with none
      expect(csv.status()).toBe(200)
      const [header, ...lines] = (await csv.text()).trimEnd().split('\n')
      expect(header).toBe('full_name,company')
      expect(lines.toSorted()).toEqual(['Maren Holt,"Halden Print, Leeds"', 'Wren Hallam,'])

      // AND: the JSON export keeps the company's id, for a program to follow
      const rows = (await json.json()) as readonly Readonly<Record<string, unknown>>[]
      expect(String(rows.find((row) => row['full_name'] === 'Maren Holt')?.['company'])).toBe(
        String(companyId)
      )

      // WHEN: a member, who may not read a company's name, exports the same contacts
      await createAuthenticatedMember({ email: 'tomas@brindlecote.example' })
      const hers = await request.get('/api/tables/contacts/export?fields=full_name,company')

      // THEN: her file holds the key the page shows her, and not the name
      expect(hers.status()).toBe(200)
      const text = await hers.text()
      expect(text).toContain(`Maren Holt,${companyId}`)
      expect(text).not.toContain('Halden Print')
    }
  )

  test(
    'API-TABLES-RECORDS-FORMAT-031: a CSV export writes a link to a record named in several languages as one name, in the app’s default language, for a link to one record and to several',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a shop in English and French, whose categories are named in both
      await startServerWithSchema(bilingualShopApp)
      await createAuthenticatedAdmin({ email: 'nell@brindlecote.example' })

      // WHEN: a French reader exports the products
      // THEN: each link is one cell, holding the English names
      await expectLinksNamedInDefaultLanguage(request)
    }
  )
})

/** A shop whose products link to categories named in English and in French (-031). */
const bilingualShopApp = {
  name: 'bilingual-shop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'categories',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, translatable: true }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'category',
          type: 'relationship' as const,
          relatedTable: 'categories',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        {
          id: 3,
          name: 'shelves',
          type: 'relationship' as const,
          relatedTable: 'categories',
          relationType: 'many-to-many' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
}

/** The body of API-TABLES-RECORDS-FORMAT-031, walked by its @spec and the regression. */
const expectLinksNamedInDefaultLanguage = async (request: APIRequestContext): Promise<void> => {
  const create = async (table: string, fields: Readonly<Record<string, unknown>>) => {
    const made = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(made.status(), await made.text()).toBe(201)
    return ((await made.json()) as { readonly id: string }).id
  }
  const shirts = await create('categories', { name: { en: 'Shirts', fr: 'Chemises' } })
  const linen = await create('categories', { name: { en: 'Linen', fr: 'Lin' } })
  await create('products', { sku: 'LIN-001', category: shirts, shelves: [linen] })

  const csv = await request.get('/api/tables/products/export?fields=sku,category,shelves', {
    headers: { 'Accept-Language': 'fr' },
  })
  expect(csv.status()).toBe(200)
  expect((await csv.text()).trimEnd().split('\n')).toEqual([
    'sku,category,shelves',
    'LIN-001,Shirts,Linen',
  ])
}
