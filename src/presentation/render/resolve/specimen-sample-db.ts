/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The readers a design-system specimen frame renders with: every one of them
 * answers a SAMPLE synthesised from config, and none reaches the database, the
 * auth store or an endpoint.
 *
 * A specimen documents a template in the state its users meet, so the page
 * passes that would otherwise read a record, an invitation, a waiting sign-in
 * or a record's history are handed these instead — the same passes, the same
 * markup, on made-up facts (`specimen-sample-service.ts`). Swapping the
 * READERS rather than special-casing each pass is what keeps the frame drawing
 * what the operator's own pages draw, and what keeps [internal ref] A2's bound true by
 * construction: there is no reader here that could return a row of the
 * instance.
 */

import { queriedSeededRows } from '@/domain/models/app/pages/seeded-rows-service'
import {
  isRecordHistoryEndpoint,
  SPECIMEN_PERSON,
  specimenHistory,
  specimenInvitation,
  specimenRecord,
  type SpecimenFieldShape,
} from '@/domain/models/app/pages/specimen-sample-service'
import type { DataSourceDb } from './data-source-contracts'
import type { OrganizationFacts } from '@/application/ports/contracts/organization-facts'
import type { ReadEndpointRows } from '@/application/ports/services/page-endpoint-reads'
import type { SpecimenSeed } from '@/application/ports/services/specimen-seed'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * Who a specimen is drawn for: the sample person, as an administrator, so every
 * gate a template sits behind opens on the sample and the frame draws the
 * whole template. Never the caller — the frame shows nothing of who opened it.
 */
export const SPECIMEN_SESSION: SessionInfo = {
  userId: 'specimen',
  role: 'admin',
  name: SPECIMEN_PERSON.name,
  email: SPECIMEN_PERSON.email,
}

/** A table's field definitions, as the sample is chosen from them. */
const fieldsOf = (app: App, table: string): readonly SpecimenFieldShape[] =>
  (app.tables?.find((candidate) => candidate.name === table)?.fields ??
    []) as readonly SpecimenFieldShape[]

/** One organisation the sample person owns, alone in it, and may open another. */
const SPECIMEN_ORGANIZATION: OrganizationFacts = {
  own: {
    organizations: [{ id: 'specimen', name: 'Sample organisation', role: 'owner' }],
    active: 'specimen',
    canCreate: true,
  },
  people: {
    organization: { id: 'specimen', name: 'Sample organisation' },
    readerId: SPECIMEN_SESSION.userId,
    members: [
      {
        id: 'specimen',
        userId: SPECIMEN_SESSION.userId,
        name: SPECIMEN_PERSON.name,
        email: SPECIMEN_PERSON.email,
        role: 'owner',
        joinedAt: '2026-01-15T09:00:00.000Z',
      },
    ],
    total: 1,
    waitingInvitations: 0,
  },
  settings: { organization: { id: 'specimen', name: 'Sample organisation' }, people: 1 },
  apiKeys: {
    organization: { id: 'specimen', name: 'Sample organisation' },
    owner: true,
    reader: 'specimen@example.com',
    apiKeys: [],
    readAt: '2026-01-01T00:00:00.000Z',
  },
}

/** Readers that answer a sample for every read a page makes. */
export const specimenSampleDb = (app: App): DataSourceDb => ({
  fetchRecords: async (table) => [specimenRecord(fieldsOf(app, table))],
  countRecords: async () => 1,
  fetchSingleRecord: async (table) => ({ ...specimenRecord(fieldsOf(app, table)) }),
  fetchUserAssignments: async () => [],
  // The sample person is an admin: her list admits every sample row.
  readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
  readInvitation: async () => specimenInvitation(),
  // What the organisation blocks are drawn from.
  readOrganizationFacts: async (what) => SPECIMEN_ORGANIZATION[what],
  // A sign-in is waiting for its code: the code step, not the lapsed notice.
  readTwoFactorAttempt: async () => ({ live: true }),
})

/** A system endpoint's rows: a record's sample history, and nothing for any other. */
export const specimenSystemRows: ReadEndpointRows = async (endpoint) =>
  isRecordHistoryEndpoint(endpoint) ? specimenHistory() : []

/** Who a seeded specimen is drawn for: the seeded account it names, else the sample person. */
export const specimenSessionOf = (seed: SpecimenSeed | undefined): SessionInfo =>
  seed?.viewer === undefined
    ? SPECIMEN_SESSION
    : {
        userId: seed.viewer.id,
        role: seed.viewer.role,
        name: seed.viewer.name,
        email: seed.viewer.email,
      }

/**
 * Readers that answer a seeded table's reads from the seed folder's rows, and
 * every other read as {@link specimenSampleDb} does. Nothing reaches a database.
 */
export const specimenSeedDb = (app: App, seed: SpecimenSeed): DataSourceDb => {
  const sample = specimenSampleDb(app)
  return {
    ...sample,
    fetchRecords: async (table, options) => {
      const rows = seed.tables[table]
      if (rows === undefined) return sample.fetchRecords(table, options)
      return queriedSeededRows(rows, options).map((row) => ({ ...row }))
    },
    countRecords: async (table, filter, options) => {
      const rows = seed.tables[table]
      return rows === undefined
        ? sample.countRecords(table)
        : queriedSeededRows(rows, { filter, rowRule: options?.rowRule }).length
    },
    fetchSingleRecord: async (table, field, value, options) => {
      const rows = seed.tables[table]
      if (rows === undefined) return sample.fetchSingleRecord(table, field, value, options)
      const row = rows.find((candidate) => String(candidate[field]) === value)
      return row === undefined ? undefined : { ...row }
    },
  }
}

/** The readers a specimen is drawn with: the seed folder's, else the sample's. */
export const specimenDbOf = (app: App, seed: SpecimenSeed | undefined): DataSourceDb =>
  seed === undefined ? specimenSampleDb(app) : specimenSeedDb(app, seed)
