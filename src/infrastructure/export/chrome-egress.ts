/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { addressRefusal } from '@/infrastructure/browser/browser-host-guard'
import {
  hasOnlyHttpProxies,
  judgeHost,
  outboundProxy,
  systemResolveHost,
} from '@/infrastructure/egress/host-resolution'
import { startLoopbackProxy, type LoopbackProxy } from '@/infrastructure/egress/loopback-proxy'
import { logWarningOnce } from '@/infrastructure/logging/logger'
import { declaredEgressProxy } from '@/infrastructure/process/egress-posture'
import { isLoopbackHost } from '@/infrastructure/process/security-posture'
import { hasSystemProxy } from '@/infrastructure/process/system-proxy'
import type { ProxyRoute } from '@/infrastructure/egress/proxy-hop'

/**
 * Every connection of the process's one Chrome, held to the hosts of the
 * browser session that is open (ADR-043).
 *
 * The Chrome the engine starts is given a loopback proxy as its only way out.
 * The proxy reaches a host when the open session lists it and the outbound
 * guard accepts it, at the address that was checked, and it goes on through
 * the operator's own proxy when one is set. Chrome resolves no name itself.
 *
 * One session holds the hosts at a time: the driver's one permit on Chrome
 * already makes sessions take turns, and a second one is refused here rather
 * than merged, so no session can reach what only another lists. Between
 * sessions nothing is reachable, which is what the document renderer needs:
 * the engine fetches a document's assets, its Chrome never does.
 *
 * Two Chromes keep their own way out: one the engine did not start
 * (`BROWSER_CDP_URL`), and one on a machine whose own settings name a proxy,
 * which only the browser can follow, or whose environment names one that is not
 * HTTP. The page guard is what holds those.
 */

/** The session whose hosts Chrome may reach, and why a host of it could not be. */
interface OpenSession {
  readonly allowedHosts: readonly string[]
  /** Chrome's own name for the failure, by host and port. */
  readonly failures: Map<string, string>
}

/** The process's proxy and the open session's hosts. Mutable on purpose: one Chrome per process. */
const chromeEgress: {
  proxy?: Promise<LoopbackProxy | undefined>
  open?: OpenSession
} = {}

const REFUSED: ProxyRoute = { kind: 'refused' }

/** The way to a host that was let through: the operator's proxy, or `addresses`. */
const wayTo = (target: URL, addresses: readonly string[] | undefined): ProxyRoute => {
  // Chrome never sends its own machine's addresses to a proxy it reads from the environment.
  const local = declaredEgressProxy() === undefined && isLoopbackHost(target.hostname)
  const proxy = local ? undefined : outboundProxy(target)
  return proxy === undefined ? { kind: 'direct', addresses } : { kind: 'proxy', proxy }
}

/** Where a connection to `target` goes, for the session now open. */
const routeOf = async (target: URL): Promise<ProxyRoute> => {
  const session = chromeEgress.open
  if (session === undefined) return REFUSED
  if (addressRefusal(target.href, session.allowedHosts) !== undefined) return REFUSED
  // Mutable on purpose: every address the verdict below was reached on.
  const checked: { addresses?: readonly string[] } = {}
  const verdict = await judgeHost(target, async (hostname) => {
    checked.addresses = await systemResolveHost(hostname)
    return checked.addresses
  })
  if (verdict.kind === 'refused' && verdict.detail === 'unresolvable') {
    session.failures.set(target.host, 'net::ERR_NAME_NOT_RESOLVED')
  }
  // Asked again after the lookup: the session may have ended meanwhile.
  if (verdict.kind === 'refused' || chromeEgress.open !== session) return REFUSED
  return wayTo(target, verdict.kind === 'pinned' ? checked.addresses : undefined)
}

/** The names Chrome gives the failures of a connection it makes itself. */
const CONNECTION_FAILURES: Readonly<Record<string, string>> = {
  ECONNREFUSED: 'net::ERR_CONNECTION_REFUSED',
  ETIMEDOUT: 'net::ERR_CONNECTION_TIMED_OUT',
  EHOSTUNREACH: 'net::ERR_ADDRESS_UNREACHABLE',
  ENETUNREACH: 'net::ERR_ADDRESS_UNREACHABLE',
}

const recordFailure = (target: URL, route: ProxyRoute, code: string | undefined): void => {
  const name =
    route.kind === 'proxy' ? 'net::ERR_PROXY_CONNECTION_FAILED' : CONNECTION_FAILURES[code ?? '']
  if (name !== undefined) chromeEgress.open?.failures.set(target.host, name)
}

/** Why the Chrome about to start keeps its own way out, or `undefined`. */
const ownWayOut = async (): Promise<string | undefined> => {
  if (declaredEgressProxy() !== undefined) return undefined
  if (await hasSystemProxy()) return "this machine's own settings name a proxy"
  return hasOnlyHttpProxies() ? undefined : 'the environment names a proxy that is not HTTP'
}

const startEgress = async (): Promise<LoopbackProxy | undefined> => {
  const reason = await ownWayOut()
  if (reason === undefined) return startLoopbackProxy({ route: routeOf, onFailure: recordFailure })
  logWarningOnce(
    `[browser] ${reason}: Chrome connects by itself, and its connections do not go through Sovrium. Set SOVRIUM_EGRESS_PROXY to have Sovrium carry them.`
  )
  return undefined
}

/**
 * The switches that make a Chrome's every connection go through the proxy,
 * started on the first call; none where Chrome keeps its own way out.
 * `<-loopback>` takes back the exemption Chrome gives the machine's own
 * addresses.
 */
export const chromeEgressArgv = async (): Promise<readonly string[]> => {
  const pending = chromeEgress.proxy ?? startEgress()
  chromeEgress.proxy = pending
  const proxy = await pending.catch((error: unknown) => {
    delete chromeEgress.proxy
    throw error
  })
  return proxy === undefined
    ? []
    : [`--proxy-server=http://127.0.0.1:${String(proxy.port)}`, '--proxy-bypass-list=<-loopback>']
}

/** What a session holds while it is open. */
export interface ChromeEgressSession {
  /** The credential Chrome answers the proxy with; `undefined` where it has none. */
  readonly credential: LoopbackProxy['credential'] | undefined
  /**
   * `message`, Chrome's account of a page that would not open, with the failure
   * the proxy met in place of the one Chrome sees behind it.
   */
  readonly explain: (url: string, message: string) => string
  /** Take the session's hosts back. */
  readonly end: () => void
}

/**
 * Let the process's Chrome reach `allowedHosts` until the session ends. The
 * tunnels the last session left are cut first, so none of its connections
 * serves this one.
 */
export const openChromeEgress = async (
  allowedHosts: readonly string[]
): Promise<ChromeEgressSession> => {
  const proxy = await chromeEgress.proxy
  if (chromeEgress.open !== undefined) {
    throw new Error('another browser session is open on this Chrome')
  }
  const session: OpenSession = { allowedHosts, failures: new Map() }
  chromeEgress.open = session
  proxy?.cutTunnels()
  return {
    credential: proxy?.credential,
    explain: (url, message) =>
      message.replace(
        /net::ERR_(?:EMPTY_RESPONSE|TUNNEL_CONNECTION_FAILED)/,
        (seen) => session.failures.get(URL.parse(url)?.host ?? '') ?? seen
      ),
    end: () => {
      if (chromeEgress.open === session) delete chromeEgress.open
    },
  }
}

/** Stop the proxy, with the Chrome it served. */
export const closeChromeEgress = (): void => {
  const pending = chromeEgress.proxy
  delete chromeEgress.proxy
  // Not a swallow: a proxy that never started has nothing to close.
  void pending?.then((proxy) => proxy?.close()).catch(() => undefined)
}
