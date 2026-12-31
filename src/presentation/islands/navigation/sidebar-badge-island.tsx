/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useRef, useState } from 'react'
import { computeSidebarEntryBadgeClasses } from '@/presentation/design/sidebar-menu-default-classes'
import { fetchCoalesced } from '../runtime/coalesced-read'
import { derivedReads, type DerivedRead } from '../runtime/page-write-state'
import { applyDestructiveCount } from './sidebar-collapsible-count'
import type { ReactElement } from 'react'

/**
 * The live count beside a sidebar entry.
 *
 * The other branch of `SidebarNavItem.badge` is a literal, which the server
 * renders and this island never sees. A COUNT cannot be a literal: it is stale
 * the moment the config is written, so it is read from an endpoint — and an
 * endpoint read means the client, because the count is per-operator and often
 * per-session.
 *
 * Islanded on its own, rather than folded into `sidebar-groups`, because the
 * two mount in different places: a badge sits INSIDE an authored, fully
 * server-rendered entry, while `sidebar-groups` replaces a group's fetched
 * half. Sharing one island would mean one marker doing two unrelated jobs.
 */

interface SidebarBadgeIslandProps {
  /** Read endpoint whose response carries the count. */
  readonly endpoint?: string
  /** Dot path to the count inside the response envelope. */
  readonly valuePath?: string
  /**
   * `destructive`: a count of failures. The host is a bare box, so this island
   * draws the badge itself — only when the count is non-zero — and tells the
   * collapsible group around it (see `sidebar-collapsible-count.ts`).
   */
  readonly variant?: 'secondary' | 'destructive'
  /** The sidebar's own `parts.badge` class, for the badge this island draws. */
  readonly part?: string
}

/**
 * Read a dot path out of a response envelope.
 *
 * Returns `undefined` for a path that does not resolve or resolves to something
 * that is not a number — a badge showing `[object Object]` is worse than one
 * showing nothing.
 */
function readPath(body: unknown, path: string): number | undefined {
  const value = path
    .split('.')
    .reduce<unknown>(
      (node, key) =>
        node !== null && typeof node === 'object'
          ? (node as Record<string, unknown>)[key]
          : undefined,
      body
    )
  if (typeof value === 'number' && Number.isFinite(value)) return value
  // A count arriving as a string is the ordinary shape of a Postgres `int8`, so
  // it is accepted rather than dropped.
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return undefined
}

/**
 * GET the endpoint through `read` and take the count.
 *
 * Never throws and never surfaces an error state: a badge that cannot be read
 * renders nothing, leaving the entry exactly as the server drew it. A nav entry
 * is navigation first, and a failed count must not take it down.
 *
 * On mount `read` is coalesced, because a sidebar commonly carries several
 * badges reading ONE envelope at different paths (the console's attention
 * counts are three) and they all mount in the same commit: each keeps its own
 * path, they share the one request in flight. Credentialed, so an admin read
 * endpoint authorizes it. After a write, `read` is the write runtime's, which
 * reads each address once, in the batch of the page's other figures.
 */
async function fetchCount(
  read: (address: string) => Promise<Response>,
  endpoint: string,
  valuePath: string
): Promise<number | undefined> {
  try {
    const response = await read(endpoint)
    if (!response.ok) return undefined
    return readPath(await response.json(), valuePath)
  } catch {
    return undefined
  }
}

/**
 * The badge's count: read once on mount, with a plain request, and again after
 * a write of what it counts (the table its address reads; any write, for an
 * address naming none), the write runtime asking through `page-write-state.ts`.
 * No query cache: a sidebar is on nearly every page, and the query observer
 * would be paid there for one number.
 */
function useBadgeCount(endpoint: string | undefined, valuePath: string): number | undefined {
  const [count, setCount] = useState<number | undefined>(undefined)
  useEffect(() => {
    if (endpoint === undefined) return
    let live = true
    // Its first read stops with the badge: a page left before the count came asks for nothing more.
    const stop = new AbortController()
    const take = (value: number | undefined): void => {
      // A failed re-read keeps the count shown: only a fresh figure replaces it.
      if (live && value !== undefined) setCount(value)
    }
    void fetchCount((url) => fetchCoalesced(url, stop.signal), endpoint, valuePath).then(take)
    // A records address names the table it counts; any other names none.
    const table = /^\/api\/tables\/([^/?#]+)/.exec(endpoint)?.[1]
    const figure: DerivedRead = {
      reads: table === undefined ? undefined : [table],
      refresh: async (read) => take(await fetchCount(read, endpoint, valuePath)),
    }
    derivedReads.add(figure)
    return () => {
      live = false
      stop.abort()
      derivedReads.delete(figure)
    }
  }, [endpoint, valuePath])
  return count
}

/** The destructive count: the badge itself, drawn only when there is a failure. */
function DestructiveCount({
  count,
  part,
}: {
  readonly count: number | undefined
  readonly part: string | undefined
}): ReactElement {
  const anchor = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const host = anchor.current?.parentElement
    if (count !== undefined && host !== null && host !== undefined) {
      applyDestructiveCount(host, count)
    }
  }, [count])
  return (
    <>
      <span
        ref={anchor}
        hidden
      />
      {count !== undefined && count > 0 && (
        <span
          data-slot="sidebar-menu-badge"
          data-component-type="badge"
          className={`${computeSidebarEntryBadgeClasses('destructive')}${part === undefined ? '' : ` ${part}`}`}
        >
          {count}
        </span>
      )}
    </>
  )
}

export default function SidebarBadgeIsland({
  endpoint,
  valuePath = 'total',
  variant = 'secondary',
  part,
}: SidebarBadgeIslandProps): ReactElement | string | undefined {
  const count = useBadgeCount(endpoint, valuePath)

  if (variant === 'destructive') {
    return (
      <DestructiveCount
        count={count}
        part={part}
      />
    )
  }
  // The host `<span>` is server-rendered with the badge's own styling, so the
  // island contributes the number and nothing else — wrapping it in an element
  // here would nest a second badge inside the first.
  if (count === undefined) return undefined
  return String(count)
}
