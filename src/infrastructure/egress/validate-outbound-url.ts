/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  classifyOutboundHost,
  isReachableByListedHost,
  type OutboundHostClass,
} from '@/domain/kernel/url/outbound-host-class'
import {
  isListedPrivateOutboundHost,
  isSsrfRelaxed,
} from '@/infrastructure/process/security-posture'

/**
 * Discriminator on `OutboundUrlIssue`. Lets ops tell legitimate intra-VPC
 * blocks (`'private-host'`) apart from misconfigured operator input
 * (`'invalid-url'`) without parsing the message string.
 */
export type OutboundUrlReason = 'invalid-url' | 'unsupported-protocol' | OutboundHostClass

export interface OutboundUrlIssue {
  readonly url: string
  readonly reason: OutboundUrlReason
}

/**
 * Discriminated-union result mirroring the codebase's existing
 * `RefreshResult` convention (see `infrastructure/connections/token-refresh.ts`).
 * Avoids throws so the helper plays well with `eslint-plugin-functional`'s
 * `no-throw-statements` rule and stays easy to consume from both plain
 * async code and Effect.gen pipelines.
 */
export type ValidateOutboundUrlResult =
  | { readonly ok: true; readonly url: URL }
  | { readonly ok: false; readonly issue: OutboundUrlIssue }

/**
 * Reject outbound `fetch` targets that point at internal infrastructure or
 * use protocols other than http(s). Returns a discriminated-union result;
 * callers branch on `.ok` and read either `.url` (parsed) or `.issue`
 * (with structured `reason`).
 *
 * Scope (URL-level only — no DNS resolution):
 *   - Invalid URL strings → `'invalid-url'`
 *   - Non-http/https protocols → `'unsupported-protocol'`
 *     (file://, ftp://, javascript:, data:, …)
 *   - A localhost, link-local or private host → its class, as
 *     `classifyOutboundHost` (`domain/kernel/url/outbound-host-class.ts`)
 *     judges its spelling.
 *
 * Spelling only: a NAME is judged here by how it is written, so
 * `https://internal.example` resolving to 10.0.0.1 passes this function. What a
 * name resolves to is `host-resolution.ts`'s: it asks the resolver, refuses a
 * name when any answer is an address this function refuses as a literal, and
 * pins the request to the address it checked. `guardedFetch` applies it by
 * default on every hop; a caller opts out only with `resolveHost: null` and a
 * stated reason.
 *
 * Trust model: an outbound URL is not always the operator's. A whole-URL
 * template (`url: '{{trigger.data.url}}'`) takes it from the request that
 * triggered the run, and a redirect takes it from whoever answered. Every
 * consumer therefore treats the URL as untrusted input.
 */
export function validateOutboundUrl(
  rawUrl: string,
  rule: { readonly listedPrivateHostsOnly?: boolean } = {}
): ValidateOutboundUrlResult {
  const parsed = parseUrl(rawUrl)
  if (parsed === undefined) return reject(rawUrl, 'invalid-url')
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return reject(rawUrl, 'unsupported-protocol')
  }

  // SSRF guarding is ALWAYS ON by default and relaxes ONLY under the explicit
  // `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` (or master `SOVRIUM_ALLOW_INSECURE`)
  // opt-out — independent of NODE_ENV and of the server's bind host. Local
  // development that legitimately targets `http://localhost:<port>` (in-process
  // mock services, the E2E mock server on 127.0.0.1:4300, the webhook receiver
  // on 127.0.0.1:4200) sets the opt-out: the E2E harness does so in
  // `[internal ref]`, and a developer wiring against a local upstream
  // sets it in their `.env`. Programmer errors (invalid URLs, non-http(s)
  // protocols) still reject because they don't depend on the opt-out.
  // A caller whose address usually comes from run data (`listedPrivateHostsOnly`)
  // is not lifted by the opt-out: only a listed host below may be private.
  if (isSsrfRelaxed() && rule.listedPrivateHostsOnly !== true) {
    return { ok: true, url: parsed }
  }

  const reason = classifyOutboundHost(parsed.hostname)
  if (reason === undefined) return { ok: true, url: parsed }
  // A host `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists may be a private or
  // loopback address, never a link-local or cloud metadata one.
  if (isReachableByListedHost(parsed.hostname) && isListedPrivateOutboundHost(parsed)) {
    return { ok: true, url: parsed }
  }
  return reject(rawUrl, reason)
}

const parseUrl = (rawUrl: string): URL | undefined => {
  try {
    return new URL(rawUrl)
  } catch {
    return undefined
  }
}

const reject = (url: string, reason: OutboundUrlReason): ValidateOutboundUrlResult => ({
  ok: false,
  issue: { url, reason },
})
