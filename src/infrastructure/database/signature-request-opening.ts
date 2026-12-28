/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Opening one signing request, inside the transaction its caller holds: the
 * request row filed under its record's organisation, each signer with her
 * contact and her link, then the `sent` event that starts the chain.
 */

import { eq } from 'drizzle-orm'
import {
  SignatureOrganizationClosed,
  SignatureRequestAlreadyOpen,
  type InvitedSigner,
  type OpenSignatureRequestInput,
} from '@/application/ports/repositories/signatures/signature-request-repository'
import { freshSalt } from '@/infrastructure/database/signature-request-rows'
import { issueAccessToken } from '@/infrastructure/forms/access-token'
import { organizationClosuresTable } from './drizzle/dialect-schema'
import { holdOrganizationPeople } from './organizations/organization-people-lock'
import { appendChainEventOn, insertSubjectOn } from './signature-evidence-queries'
import { insertRequestOn } from './signature-request-organization-queries'
import { insertSignerOn, unendedRequestOn } from './signature-request-queries'
import { organizationBesideRecord } from './table-queries/statement/owned-rows'
import type { PortableTx } from './drizzle/db'
import type { Dialect } from './drizzle/layer'
import type { StoredRequestTable } from './signature-request-table-names'
import type { RawSqlRunner } from './sql/dialect-execute'
import type { TenantDialect } from './table-queries/statement/tenant-relation'

/** Insert one signer of a request being opened, with her contact; her invitation when invited now. */
const insertOneSigner = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  input: OpenSignatureRequestInput,
  signer: OpenSignatureRequestInput['signers'][number]
): Promise<InvitedSigner | undefined> => {
  const issued = input.invited.includes(signer.position) ? issueAccessToken() : undefined
  const signerId = crypto.randomUUID()
  await insertSignerOn(tx, dialect, {
    ...{ id: signerId, requestId: input.requestId, signerName: signer.name },
    ...{ position: signer.position, fieldName: signer.field, identityKind: input.identityKind },
    ...{ tokenHash: issued?.hash, tokenExpiresAtMs: input.expiresAtMs },
    createdAtMs: input.nowMs,
  })
  await insertSubjectOn(tx, dialect, {
    ...{ requestId: input.requestId, signerId },
    subject: {
      ...{ name: signer.displayName, email: signer.email, phone: signer.phone },
      salts: { name: freshSalt(), contact: freshSalt() },
    },
    createdAtMs: input.nowMs,
  })
  return issued === undefined
    ? undefined
    : {
        name: signer.name,
        email: signer.email,
        displayName: signer.displayName,
        token: issued.token,
      }
}

/**
 * Refuse the request in an organisation that has closed. The lock is the one a
 * closing takes first, and this transaction keeps it to its end: a closing that
 * came first is read here, and one that comes after ends the request.
 */
const refuseWhenClosed = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  organizationId: string
): Promise<void> => {
  await holdOrganizationPeople(dialect, tx, organizationId)
  const closures = organizationClosuresTable()
  const closed = await tx
    .select({ id: closures.organizationId })
    .from(closures)
    .where(eq(closures.organizationId, organizationId))
    .limit(1)
  if (closed.length > 0) throw new SignatureOrganizationClosed({ organizationId })
}

/** Open one request in one transaction; the invited signers with their tokens. */
export const openRequestOn = async (
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  input: OpenSignatureRequestInput,
  table: StoredRequestTable
): Promise<readonly InvitedSigner[]> => {
  const existing = await unendedRequestOn(tx, dialect, input, table)
  if (existing !== undefined) {
    throw new SignatureRequestAlreadyOpen({ requestId: String(existing['id']) })
  }
  await insertRequestOn(tx, dialect, {
    ...{ id: input.requestId, flowName: input.flowName, tableName: input.tableName },
    ...{ recordId: input.recordId, signingOrder: input.order, statements: input.statements },
    ...{ documentHash: input.documentHash, documentKey: input.documentKey },
    ...{ createdAtMs: input.nowMs, expiresAtMs: input.expiresAtMs },
  })
  const { organizationId } = organizationBesideRecord(dialect, input.tableName)
  if (organizationId !== undefined) await refuseWhenClosed(tx, dialect, organizationId)
  const invited = await input.signers.reduce<Promise<readonly InvitedSigner[]>>(
    async (previous, signer) => {
      const done = await previous
      const one = await insertOneSigner(tx, dialect, input, signer)
      return one === undefined ? done : [...done, one]
    },
    Promise.resolve([])
  )
  await appendChainEventOn(tx, dialect, {
    requestId: input.requestId,
    body: input.sentEvent,
    nowMs: input.nowMs,
  })
  return invited
}
