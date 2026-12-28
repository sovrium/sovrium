/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { unknownNameIn, type UnknownName } from '@/domain/kernel/config-parsing/unknown-name'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { SOVRIUM_CLI_CLIENT_ID } from '@/domain/models/api/auth/auth'
import {
  CARRIED_BY_THE_LIBRARY_CLIENT,
  LIBRARY_REQUESTS,
  type LibraryRequestPath,
} from '@/domain/models/api/auth/library-requests'
import { callerSession, endpointAdmitsRequest, isCallerRequest } from './breached-password-guard'
import { invalidRequest } from './plugins/device-loopback'
import { mayActOnClient } from './plugins/oauth-server'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

/**
 * The requests of the sign-in library that give an access, a role or a session
 * are read whole: a name their endpoint does not take is refused with 400,
 * naming it, before anything is made or changed.
 *
 * The library validates a body by dropping what it does not know, so the names
 * are read here, off the body as it arrived. Which names a request takes is
 * its contract ({@link LIBRARY_REQUESTS}), and how an unknown one is found is
 * the engine's one way (`unknownNameIn`); this holds what is left: who is
 * judged, and the code each endpoint refuses with. A caller the endpoint
 * refuses anyway is left to it, so she gets the answer she always had.
 */

type Body = Readonly<Record<string, unknown>>

interface RequestDoor {
  /** Whether the endpoint would let this caller through to the body. */
  readonly admits: (
    ctx: AuthMiddlewareCtx,
    body: Body,
    authConfig: Auth | undefined
  ) => boolean | Promise<boolean>
  /** The refusal, in the endpoint's own words and code. */
  readonly refusal: (unknown: UnknownName) => APIError
  /** The body as its contract describes it, where it may arrive in another form. */
  readonly read?: (body: Body) => Body
}

const everyone = (): boolean => true

const signedIn = async (ctx: AuthMiddlewareCtx): Promise<boolean> =>
  !isCallerRequest(ctx) || (await callerSession(ctx)) !== undefined

const byItsOwnChecks = (
  ctx: AuthMiddlewareCtx,
  _body: Body,
  authConfig: Auth | undefined
): Promise<boolean> => endpointAdmitsRequest(ctx, authConfig)

const signUpIsOpen = (ctx: AuthMiddlewareCtx): boolean =>
  ctx.context.options.emailAndPassword?.disableSignUp !== true

const theCommandLine = (_ctx: AuthMiddlewareCtx, body: Body): boolean =>
  body['client_id'] === SOVRIUM_CLI_CLIENT_ID

/** Whoever may record a client, or change hers: the endpoint answers anyone else 401. */
const mayDoToClients =
  (action: 'create' | 'update') =>
  async (ctx: AuthMiddlewareCtx, _body: Body, authConfig: Auth | undefined): Promise<boolean> => {
    const caller = (await callerSession(ctx)) as
      | {
          readonly user?: { readonly role?: unknown }
          readonly session?: { readonly signInMethod?: unknown }
        }
      | undefined
    if (caller === undefined || authConfig === undefined) return false
    const { user, session } = caller
    return mayActOnClient(authConfig, action, {
      role: user?.role,
      signInMethod: session?.signInMethod,
    })
  }

const notValid = ({ message }: UnknownName): APIError =>
  new APIError('BAD_REQUEST', { message, code: 'VALIDATION_ERROR' })

/** Where a limit of a key goes, for the ones the library itself would read beside the scope. */
const notOfAKey = ({ path, message }: UnknownName): APIError =>
  new APIError('BAD_REQUEST', {
    message:
      path === 'organizationId'
        ? `${message} The organisation a key works in goes in scope.organization.`
        : message,
    code: 'INVALID_API_KEY_SCOPE',
  })

const notOfTheFlow = ({ message }: UnknownName): APIError => invalidRequest(message)

const notOfAClient = ({ message }: UnknownName): APIError =>
  new APIError('BAD_REQUEST', { error: 'invalid_client_metadata', error_description: message })

/** A form body carries the limits a program asks for as JSON text. */
const withReadScope = (body: Body): Body =>
  typeof body['key_scope'] === 'string'
    ? { ...body, key_scope: parseJsonText(body['key_scope']) ?? body['key_scope'] }
    : body

const DOORS: Readonly<Record<LibraryRequestPath, RequestDoor>> = {
  '/sign-in/email': { admits: everyone, refusal: notValid },
  '/sign-up/email': { admits: signUpIsOpen, refusal: notValid },
  '/change-password': { admits: byItsOwnChecks, refusal: notValid },
  '/admin/create-user': { admits: byItsOwnChecks, refusal: notValid },
  '/admin/update-user': { admits: byItsOwnChecks, refusal: notValid },
  '/api-key/create': { admits: signedIn, refusal: notOfAKey },
  '/api-key/update': { admits: signedIn, refusal: notOfAKey },
  '/device/code': { admits: theCommandLine, refusal: notOfTheFlow, read: withReadScope },
  '/device/approve': { admits: signedIn, refusal: notOfTheFlow },
  '/device/decide': { admits: signedIn, refusal: notOfTheFlow },
  '/device/api-key': { admits: theCommandLine, refusal: notOfTheFlow },
  // A refusal of the client gives nothing, so only an Allow is held to its names.
  '/oauth2/consent': {
    admits: async (ctx, body) => body['accept'] === true && (await signedIn(ctx)),
    refusal: notOfTheFlow,
  },
  '/oauth2/create-client': { admits: mayDoToClients('create'), refusal: notOfAClient },
  '/oauth2/update-client': { admits: mayDoToClients('update'), refusal: notOfAClient },
}

const isHeld = (path: string | undefined): path is LibraryRequestPath =>
  path !== undefined && Object.hasOwn(DOORS, path)

/** The names of the fields an account has in this app, its plugins' included. */
const accountFieldsOf = (ctx: AuthMiddlewareCtx): readonly string[] => {
  const { context } = ctx as {
    readonly context?: { readonly tables?: AuthMiddlewareCtx['context']['tables'] }
  }
  return Object.keys(context?.tables?.['user']?.fields ?? {})
}

/** The body without the name the library's browser client adds to any request. */
const ownNamesOf = ({ [CARRIED_BY_THE_LIBRARY_CLIENT]: _carried, ...body }: Body): Body => body

/** The `before` hook: refuse a request holding a name its endpoint does not take, or let it through. */
export const applyRequestNamesGuard = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<void> => {
  const { path } = ctx as { readonly path?: string }
  const sent: unknown = ctx.body
  if (!isHeld(path) || typeof sent !== 'object' || sent === null) return
  const door = DOORS[path]
  const body = ownNamesOf(sent as Body)
  const unknown = unknownNameIn(LIBRARY_REQUESTS[path](accountFieldsOf(ctx)))(
    door.read?.(body) ?? body
  )
  if (unknown === undefined || !(await door.admits(ctx, body, authConfig))) return
  throw door.refusal(unknown)
}
