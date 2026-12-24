/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * The app connection every page of a signed-in reader opens when it reads a
 * table or the app declares `auth.presence`: one WebSocket to
 * `/api/realtime/connection`, held while the page is open. Its being open is
 * what makes her online; its closing, with her last page, is what dates her
 * `lastSeen`.
 *
 * It carries the changes other people make to the tables the page reads, as
 * the server judges them for her (`api/tables/app-connection-rows.ts`). The
 * script names the page by its address, never its tables: the server reads
 * them off that page (`api/tables/app-connection-page.ts`). Each change, a
 * table's `resync` and a comment change of a thread it follows are raised as a
 * `sovrium:row-event` event for the islands to apply
 * (`islands/runtime/apply-write-remote.ts`).
 *
 * On its first opening only, it says when the page's reads began (`since`), and
 * the changes made since then are sent first, marked `replay`. A replayed
 * change is kept for 30 seconds and raised again each time an island of the
 * page becomes ready (`data-island-ready`), so an element mounting after it
 * arrived still takes it; applying a change twice changes nothing. A change
 * that arrives live while an island of the page is not ready yet (its script
 * still on its way) is kept and raised again the same way: the island that was
 * not listening takes it once it is. Once it
 * opens again after a drop, a `sovrium:row-event` of type `reconnect` says that
 * what was sent meanwhile is lost: a reconnect replays nothing.
 *
 * When she moves to another page in place (`sovrium:navigated`), it names that
 * page and its threads in a `follow` message on the same socket, and the
 * server follows that page from then on; a socket not open then reopens onto
 * the page she is on.
 *
 * Its state is kept on the root element's `data-page-connection` once it
 * first opens (`connected`, `reconnecting` while it opens again after a drop,
 * `disconnected` once it gave up; absent while the first opening is on its way), and each change is raised as a
 * `sovrium:page-connection` event, so a grid can tell its reader when the
 * page has stopped following other people's changes.
 *
 * Hand-minified and inlined, like the analytics beacon: it must run on a page
 * that loads no other script. It reconnects after a dropped connection, five
 * times at most, the k-th attempt k times a spread the page draws once, from
 * `Math.random`, between 1 s and 3 s: pages a restart dropped together do not
 * all come back in the same instant. Once it gave up, it tries nothing on its
 * own: the network coming back (`online`) or its tab shown again
 * (`visibilitychange`) starts one new series of five, spread the same way;
 * a signal while a series runs starts none. A visitor without an account is never
 * sent it, so nothing on her page names presence or follows a table.
 *
 * Every thread and conversation drawn with `data-follow-table` /
 * `data-follow-record` is followed on the same connection, for its comment
 * changes; the first one is also followed for who is typing in it: a
 * `sovrium:typing` event a composer raises is sent on it, and each `typing`
 * frame it receives is raised as a `sovrium:typing-frame` event for the frame to
 * draw, and kept, by person, on `window.sovriumTyping`, so a frame drawn after
 * it arrived still shows it. One socket per page.
 *
 * When the server closes it because the session ended (`4401`) or the
 * reader's access changed (`4001`), it says so as every page socket does
 * (`islands/navigation/spa-nav-account.ts` listens): a `sovrium:reader-changed` event and a
 * `data-reader-changed` mark on the root element, so in-page navigation never
 * shows again a page it kept for her.
 */
const appConnectionScript = (since: string): string =>
  `(function(){var a="addEventListener",E=document.documentElement,n=0,c=0,r=1+2*Math.random(),s=null,p="",h=[],d=document,l=location,k=Date.now(),t=window.sovriumTyping={},e=encodeURIComponent,y="readyState";function F(){return[].map.call(d.querySelectorAll("[data-follow-table][data-follow-record]"),function(f){return f.getAttribute("data-follow-table")+":"+f.getAttribute("data-follow-record")}).join(",")}function u(){p=l.pathname;return(l.protocol==="https:"?"wss://":"ws://")+l.host+"/api/realtime/connection?"+(c?"":"since=${since}&")+"page="+e(p)+"&follow="+e(F())}function C(x,m){d.dispatchEvent(new CustomEvent(x,{detail:m}))}function v(m){C("sovrium:row-event",m)}function w(){if(s&&s[y]===1&&p!==l.pathname){p=l.pathname;s.send(JSON.stringify({type:"follow",page:p,follow:F()}))}}function q(x){E.setAttribute("data-page-connection",x);C("sovrium:page-connection",{status:x})}function o(){s=new WebSocket(u());s.onopen=function(){n=0;q("connected");if(c++)v({type:"reconnect"});w()};s.onmessage=function(x){try{var m=JSON.parse(x.data);if(m&&m.type==="typing"){t[m.userId]={frame:m,at:Date.now()};C("sovrium:typing-frame",m)}else if(m&&/^(change|delete|resync|comment)$/.test(m.type)){if(m.replay||d.querySelector("[data-island]:not([data-island-ready])"))h.push(m);v(m)}}catch(z){}};s.onclose=function(x){if(x.code===4401||x.code===4001){E.setAttribute("data-reader-changed","");C("sovrium:reader-changed",{code:x.code})}if(x.code!==1008&&n<5)b();else{if(n>4)n=6;q("disconnected")}}}function b(){n++;q("reconnecting");setTimeout(o,1e3*n*r)}function g(){if(n>5&&!d.hidden){n=0;b()}}new MutationObserver(function(){if(Date.now()-k<3e4)h.forEach(v)}).observe(d,{subtree:!0,attributeFilter:["data-island-ready"]});d[a]("sovrium:navigated",w);d[a]("sovrium:typing",function(x){if(s&&s[y]===1)s.send(JSON.stringify({type:"typing",typing:!!(x.detail&&x.detail.typing)}))});self[a]("online",g);d[a]("visibilitychange",g);o()})();`

/** The tables a binding reads: its table and the ones stamped on it (lookups, rollups); none for a system source. */
const sourceTables = (source: Readonly<Record<string, unknown>>): readonly string[] => {
  if (source['system'] !== undefined || typeof source['table'] !== 'string') return []
  const stamped = Array.isArray(source['reads']) ? source['reads'] : []
  return [source['table'], ...stamped].filter((name): name is string => typeof name === 'string')
}

/** The table a sidebar badge counts, when its endpoint is a table's records route. */
const BADGE_TABLE = /^\/api\/tables\/([^/?#]+)\/records(?:[?#]|$)/

/** The table a node's badge counts, if it has one. */
const badgeTable = (record: Readonly<Record<string, unknown>>): readonly string[] => {
  const { badge } = record
  const endpoint = isRecord(badge) ? badge['endpoint'] : undefined
  const named = typeof endpoint === 'string' ? BADGE_TABLE.exec(endpoint)?.[1] : undefined
  return named === undefined ? [] : [decodeURIComponent(named)]
}

/** The tables a sidebar's badges count, at any depth: the only thing a layout's sidebar is followed for. */
const badgeTables = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(badgeTables)
  if (!isRecord(node)) return []
  return [...badgeTable(node), ...Object.values(node).flatMap(badgeTables)]
}

/** The table a counted tab counts (`panels[].count`), if the node has one. */
const countTable = (record: Readonly<Record<string, unknown>>): readonly string[] => {
  const { count } = record
  if (!isRecord(count)) return []
  const { table } = count
  return typeof table === 'string' ? [table] : []
}

/** The tables a component tree reads: its bindings' tables, its comment threads', its counted tabs' and its badges'. */
const treeTables = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(treeTables)
  if (!isRecord(node)) return []
  const record = node
  const source = record['dataSource']
  const own = isRecord(source) ? sourceTables(source) : []
  // A thread's keys are accepted at the top of its node and under its `props`.
  const threadTable =
    record['table'] ?? (isRecord(record['props']) ? record['props']['table'] : undefined)
  const thread =
    record['type'] === 'comments' && typeof threadTable === 'string' ? [threadTable] : []
  return [
    ...own,
    ...thread,
    ...countTable(record),
    ...badgeTable(record),
    ...Object.values(record).flatMap(treeTables),
  ]
}

/**
 * Every table a page reads, each once, in the order they are drawn: what its
 * components read, then what the badges of its layout's sidebar count. A
 * layout sidebar listing its entries from a table is drawn by the server and
 * not followed: its entries change on the next load.
 */
export const pageReadTables = (
  page: { readonly components?: unknown; readonly layout?: unknown } | undefined
): readonly string[] => {
  const layout = page?.layout as { readonly sidebar?: unknown } | undefined
  return [...new Set([...treeTables(page?.components), ...badgeTables(layout?.sidebar)])]
}

/** Whether a page served to this reader opens the app connection. */
export const opensAppConnection = (
  app: Pick<App, 'auth'>,
  session: SessionInfo | undefined,
  reads: readonly string[] = []
): boolean =>
  (app.auth?.presence !== undefined || reads.length > 0) &&
  session !== undefined &&
  !isGuestSession(session.userId)

/**
 * A rendered page with the app connection appended to its body, for a reader
 * {@link opensAppConnection} admits; every other page is returned unchanged.
 */
export const withAppConnectionScript = (
  html: string,
  context: {
    readonly app: Pick<App, 'auth'>
    readonly session: SessionInfo | undefined
    /** The page drawn, whose tables ({@link pageReadTables}) decide whether it opens. */
    readonly page?: { readonly components?: unknown; readonly layout?: unknown }
    /** When the page's reads began (epoch milliseconds): changes made since are sent on opening. */
    readonly drawnAt?: number
  }
): string => {
  const reads = pageReadTables(context.page)
  if (!opensAppConnection(context.app, context.session, reads)) return html
  const at = html.lastIndexOf('</body>')
  // A number: nothing in it can close the script or break out of its string.
  const tag = `<script>${appConnectionScript(String(Math.trunc(context.drawnAt ?? Date.now())))}</script>`
  return at === -1 ? `${html}${tag}` : `${html.slice(0, at)}${tag}${html.slice(at)}`
}
