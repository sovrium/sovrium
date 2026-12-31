/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { Effect } from 'effect'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { holdOrganizationNamed } from '@/infrastructure/database/organizations/organization-hold'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { drizzleAdapter } from 'better-auth/adapters/drizzle'

type AuthAdapterFactory = ReturnType<typeof drizzleAdapter>

/**
 * What the auth library stores that gives access to one customer organisation,
 * by its own model names, and the field naming it. None has a foreign key to the
 * organisation, unlike a membership, a team or an invitation, which go with it.
 */
export const ORGANIZATION_ACCESS_MODELS: Readonly<Record<string, string>> = {
  apikey: 'organizationId',
  deviceCode: 'organizationId',
  oauthConsent: 'referenceId',
  oauthAccessToken: 'referenceId',
  oauthRefreshToken: 'referenceId',
}

/** The part of an adapter call read here: a create says `data`, an update `update`. */
interface AdapterWrite {
  readonly model?: unknown
  readonly data?: Readonly<Record<string, unknown>>
  readonly update?: Readonly<Record<string, unknown>>
}

const WRITES: ReadonlySet<PropertyKey> = new Set(['create', 'update', 'updateMany'])

/** The organisation a call to `method` gives access to; `undefined` for every other call. */
const organizationGivenBy = (method: PropertyKey, call: unknown): string | undefined => {
  if (!WRITES.has(method) || typeof call !== 'object' || call === null) return undefined
  const { model, data, update } = call as AdapterWrite
  const field = typeof model === 'string' ? ORGANIZATION_ACCESS_MODELS[model] : undefined
  const named = field === undefined ? undefined : (data ?? update)?.[field]
  return typeof named === 'string' && named !== '' ? named : undefined
}

/**
 * The adapter `build` makes, its writes giving access to a customer organisation
 * made in a transaction holding that organisation
 * (`database/organizations/organization-hold.ts`): refused with a 404 once its
 * erasure has begun. Every other call goes through as it is, so an app without
 * organisations sends nothing more.
 */
export const givingAccessToOpenOrganizations =
  (
    build: (database: DatabaseService) => AuthAdapterFactory,
    database: DatabaseService
  ): AuthAdapterFactory =>
  (options) => {
    const adapter = build(database)(options)
    return new Proxy(adapter, {
      get(target, property, receiver): unknown {
        const value: unknown = Reflect.get(target, property, receiver)
        if (typeof value !== 'function' || !WRITES.has(property)) return value
        return (...args: readonly unknown[]): unknown => {
          const organization = organizationGivenBy(property, args[0])
          if (organization === undefined) return Reflect.apply(value, target, [...args])
          const { client, dialect } = database
          return Effect.runPromise(
            withPromiseTransaction(
              client,
              async (tx) => {
                await holdOrganizationNamed(tx, dialect, organization)
                const held = build({ client: tx, dialect })(options)
                const write: unknown = Reflect.get(held, property)
                return Reflect.apply(write as (...a: readonly unknown[]) => unknown, held, [
                  ...args,
                ])
              },
              (cause) => (organizationErasingIn(cause) ? new APIError('NOT_FOUND') : cause)
            )
          )
        }
      },
    })
  }
