/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator's secret store, which variables declared `fromStore` are read
 * from at run time.
 *
 * - `SECRETS_PROVIDER`: `vault` or `aws`. Unset, there is no store and a
 *   `fromStore` variable is read from the environment like any other.
 * - Vault (KV version 2): `VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_KV_MOUNT`
 *   (`secret` by default) and `VAULT_NAMESPACE`.
 * - AWS Secrets Manager: `AWS_REGION`, `AWS_ACCESS_KEY_ID`,
 *   `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, and `SECRETS_AWS_ENDPOINT`
 *   in place of the regional address.
 * - `SECRETS_CACHE_SECONDS`: how long a secret read is kept in memory, 0 to
 *   86400; unset is 300.
 * - `SECRETS_TIMEOUT_MS`: one deadline for a whole read, 500 to 30000; unset
 *   is 5000.
 *
 * The store is infrastructure the operator configures, so it lives in the
 * environment and never in the app config. A malformed or incomplete value
 * refuses the boot naming the variable, never quoting a credential. Pure: the
 * environment is a parameter.
 */

type Env = Readonly<Record<string, string | undefined>>

/** The variable naming the store's kind. */
export const SECRETS_PROVIDER_VAR = 'SECRETS_PROVIDER'

/** The seconds a read is kept when `SECRETS_CACHE_SECONDS` is unset. */
export const DEFAULT_SECRETS_CACHE_SECONDS = 300

/** The deadline of one read when `SECRETS_TIMEOUT_MS` is unset. */
export const DEFAULT_SECRETS_TIMEOUT_MS = 5000

const MAX_CACHE_SECONDS = 86_400
const MIN_TIMEOUT_MS = 500
const MAX_TIMEOUT_MS = 30_000

/** The settings both stores share. */
interface StoreTiming {
  readonly cacheSeconds: number
  readonly timeoutMs: number
}

/** Vault, read through its KV version 2 engine. */
export interface VaultStoreConfig extends StoreTiming {
  readonly provider: 'vault'
  /** The server's address, without a trailing slash. */
  readonly address: string
  readonly token: string
  readonly mount: string
  readonly namespace?: string
}

/** AWS Secrets Manager, or a service that answers as it does. */
export interface AwsStoreConfig extends StoreTiming {
  readonly provider: 'aws'
  /** The address `GetSecretValue` is posted to. */
  readonly endpoint: string
  readonly region: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly sessionToken?: string
}

/** The store, as the run reads it. */
export type SecretStoreConfig = VaultStoreConfig | AwsStoreConfig

const read = (env: Env, name: string): string | undefined => {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

const refuse = (message: string): never => {
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(message)
}

/** A loopback host: `localhost`, `127.0.0.0/8` or `::1`. */
const isLoopbackHost = (hostname: string): boolean =>
  hostname === 'localhost' ||
  hostname === '[::1]' ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)

/** Why `raw` cannot be a store address, or `undefined` when it can. */
const addressRefusal = (raw: string, name: string): string | undefined => {
  const url = URL.parse(raw)
  if (url === null || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    return `${name} must be an https address (or http on this host).`
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return `${name} must not carry a user, a password, a query or a fragment.`
  }
  return url.protocol === 'http:' && !isLoopbackHost(url.hostname)
    ? `${name} is an http address off this host, and the store's credential would cross the network in clear; use https.`
    : undefined
}

/**
 * The store's address with no trailing slash, or the refusal naming `name`:
 * not `http`/`https`, a user or password in it, a query or a fragment, or
 * `http` off this host (a credential would cross the network in clear).
 */
const storeAddress = (env: Env, name: string): string => {
  const raw = read(env, name) ?? refuse(`${SECRETS_PROVIDER_VAR} needs ${name}.`)
  const refusal = addressRefusal(raw, name)
  return refusal === undefined ? raw.replace(/\/+$/, '') : refuse(refusal)
}

const required = (env: Env, name: string): string =>
  read(env, name) ?? refuse(`${SECRETS_PROVIDER_VAR} needs ${name}.`)

/** A whole number from `min` to `max`, or the refusal naming the variable. */
const boundedInt = (
  env: Env,
  name: string,
  bounds: { readonly min: number; readonly max: number; readonly fallback: number }
): number => {
  const raw = read(env, name)
  if (raw === undefined) return bounds.fallback
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= bounds.min && value <= bounds.max
    ? value
    : refuse(
        `${name} must be a whole number between ${String(bounds.min)} and ${String(bounds.max)}; "${raw}" is not one.`
      )
}

const timingOf = (env: Env): StoreTiming => ({
  cacheSeconds: boundedInt(env, 'SECRETS_CACHE_SECONDS', {
    min: 0,
    max: MAX_CACHE_SECONDS,
    fallback: DEFAULT_SECRETS_CACHE_SECONDS,
  }),
  timeoutMs: boundedInt(env, 'SECRETS_TIMEOUT_MS', {
    min: MIN_TIMEOUT_MS,
    max: MAX_TIMEOUT_MS,
    fallback: DEFAULT_SECRETS_TIMEOUT_MS,
  }),
})

/** A KV mount: path segments of letters, digits, `.`, `_` and `-`, never `..`. */
const MOUNT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/

const vaultConfig = (env: Env): VaultStoreConfig => {
  const address = storeAddress(env, 'VAULT_ADDR')
  const token = required(env, 'VAULT_TOKEN')
  const mount = read(env, 'VAULT_KV_MOUNT') ?? 'secret'
  if (!MOUNT.test(mount) || mount.split('/').includes('..')) {
    return refuse('VAULT_KV_MOUNT must be a mount path of letters, digits, ".", "_" and "-".')
  }
  const namespace = read(env, 'VAULT_NAMESPACE')
  if (namespace !== undefined && !MOUNT.test(namespace)) {
    return refuse('VAULT_NAMESPACE must be a namespace path of letters, digits, ".", "_" and "-".')
  }
  return {
    provider: 'vault',
    address,
    token,
    mount,
    ...(namespace === undefined ? {} : { namespace }),
    ...timingOf(env),
  }
}

/** An AWS region name such as `eu-west-3`. */
const REGION = /^[a-z]{2}(-[a-z0-9]+){1,3}$/

const awsConfig = (env: Env): AwsStoreConfig => {
  const region = required(env, 'AWS_REGION')
  if (!REGION.test(region)) return refuse('AWS_REGION must be a region name such as eu-west-3.')
  const accessKeyId = required(env, 'AWS_ACCESS_KEY_ID')
  const secretAccessKey = required(env, 'AWS_SECRET_ACCESS_KEY')
  const sessionToken = read(env, 'AWS_SESSION_TOKEN')
  const endpoint =
    read(env, 'SECRETS_AWS_ENDPOINT') === undefined
      ? `https://secretsmanager.${region}.amazonaws.com`
      : storeAddress(env, 'SECRETS_AWS_ENDPOINT')
  return {
    provider: 'aws',
    endpoint,
    region,
    accessKeyId,
    secretAccessKey,
    ...(sessionToken === undefined ? {} : { sessionToken }),
    ...timingOf(env),
  }
}

/**
 * Read the store at boot and before each run that needs it. Unset
 * `SECRETS_PROVIDER` answers `undefined`: there is no store.
 *
 * @throws Error naming the variable when the provider is unknown, a setting it
 *   needs is missing or malformed, or its address would carry a credential in
 *   clear. The refusal never quotes a token or a key.
 */
export const parseSecretStore = (env: Env): SecretStoreConfig | undefined => {
  const provider = read(env, SECRETS_PROVIDER_VAR)
  if (provider === undefined) return undefined
  if (provider === 'vault') return vaultConfig(env)
  if (provider === 'aws') return awsConfig(env)
  return refuse(`${SECRETS_PROVIDER_VAR} must be "vault" or "aws"; "${provider}" is not one.`)
}

/** Whether the instance names a store, valid or not: a `fromStore` variable is then not read from the environment. */
export const namesSecretStore = (env: Env): boolean => read(env, SECRETS_PROVIDER_VAR) !== undefined
