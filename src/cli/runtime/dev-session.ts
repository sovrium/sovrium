/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { isBehindDeclaredProxy } from '@/domain/kernel/url/request-base-url'
import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import { resolveTrustedProxyHops } from '@/domain/models/process-env/proxy'
import { resolveBindHost, resolveListenUnix } from '@/domain/models/process-env/server-lifecycle'
import type { Auth } from '@/domain/models/app/auth/auth'

/**
 * The facts of one `sovrium dev` session that hold whatever the config says
 * next: where its data lives, which account it creates, which password that
 * account takes, and the record a second run reads to answer "already
 * serving". Pure apart from the session file, so `sovrium dev` can import it
 * before the render tree reads the environment it is about to set.
 */

/** The dev data directory, relative to the project directory. */
export const DEV_DATA_SEGMENTS = ['.sovrium', 'dev'] as const

/** `<projectDir>/.sovrium/dev` — the data, lock and status of every dev session. */
export const devDataDir = (projectDir: string): string => join(projectDir, ...DEV_DATA_SEGMENTS)

/** The one password every dev session gives its accounts, unless the environment names another. */
export const DEV_ADMIN_PASSWORD = 'sovrium-dev-password'

/**
 * The dev admin's email for an app: `admin@<slug>.local`, where the slug is
 * the app name without an npm-style `@scope/`, lower-cased, every run of
 * characters outside `a-z0-9-` made one `-`. `@acme/crm.app` → `admin@crm-app.local`.
 */
export const devAdminEmail = (appName: string): string => {
  const unscoped = appName.replace(/^@[^/]+\//, '').toLowerCase()
  const slug = unscoped
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return `admin@${slug === '' ? 'app' : slug}.local`
}

/** The dev password a session uses, or why it refuses the one it was given. */
export type DevPasswordResolution =
  { readonly password: string; readonly source: 'default' | 'env' } | { readonly refusal: string }

/**
 * The password of the dev accounts: an ambient non-empty `SOVRIUM_DEV_PASSWORD`
 * wins, else {@link DEV_ADMIN_PASSWORD}. One shorter than the app's minimum
 * length is refused — before anything is deleted — naming the variable to change.
 */
export const resolveDevPassword = (
  env: Readonly<Record<string, string | undefined>>,
  minLength: number
): DevPasswordResolution => {
  const ambient = env['SOVRIUM_DEV_PASSWORD'] ?? ''
  if (ambient === '') return { password: DEV_ADMIN_PASSWORD, source: 'default' }
  if (ambient.length < minLength) {
    return {
      refusal: `Error: SOVRIUM_DEV_PASSWORD is shorter than this app's minimum password length (${String(minLength)}). Set a longer one, or unset it to use the default.`,
    }
  }
  return { password: ambient, source: 'env' }
}

/**
 * Why `sovrium dev` refuses the `DATABASE_URL` database, or `undefined` when it
 * may use it. That database is not the disposable one under `.sovrium/dev/`:
 * a `.env` still pointing at production would otherwise gain an admin whose
 * password is printed in the manual. So it takes `--external-database`, and
 * then a password of the developer's own — never {@link DEV_ADMIN_PASSWORD}.
 * An app that declares no `auth` creates no account, so it needs no password.
 * Neither refusal prints the password.
 */
export const externalDatabaseRefusal = (
  env: Readonly<Record<string, string | undefined>>,
  externalDatabase: boolean,
  passwordSource: 'default' | 'env',
  hasAuth: boolean
): string | undefined => {
  if ((env['DATABASE_URL'] ?? '') === '') return undefined
  if (!externalDatabase) {
    return (
      'Error: DATABASE_URL names a database outside .sovrium/dev/ — nothing was created.\n\n' +
      'If that database is meant for development, run sovrium dev --external-database.'
    )
  }
  if (hasAuth && passwordSource === 'default') {
    return (
      'Error: --external-database needs SOVRIUM_DEV_PASSWORD — nothing was created.\n\n' +
      'Set SOVRIUM_DEV_PASSWORD to the password the dev accounts take in that database.'
    )
  }
  return undefined
}

const OWN_PASSWORD_NEEDED = 'so the dev accounts need a password of your own — nothing was created.'

/** The refusal of one road that publishes the session, naming the variable to unset. */
const roadRefusal = (said: string, variable: string): string =>
  `Error: ${said}, ${OWN_PASSWORD_NEEDED}\n\nSet SOVRIUM_DEV_PASSWORD to a password of your own, or unset ${variable}.`

/** The variables the engine reads as the app's address, in the order it reads them. */
const ADDRESS_VARIABLES = ['BASE_URL', 'SOVRIUM_BASE_URL'] as const

/** An address as its scheme, host, port and path: never the user name or password it carries. */
const withoutCredentials = (url: Readonly<URL>): string =>
  `${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}`

/**
 * The refusal of one declared address, or `undefined` when it is unset, empty
 * or loopback. An address the command cannot read says nothing about where the
 * app is served, so it counts as published, named by its variable alone.
 */
const addressRefusal = (
  env: Readonly<Record<string, string | undefined>>,
  variable: (typeof ADDRESS_VARIABLES)[number]
): string | undefined => {
  const declared = env[variable] || undefined
  if (declared === undefined) return undefined
  const url = parseUrl(declared)
  if (url === undefined)
    return roadRefusal(`${variable} is set to an address sovrium dev cannot read`, variable)
  if (isLoopbackHostname(url.hostname)) return undefined
  return roadRefusal(
    `${variable}=${withoutCredentials(url)} says this app is reached at an address other machines use`,
    variable
  )
}

/** The first road, after the bind address, that serves the session to other machines. */
const publishingRoad = (env: Readonly<Record<string, string | undefined>>): string | undefined => {
  const socket = resolveListenUnix(env)
  if (socket !== undefined)
    return roadRefusal(
      `SOVRIUM_LISTEN_UNIX=${socket} serves this app on a socket a proxy can publish to other machines`,
      'SOVRIUM_LISTEN_UNIX'
    )
  const hops = resolveTrustedProxyHops(env)
  if (isBehindDeclaredProxy(hops))
    return roadRefusal(
      `TRUSTED_PROXY_HOPS=${String(hops)} says a proxy publishes this app to other machines`,
      'TRUSTED_PROXY_HOPS'
    )
  return ADDRESS_VARIABLES.map((variable) => addressRefusal(env, variable)).find(
    (refusal) => refusal !== undefined
  )
}

/**
 * Why `sovrium dev` refuses to serve where other machines can reach it, or
 * `undefined` when it may. The session is the developer's own only by the
 * strict reading the developer-only routes use: anyone on the network reaches
 * the sign-in page otherwise, and {@link DEV_ADMIN_PASSWORD} is printed in the
 * manual. So an app that declares `auth` takes a password of the developer's
 * own on each road that publishes it, the first one found named, in this
 * order: a bind address off loopback (`SOVRIUM_BIND_HOST` other than
 * `localhost`, `127.0.0.0/8` or `::1`), a Unix socket (`SOVRIUM_LISTEN_UNIX`),
 * a declared proxy (`TRUSTED_PROXY_HOPS` of 1 or more), and a `BASE_URL` or
 * `SOVRIUM_BASE_URL` (each set one, `BASE_URL` first) whose host is not
 * loopback or that the command cannot read as an address. An app with no
 * `auth` creates no account, so it needs none. The refusal never prints the
 * password, nor the user name or password an address carries.
 */
export const offLoopbackRefusal = (
  env: Readonly<Record<string, string | undefined>>,
  passwordSource: 'default' | 'env',
  hasAuth: boolean
): string | undefined => {
  if (!hasAuth || passwordSource === 'env') return undefined
  const { host } = resolveBindHost(env)
  if (!isLoopbackHostname(host))
    return (
      `Error: SOVRIUM_BIND_HOST=${host} serves this app to other machines, ${OWN_PASSWORD_NEEDED}\n\n` +
      'Set SOVRIUM_DEV_PASSWORD to a password of your own, or bind localhost.'
    )
  return publishingRoad(env)
}

/**
 * The page `sovrium dev` opens: the app's sign-in page when the app declares
 * `auth` AND a page at that path (a localized path counts when one of its
 * languages has it), else the app's root.
 */
export const devOpenUrl = (
  app: {
    readonly auth?: Pick<Auth, 'loginPage'> | undefined
    readonly pages?:
      ReadonlyArray<{ readonly path: string | Readonly<Record<string, string>> }> | undefined
  },
  url: string
): string => {
  if (app.auth === undefined) return url
  const loginPage = loginPageOf(app.auth)
  const declared = (app.pages ?? []).some((page) =>
    typeof page.path === 'string'
      ? page.path === loginPage
      : Object.values(page.path).includes(loginPage)
  )
  return declared ? `${url.replace(/\/$/, '')}${loginPage}` : url
}

/** What a live session records for the next `sovrium dev` to repeat. */
export interface DevSessionFile {
  readonly appName: string
  readonly email?: string
  readonly password?: string
  readonly url: string
  readonly signInUrl: string
  readonly startedAt: string
}

const SESSION_FILE_NAME = 'dev-session.json'

/** `<devDir>/dev-session.json`. */
export const devSessionPath = (devDir: string): string => join(devDir, SESSION_FILE_NAME)

/** Write the session record, readable by its owner only — it holds a password. */
export const writeDevSession = async (devDir: string, session: DevSessionFile): Promise<void> => {
  await mkdir(devDir, { recursive: true })
  const path = devSessionPath(devDir)
  await writeFile(path, `${JSON.stringify(session, undefined, 2)}\n`, { mode: 0o600 })
  // `mode` applies only when the file is created; a rewrite keeps the old one.
  await chmod(path, 0o600)
}

const isSessionFile = (value: unknown): value is DevSessionFile =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { appName?: unknown }).appName === 'string' &&
  typeof (value as { url?: unknown }).url === 'string'

/** The session record, or `undefined` when there is none or it cannot be read. */
export const readDevSession = async (devDir: string): Promise<DevSessionFile | undefined> => {
  const text = await readFile(devSessionPath(devDir), 'utf-8').catch(() => undefined)
  if (text === undefined) return undefined
  const parsed = parseJsonText(text)
  return isSessionFile(parsed) ? parsed : undefined
}
