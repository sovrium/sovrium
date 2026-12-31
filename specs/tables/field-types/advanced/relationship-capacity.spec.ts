/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for a relationship field's capacity: how many records may link to
 * the same related record (`maxPerTarget`).
 *
 * Source: src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts
 *
 * The other relationship criteria are in `relationship.spec.ts`. This file
 * exists because the relationship story holds the fifty criteria a story
 * takes, and a sub-story's spec is the file named after it.
 */

test.use({ serverMode: 'inprocess' })

/** The organiser who runs the registrations desk. */
const ORGANISER = {
  email: 'organiser@meetup.example',
  password: 'Meetup-Organiser-2026!',
  name: 'Ines Okafor',
} as const

/**
 * A meetup: events with a capacity, and registrations that each link to one
 * event. `maxPerTarget` is the registration's `event` field's limit.
 */
const meetupApp = (maxPerTarget: number | { readonly field: string }) =>
  ({
    name: 'meetup-registrations',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'events',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'capacity', type: 'integer' as const },
        ],
      },
      {
        id: 2,
        name: 'registrations',
        fields: [
          { id: 1, name: 'attendee', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'event',
            type: 'relationship' as const,
            relatedTable: 'events',
            maxPerTarget,
          },
        ],
      },
    ],
  }) as const

type RecordsRequest = {
  post: (
    url: string,
    options: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  patch: (
    url: string,
    options: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}

/** Create an event and answer its id. */
const createEvent = async (
  request: RecordsRequest,
  title: string,
  capacity: number
): Promise<number> => {
  const response = await request.post('/api/tables/events/records', { data: { title, capacity } })
  expect(response.status()).toBe(201)
  return Number(((await response.json()) as { id: number | string }).id)
}

/** Register an attendee for an event and answer the HTTP status. */
const register = async (
  request: RecordsRequest,
  attendee: string,
  event: number
): Promise<number> =>
  (await request.post('/api/tables/registrations/records', { data: { attendee, event } })).status()

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-CAPACITY: How many records may link to one related record', () => {
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-048: a registration past a fixed limit is refused with 409 and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an event whose registrations are limited to three
      await startServerWithSchema(meetupApp(3))
      await createAuthenticatedAdmin(ORGANISER)
      const meetup = await createEvent(request, 'Rust meetup', 3)
      for (const attendee of ['Amara', 'Bastien', 'Chiara']) {
        expect(await register(request, attendee, meetup)).toBe(201)
      }

      // WHEN: a fourth person registers for the same event
      const response = await request.post('/api/tables/registrations/records', {
        data: { attendee: 'Dmitri', event: meetup },
      })

      // THEN: the registration is refused with a message naming the field
      expect(response.status()).toBe(409)
      expect(JSON.stringify(await response.json())).toContain('event')

      // AND: the event still holds exactly three registrations
      const count = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM registrations WHERE event = ${String(meetup)}`
      )
      expect(Number(count.n)).toBe(3)

      // AND: another event with room still takes a registration
      const workshop = await createEvent(request, 'Rust workshop', 3)
      expect(await register(request, 'Dmitri', workshop)).toBe(201)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-049: two registrations sent at the same moment for the last place leave exactly one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an event limited to five, with four registrations
      await startServerWithSchema(meetupApp(5))
      await createAuthenticatedAdmin(ORGANISER)
      const meetup = await createEvent(request, 'Kotlin evening', 5)
      for (const attendee of ['Amara', 'Bastien', 'Chiara', 'Dmitri']) {
        expect(await register(request, attendee, meetup)).toBe(201)
      }

      // WHEN: two people register at the same moment
      const statuses = await Promise.all([
        register(request, 'Elif', meetup),
        register(request, 'Farid', meetup),
      ])

      // THEN: exactly one is accepted and the other refused
      expect(statuses.toSorted()).toEqual([201, 409])

      // AND: the event holds exactly five registrations
      const count = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM registrations WHERE event = ${String(meetup)}`
      )
      expect(Number(count.n)).toBe(5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-050: a limit read from the event’s own capacity admits more once it is raised, and keeps every registration when it is lowered',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: registrations limited by each event's own capacity, and a full event of two
      await startServerWithSchema(meetupApp({ field: 'capacity' }))
      await createAuthenticatedAdmin(ORGANISER)
      const meetup = await createEvent(request, 'Design critique', 2)
      expect(await register(request, 'Amara', meetup)).toBe(201)
      expect(await register(request, 'Bastien', meetup)).toBe(201)
      expect(await register(request, 'Chiara', meetup)).toBe(409)

      // WHEN: the organiser raises the capacity to three
      const raised = await request.patch(`/api/tables/events/records/${String(meetup)}`, {
        data: { capacity: 3 },
      })
      expect(raised.status()).toBe(200)

      // THEN: the third registration is accepted, and a fourth refused
      expect(await register(request, 'Chiara', meetup)).toBe(201)
      expect(await register(request, 'Dmitri', meetup)).toBe(409)

      // WHEN: the organiser lowers the capacity to one
      const lowered = await request.patch(`/api/tables/events/records/${String(meetup)}`, {
        data: { capacity: 1 },
      })
      expect(lowered.status()).toBe(200)

      // THEN: the three existing registrations stay, and a new one is refused
      const count = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM registrations WHERE event = ${String(meetup)}`
      )
      expect(Number(count.n)).toBe(3)
      expect(await register(request, 'Dmitri', meetup)).toBe(409)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-051: moving a registration to a full event and a batch that would pass the limit are both refused whole',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a full event of two, and an open one with one registration
      await startServerWithSchema(meetupApp(2))
      await createAuthenticatedAdmin(ORGANISER)
      const full = await createEvent(request, 'Sold-out talk', 2)
      const open = await createEvent(request, 'Open talk', 2)
      expect(await register(request, 'Amara', full)).toBe(201)
      expect(await register(request, 'Bastien', full)).toBe(201)
      const moving = await request.post('/api/tables/registrations/records', {
        data: { attendee: 'Chiara', event: open },
      })
      expect(moving.status()).toBe(201)
      const movingId = String(((await moving.json()) as { id: number | string }).id)

      // WHEN: that registration is moved to the full event
      const moved = await request.patch(`/api/tables/registrations/records/${movingId}`, {
        data: { event: full },
      })

      // THEN: the move is refused and the registration stays where it was
      expect(moved.status()).toBe(409)
      const stayed = await executeQuery(`SELECT event FROM registrations WHERE id = ${movingId}`)
      expect(Number(stayed.event)).toBe(open)

      // WHEN: a batch registers two more people for the open event, which has one place left
      const batch = await request.post('/api/tables/registrations/records/batch', {
        data: {
          records: [
            { fields: { attendee: 'Dmitri', event: open } },
            { fields: { attendee: 'Elif', event: open } },
          ],
        },
      })

      // THEN: the batch is refused whole, and the open event keeps one registration
      expect(batch.status()).toBe(409)
      const count = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM registrations WHERE event = ${String(open)}`
      )
      expect(Number(count.n)).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-052: a limit naming a field the related table lacks, or declared on a one-to-many relationship, is refused at start',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a limit read from a field the events table does not have
      // WHEN: the app starts
      // THEN: it is refused, naming the missing field
      await expect(startServerWithSchema(meetupApp({ field: 'seats' }))).rejects.toThrow(/seats/)

      // GIVEN: a limit read from a text field of the events table
      // WHEN: the app starts
      // THEN: it is refused, naming the field that holds no number
      await expect(startServerWithSchema(meetupApp({ field: 'title' }))).rejects.toThrow(/title/)

      // GIVEN: a limit on a one-to-many relationship, which links many records from one
      const oneToMany = {
        name: 'meetup-registrations',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'registrations',
                type: 'relationship' as const,
                relatedTable: 'registrations',
                relationType: 'one-to-many',
                foreignKey: 'event',
                maxPerTarget: 10,
              },
            ],
          },
          {
            id: 2,
            name: 'registrations',
            fields: [
              { id: 1, name: 'attendee', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'event',
                type: 'relationship' as const,
                relatedTable: 'events',
              },
            ],
          },
        ],
      } as const

      // WHEN: the app starts
      // THEN: it is refused, naming the key
      await expect(startServerWithSchema(oneToMany)).rejects.toThrow(/maxPerTarget/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-053: the refusal of a registration past the limit names the field and a fixed limit, and names the capacity field without its value when the limit is read from the event',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an event whose registrations are limited to two, both taken
      await startServerWithSchema(meetupApp(2))
      await createAuthenticatedAdmin(ORGANISER)
      const talk = await createEvent(request, 'Lightning talks', 2)
      expect(await register(request, 'Amara', talk)).toBe(201)
      expect(await register(request, 'Bastien', talk)).toBe(201)

      // WHEN: a third person registers
      const fixed = await request.post('/api/tables/registrations/records', {
        data: { attendee: 'Chiara', event: talk },
      })

      // THEN: the 409 names the field and the limit written in the config
      expect(fixed.status()).toBe(409)
      const fixedBody = (await fixed.json()) as { field?: string; message?: string }
      expect(fixedBody.field).toBe('event')
      expect(fixedBody.message).toMatch(/^event: /)
      expect(fixedBody.message).toMatch(/at most 2 records may link to it/)

      // GIVEN: the same event, its limit now read from its own capacity of two
      await startServerWithSchema(meetupApp({ field: 'capacity' }), { freshDatabase: true })
      await createAuthenticatedAdmin(ORGANISER)
      const workshop = await createEvent(request, 'Rust workshop', 2)
      expect(await register(request, 'Amara', workshop)).toBe(201)
      expect(await register(request, 'Bastien', workshop)).toBe(201)

      // WHEN: a third person registers
      const read = await request.post('/api/tables/registrations/records', {
        data: { attendee: 'Chiara', event: workshop },
      })

      // THEN: the 409 names the field and the event's field that sets the limit,
      // and carries no number: neither the stored capacity, nor a count of the
      // registrations others made, nor a record id
      expect(read.status()).toBe(409)
      const readBody = (await read.json()) as { field?: string; message?: string }
      expect(readBody.field).toBe('event')
      expect(readBody.message).toMatch(/^event: /)
      expect(readBody.message).toContain('capacity')
      expect(readBody.message).not.toMatch(/\d/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-CAPACITY-REGRESSION: an organiser fills an event to its capacity, raises it, and moves nobody into a full event',
    { tag: ['@regression', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      let meetup = 0
      let critique = 0

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-048: a registration past a fixed limit is refused', async () => {
        await startServerWithSchema(meetupApp(3))
        await createAuthenticatedAdmin(ORGANISER)
        meetup = await createEvent(request, 'Rust meetup', 3)
        for (const attendee of ['Amara', 'Bastien', 'Chiara']) {
          expect(await register(request, attendee, meetup)).toBe(201)
        }
        expect(await register(request, 'Dmitri', meetup)).toBe(409)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-051: moving a registration to a full event is refused', async () => {
        const open = await createEvent(request, 'Open talk', 3)
        const moving = await request.post('/api/tables/registrations/records', {
          data: { attendee: 'Elif', event: open },
        })
        const movingId = String(((await moving.json()) as { id: number | string }).id)
        const moved = await request.patch(`/api/tables/registrations/records/${movingId}`, {
          data: { event: meetup },
        })
        expect(moved.status()).toBe(409)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-053: the refusal past a fixed limit names the field and the limit', async () => {
        const refused = await request.post('/api/tables/registrations/records', {
          data: { attendee: 'Farah', event: meetup },
        })
        expect(refused.status()).toBe(409)
        const body = (await refused.json()) as { field?: string; message?: string }
        expect(body.field).toBe('event')
        expect(body.message).toMatch(/^event: /)
        expect(body.message).toMatch(/at most 3 records may link to it/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-049: two registrations for the last place leave exactly one', async () => {
        await startServerWithSchema(meetupApp(2), { freshDatabase: true })
        await createAuthenticatedAdmin(ORGANISER)
        const evening = await createEvent(request, 'Kotlin evening', 2)
        expect(await register(request, 'Amara', evening)).toBe(201)
        const statuses = await Promise.all([
          register(request, 'Bastien', evening),
          register(request, 'Chiara', evening),
        ])
        expect(statuses.toSorted()).toEqual([201, 409])
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-050: raising the event’s own capacity admits more', async () => {
        await startServerWithSchema(meetupApp({ field: 'capacity' }), { freshDatabase: true })
        await createAuthenticatedAdmin(ORGANISER)
        critique = await createEvent(request, 'Design critique', 1)
        expect(await register(request, 'Amara', critique)).toBe(201)
        expect(await register(request, 'Bastien', critique)).toBe(409)
        await request.patch(`/api/tables/events/records/${String(critique)}`, {
          data: { capacity: 2 },
        })
        expect(await register(request, 'Bastien', critique)).toBe(201)
        const count = await executeQuery(
          `SELECT COUNT(*)::int AS n FROM registrations WHERE event = ${String(critique)}`
        )
        expect(Number(count.n)).toBe(2)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-053: the refusal past a limit read from the event names its capacity field, without a number', async () => {
        const refused = await request.post('/api/tables/registrations/records', {
          data: { attendee: 'Chiara', event: critique },
        })
        expect(refused.status()).toBe(409)
        const body = (await refused.json()) as { field?: string; message?: string }
        expect(body.field).toBe('event')
        expect(body.message).toMatch(/^event: /)
        expect(body.message).toContain('capacity')
        expect(body.message).not.toMatch(/\d/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-052: a limit naming a missing field is refused at start', async () => {
        await expect(startServerWithSchema(meetupApp({ field: 'seats' }))).rejects.toThrow(/seats/)
      })
    }
  )
})
