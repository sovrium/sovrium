/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Geolocation Field
 *
 * Source: src/domain/models/app/table/field-types/geolocation-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-GEOLOCATION: Geolocation Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-001: should create PostgreSQL POINT type for latitude/longitude storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'locations',
            fields: [{ id: 1, name: 'coordinates', type: 'geolocation' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='locations' AND column_name='coordinates'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('coordinates')
      // THEN: assertion
      expect(columnInfo.data_type).toBe('point')

      // WHEN: querying the database
      const pointInsert = await executeQuery(
        'INSERT INTO locations (coordinates) VALUES (POINT(40.7128, -74.0060)) RETURNING coordinates'
      )
      // THEN: assertion
      expect(pointInsert.coordinates).toMatchObject({ x: 40.7128, y: -74.006 })

      const coordinateExtract = await executeQuery(
        'INSERT INTO locations (coordinates) VALUES (POINT(51.5074, -0.1278)) RETURNING coordinates[0] as latitude, coordinates[1] as longitude'
      )
      // THEN: assertion
      expect(coordinateExtract.latitude).toBe(51.5074)
      // THEN: assertion
      expect(coordinateExtract.longitude).toBe(-0.1278)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-002: should generate a real POINT column, shown by the PostgreSQL <-> distance operator working on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'stores',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'location', type: 'geolocation' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery(
        "INSERT INTO stores (name, location) VALUES ('Store A', POINT(40.7128, -74.0060)), ('Store B', POINT(40.7589, -73.9851)), ('Store C', POINT(34.0522, -118.2437))"
      )

      // WHEN: querying the database
      const nearestStore = await executeQuery(
        'SELECT name, location <-> POINT(40.7128, -74.0060) as distance FROM stores ORDER BY distance LIMIT 1'
      )
      // THEN: assertion
      expect(nearestStore.name).toBe('Store A')
      // THEN: assertion
      expect(nearestStore.distance).toBe(0)

      const withinDistance = await executeQuery(
        'SELECT COUNT(*) as count FROM stores WHERE location <-> POINT(40.7128, -74.0060) < 1'
      )
      // THEN: assertion
      expect(withinDistance.count).toBe('2')

      const orderedByProximity = await executeQuery(
        'SELECT name FROM stores ORDER BY location <-> POINT(40.7128, -74.0060) LIMIT 2'
      )
      // THEN: assertion
      expect(orderedByProximity.rows).toEqual([{ name: 'Store A' }, { name: 'Store B' }])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-003: should build no index over a geolocation field, a spatial index never being derived',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: places with a position, read by a view keeping the placed ones
      // (a point can be neither sorted nor compared for equality)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'places',
            fields: [{ id: 1, name: 'position', type: 'geolocation' }],
            permissions: { read: 'all' },
            views: [
              {
                id: 'placed',
                name: 'Placed',
                filters: { field: 'position', operator: 'isNotEmpty' },
              },
            ],
          },
        ],
      })

      // WHEN: listing the indexes over the position
      const indexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'places' AND indexdef LIKE '%position%'"
      )

      // THEN: there is none: the engine derives only btree indexes, which
      // cannot serve a point
      expect(indexes.rows).toEqual([])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-004: should generate a real POINT column, shown by PostgreSQL box @> containment working on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'venues',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'coords', type: 'geolocation' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery(
        "INSERT INTO venues (name, coords) VALUES ('Venue 1', POINT(40.7128, -74.0060)), ('Venue 2', POINT(40.7589, -73.9851)), ('Venue 3', POINT(34.0522, -118.2437))"
      )

      // WHEN: querying the database
      const withinBoundingBox = await executeQuery(
        'SELECT COUNT(*) as count FROM venues WHERE box(POINT(40.0, -75.0), POINT(41.0, -73.0)) @> coords'
      )
      // THEN: assertion
      expect(withinBoundingBox.count).toBe('2')

      const outsideBoundingBox = await executeQuery(
        'SELECT name FROM venues WHERE NOT box(POINT(40.0, -75.0), POINT(41.0, -73.0)) @> coords'
      )
      // THEN: assertion
      expect(outsideBoundingBox.name).toBe('Venue 3')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-005: should enforce NOT NULL and UNIQUE constraints on POINT column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'addresses',
            fields: [
              {
                id: 1,
                name: 'location',
                type: 'geolocation',
                required: true,
                unique: true,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery('INSERT INTO addresses (location) VALUES (POINT(40.7128, -74.0060))')

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='addresses' AND column_name='location'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const uniqueCount = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_constraint WHERE conname LIKE '%location%' AND contype = 'x'"
      )
      // THEN: assertion
      expect(uniqueCount.count).toBe('1')

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO addresses (location) VALUES (POINT(40.7128, -74.0060))')
      ).rejects.toThrow(/conflicting key value violates exclusion constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-REGRESSION: user can complete full geolocation-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with geolocation field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'position', type: 'geolocation', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-GEOLOCATION-001: Creates PostgreSQL POINT type for latitude/longitude storage', async () => {
        // WHEN: inserting geolocation value
        await executeQuery('INSERT INTO data (position) VALUES (POINT(48.8566, 2.3522))')

        // THEN: value is stored as POINT with x/y coordinates
        const stored = await executeQuery('SELECT position FROM data WHERE id = 1')
        expect(stored.position).toMatchObject({ x: 48.8566, y: 2.3522 })

        // THEN: coordinates can be extracted individually
        const coordinates = await executeQuery(
          'SELECT position[0] as lat, position[1] as lng FROM data WHERE id = 1'
        )
        expect(coordinates.lat).toBe(48.8566)
        expect(coordinates.lng).toBe(2.3522)
      })

      await test.step('APP-TABLES-FIELD-TYPES-GEOLOCATION-002: Generates a real POINT column, shown by the <-> distance operator working on it', async () => {
        // WHEN: calculating distance to same point
        const distance = await executeQuery(
          'SELECT position <-> POINT(48.8566, 2.3522) as dist FROM data WHERE id = 1'
        )

        // THEN: distance is zero for same coordinates
        expect(distance.dist).toBe(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-GEOLOCATION-003: A position is still read by distance without an index', async () => {
        // No spatial index is derived: the distance operator still answers, by a scan
        const distance = await executeQuery(
          'SELECT position <-> POINT(48.8566, 2.3522) as dist FROM data WHERE id = 1'
        )
        expect(distance.dist).toBe(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-GEOLOCATION-004: Generates a real POINT column, shown by box @> containment working on it', async () => {
        // Insert additional points for bounding box test
        await executeQuery(
          'INSERT INTO data (position) VALUES (POINT(40.7128, -74.0060)), (POINT(34.0522, -118.2437))'
        )
        const withinBox = await executeQuery(
          'SELECT COUNT(*) as count FROM data WHERE box(POINT(40.0, -75.0), POINT(50.0, 3.0)) @> position'
        )
        expect(Number(withinBox.count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-GEOLOCATION-005: Enforces NOT NULL constraint on POINT column', async () => {
        // WHEN: attempting to insert NULL value for required geolocation field
        // THEN: PostgreSQL NOT NULL constraint rejects insertion
        await expect(executeQuery('INSERT INTO data (position) VALUES (NULL)')).rejects.toThrow(
          /violates not-null constraint/
        )
      })
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-GEOLOCATION-006: the records API stores a point given in its documented shape { latitude, longitude }, as a form stores it, and reads it back in that shape; a point in another shape is refused with a 400 naming the field and the shape it takes, never a server error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a table of workshop sites, each with its location
      await startServerWithSchema({
        name: 'workshop-sites',
        tables: [
          {
            id: 1,
            name: 'sites',
            fields: [
              { id: 1, name: 'city', type: 'single-line-text', required: true },
              { id: 2, name: 'location', type: 'geolocation' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all' },
          },
        ],
      })

      // WHEN: a site is created with its point as latitude and longitude
      const created = await request.post('/api/tables/sites/records', {
        data: { fields: { city: 'Roubaix', location: { latitude: 50.69, longitude: 3.17 } } },
      })

      // THEN: it is stored, and read back in the same shape
      expect(created.status(), await created.text()).toBe(201)
      const id = ((await created.json()) as { id: string | number }).id
      const read = await request.get(`/api/tables/sites/records/${String(id)}`)
      const { fields } = (await read.json()) as { fields: Record<string, unknown> }
      expect(fields['location']).toEqual({ latitude: 50.69, longitude: 3.17 })

      // WHEN: a site is created with its point written as lat and lng
      const refused = await request.post('/api/tables/sites/records', {
        data: { fields: { city: 'Lille', location: { lat: 50.63, lng: 3.06 } } },
      })

      // THEN: it is refused as a request error naming the field and the shape it takes, never a server error
      expect(refused.status()).toBe(400)
      const answer = await refused.text()
      expect(answer).toContain('location')
      expect(answer).toContain('latitude')
    }
  )
})
