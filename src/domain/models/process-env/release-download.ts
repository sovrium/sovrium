/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  EMBEDDED_RELEASE_SIGNING_KEYS,
  isLoopbackHost,
  releaseAssetUrlOn,
  startedReleaseKeys,
  type ReleaseSigningKey,
} from '@/domain/kernel/identity/release-signature'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { parsePublicKeyring } from './host-actions'

/**
 * Where Sovrium releases are read and downloaded from, and which keys judge
 * them — read by `sovrium update`, its `--check`, a server's daily release
 * check and the `instance/engineInstall` step alike.
 *
 * `SOVRIUM_UPDATE_API_HOST` names a stand-in for `api.github.com`, where the
 * newest release and the published advisories are read. A GitHub token from
 * the environment goes to `https://api.github.com` itself and nowhere else:
 * never to a stand-in API host, never to the download host.
 *
 * `SOVRIUM_UPDATE_DOWNLOAD_HOST` names a mirror in place of `github.com`. A
 * mirror carries no trust: a release is accepted only when signed by a key the
 * running binary ships, so a mirror can withhold a release, never substitute
 * one. The one variable that changes the keys, `SOVRIUM_UPDATE_SIGNING_KEYS`,
 * is honoured only when the download host is loopback — a test stand-in.
 */

type Env = Readonly<Record<string, string | undefined>>

/** Replaces `github.com` as the host release assets are downloaded from. */
export const SOVRIUM_UPDATE_DOWNLOAD_HOST_VAR = 'SOVRIUM_UPDATE_DOWNLOAD_HOST'

/**
 * Replaces the embedded keys, in the `<id>:<base64>[,…]` format of
 * `SOVRIUM_BUNDLE_PUBLIC_KEYS`, so a spec can sign its stand-in release with a
 * key it has just generated. Honoured ONLY for a loopback download host.
 */
export const SOVRIUM_UPDATE_SIGNING_KEYS_VAR = 'SOVRIUM_UPDATE_SIGNING_KEYS'

/** The instant an override key is valid from: always already in the past. */
const OVERRIDE_VALID_FROM = '1970-01-01T00:00:00.000Z'

/** Replaces `api.github.com` for both reads: the newest release and the advisories. */
export const SOVRIUM_UPDATE_API_HOST_VAR = 'SOVRIUM_UPDATE_API_HOST'

/** GitHub's API host: the default for both release reads, and the one host a token goes to. */
export const GITHUB_API_HOST = 'api.github.com'

/** The API host both release reads go to: `SOVRIUM_UPDATE_API_HOST`, else `api.github.com`. */
export const resolveReleaseApiHost = (env: Env): string =>
  env[SOVRIUM_UPDATE_API_HOST_VAR] || GITHUB_API_HOST

/**
 * The GitHub token in the environment: `GH_TOKEN`, then `GITHUB_TOKEN` (the
 * `gh` CLI's order); empty is unset.
 */
const githubTokenFrom = (env: Env): string | undefined =>
  [env['GH_TOKEN'], env['GITHUB_TOKEN']].map((value) => value?.trim() ?? '').find(Boolean)

/** Whether `url` is GitHub's own API: https, host exactly `api.github.com`, default port. */
const isGitHubApiUrl = (url: string): boolean => {
  const parsed = parseUrl(url)
  return (
    parsed !== undefined &&
    parsed.protocol === 'https:' &&
    parsed.hostname === GITHUB_API_HOST &&
    parsed.port === ''
  )
}

/**
 * The GitHub token a request to `url` may carry: the environment's token when
 * `url` is GitHub's own API over https, else none. A mirror named by
 * `SOVRIUM_UPDATE_API_HOST`, a look-alike host, plain http, a redirect hop
 * elsewhere and the download host never receive it.
 */
export const githubTokenFor = (url: string, env: Env): string | undefined =>
  isGitHubApiUrl(url) ? githubTokenFrom(env) : undefined

/** The download host releases come from: `SOVRIUM_UPDATE_DOWNLOAD_HOST`, else `github.com`. */
export const resolveReleaseDownloadHost = (env: Env): string =>
  env[SOVRIUM_UPDATE_DOWNLOAD_HOST_VAR] || 'github.com'

/** The download URL of one release asset, on the host the environment names. */
export const releaseAssetUrl = (version: string, file: string, env: Env): string =>
  releaseAssetUrlOn(resolveReleaseDownloadHost(env), version, file)

/**
 * The keys a download is judged against, at `now`.
 *
 * The override applies only when `loopbackDownload` — the download host is a
 * local stand-in for GitHub. A release fetched from anywhere else is always
 * judged against the embedded keys, so the variable can never make a real
 * download trust a key the binary does not ship. A malformed override throws,
 * naming the variable; the caller turns that into a refusal.
 */
export const resolveReleaseSigningKeys = (options: {
  readonly loopbackDownload: boolean
  readonly now: number
  readonly env: Env
  readonly embedded?: readonly ReleaseSigningKey[]
}): readonly ReleaseSigningKey[] => {
  const { env } = options
  const embedded = options.embedded ?? EMBEDDED_RELEASE_SIGNING_KEYS
  const override = env[SOVRIUM_UPDATE_SIGNING_KEYS_VAR]?.trim() ?? ''
  const keys =
    override !== '' && options.loopbackDownload
      ? parsePublicKeyring(SOVRIUM_UPDATE_SIGNING_KEYS_VAR, env).map((key) => ({
          id: key.keyId,
          publicKey: key.publicKey,
          validFrom: OVERRIDE_VALID_FROM,
        }))
      : embedded
  return startedReleaseKeys(keys, options.now)
}

/**
 * The release keys a download from `host` is judged against, at `now`: the
 * `SOVRIUM_UPDATE_SIGNING_KEYS` override for a loopback host only, the
 * embedded keys for every other host. Throws on a malformed override.
 */
export const releaseKeysFor = (options: {
  readonly host: string
  readonly now: number
  readonly env: Env
  readonly embedded?: readonly ReleaseSigningKey[]
}): readonly ReleaseSigningKey[] =>
  resolveReleaseSigningKeys({
    loopbackDownload: isLoopbackHost(options.host),
    now: options.now,
    env: options.env,
    ...(options.embedded === undefined ? {} : { embedded: options.embedded }),
  })
