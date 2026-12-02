/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_SEARCH_URL`: the search service an `http/search` step queries, a
 * SearXNG-compatible endpoint the operator runs or chooses (the step asks
 * `GET <url>/search?q=…&format=json`). Unset, no service is configured and a
 * search step fails naming this variable.
 *
 * The service is infrastructure, like SMTP and the AI provider, so it is named
 * in the environment and never in the app config. It is reached through the
 * outbound guard like any host; a service on the same machine is allowed by
 * listing it in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`. A value that is not an
 * `http` or `https` URL refuses the boot, naming the variable. Pure.
 */

/** The variable naming the search service. */
export const SOVRIUM_SEARCH_URL_VAR = 'SOVRIUM_SEARCH_URL'

/**
 * Read the search service at boot: its base URL without a trailing slash, or
 * `undefined` when unset or blank.
 *
 * @throws Error naming the variable when the value is not an `http` or `https`
 *   URL, or carries a query or a fragment.
 */
export const parseSovriumSearchUrl = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = env[SOVRIUM_SEARCH_URL_VAR]?.trim() ?? ''
  if (raw === '') return undefined
  const url = (() => {
    try {
      return new URL(raw)
    } catch {
      return undefined
    }
  })()
  if (
    url === undefined ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_SEARCH_URL_VAR} must be an http or https URL without a query; "${raw}" is not one.`
    )
  }
  return raw.replace(/\/+$/, '')
}
