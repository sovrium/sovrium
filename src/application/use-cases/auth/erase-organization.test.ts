/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { eraseOrganization } from './erase-organization'
import type { App } from '@/domain/models/app'

/**
 * What an erasure does before it begins: the records whose signing request the
 * closing ended are told so, while they still take a change.
 */

const app = {
  name: 'studio',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [{ name: 'contracts', fields: [{ id: 1, name: 'state', type: 'single-line-text' }] }],
  signatures: [{ name: 'contract', table: 'contracts', output: { status: 'state' } }],
} as unknown as App

describe('erasing an organisation', () => {
  test('writes what its closing still owes its records first, and theirs alone', async () => {
    const done: string[] = []
    const requests = {
      unsaidCancellations: (_app: App, organizationId?: string) =>
        Effect.succeed([{ organizationId, flowName: 'contract', recordId: '7' }]),
    } as unknown as SignatureRequestRepository['Service']
    const lifecycle = {
      erase: ({ organizationId }: { readonly organizationId: string }) =>
        Effect.sync(() => {
          done.push(`erase ${organizationId}`)
          return { kind: 'erased', first: true } as const
        }),
    } as unknown as OrganizationLifecycleRepository['Service']

    const erased = await Effect.runPromise(
      eraseOrganization(
        {
          app,
          writer: ({ tableName, recordId, fields }) =>
            Effect.sync(() => void done.push(`${tableName} ${recordId}: ${Object.keys(fields)}`)),
        },
        'org-studio',
        { kind: 'automation', automation: 'closing' }
      ).pipe(
        Effect.provideService(AuthRepository, {} as unknown as AuthRepository['Service']),
        Effect.provideService(SignatureRequestRepository, requests),
        Effect.provideService(OrganizationLifecycleRepository, lifecycle)
      )
    )

    expect(erased).toEqual({ kind: 'erased', first: true })
    expect(done).toEqual(['contracts 7: state', 'erase org-studio'])
  })
})
