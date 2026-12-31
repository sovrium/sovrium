/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * A SCIM 2.0 client for the provisioning specs (`specs/authentication/scim/`),
 * standing in for the identity provider.
 *
 * Every call runs through its OWN cookie-free request context: a SCIM request
 * must be authorised by its bearer token alone, so no browser session may ride
 * along and make a 200 attributable to anything else.
 */

/** The bearer token; the server refuses to boot on one shorter than 32 characters. */
export const SCIM_TOKEN = 'scim-spec-token-4b1e9c0d7a2f8e61'
export const SCIM_USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User'
export const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group'
export const SCIM_PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
export const SCIM_ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error'

/** The env a SCIM app boots with, declaring and setting `SCIM_TOKEN`. */
export const SCIM_ENV = { SCIM_TOKEN } as const

export interface ScimClient {
  readonly get: (path: string) => Promise<APIResponse>
  readonly post: (path: string, body: unknown) => Promise<APIResponse>
  readonly patch: (path: string, body: unknown) => Promise<APIResponse>
  readonly delete: (path: string) => Promise<APIResponse>
  readonly dispose: () => Promise<void>
}

/** The SCIM path for a resource path. */
const url = (path: string): string => `/api/scim/v2${path}`

/** Origin of the server this test booted. */
export const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/**
 * A client presenting `token` (or nothing, when `token` is `null`) to
 * `<origin>/api/scim/v2`.
 */
export const scimClient = async (origin: string, token: string | null): Promise<ScimClient> => {
  const context: APIRequestContext = await playwrightRequest.newContext({ baseURL: origin })
  const headers = {
    accept: 'application/scim+json',
    'content-type': 'application/scim+json',
    ...(token === null ? {} : { authorization: `Bearer ${token}` }),
  }
  return {
    get: (path) => context.get(url(path), { headers }),
    post: (path, body) => context.post(url(path), { headers, data: body }),
    patch: (path, body) => context.patch(url(path), { headers, data: body }),
    delete: (path) => context.delete(url(path), { headers }),
    dispose: () => context.dispose(),
  }
}

/** A SCIM User body for a joiner. */
export const scimUser = (person: {
  readonly email: string
  readonly givenName: string
  readonly familyName: string
  readonly externalId: string
}) => ({
  schemas: [SCIM_USER_SCHEMA],
  externalId: person.externalId,
  userName: person.email,
  name: { givenName: person.givenName, familyName: person.familyName },
  displayName: `${person.givenName} ${person.familyName}`,
  emails: [{ value: person.email, primary: true, type: 'work' }],
  active: true,
})

/** A PATCH body with one operation. */
export const scimPatch = (op: string, path: string, value: unknown) => ({
  schemas: [SCIM_PATCH_SCHEMA],
  Operations: [{ op, path, value }],
})
