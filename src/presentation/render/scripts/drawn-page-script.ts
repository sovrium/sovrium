/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { ORGANIZATION_CHANGED_ASSET_PATH } from './organization-changed-asset'
import type { App } from '@/domain/models/app'

/**
 * What a page sends says which page it was sent from, in an app serving several
 * customer organisations: every request that is not a read, to this very
 * origin, carries the mark the page was drawn under (`X-Sovrium-Drawn-For`,
 * `api/middleware/session-mark.ts`). The server alone judges it: a page drawn
 * in another organisation than the one its reader works in now is answered 409
 * and files nothing (`api/auth/drawn-organization-gate.ts`).
 *
 * The mark is read off the page's region as the request leaves, so a page moved
 * to in place counts as itself; a page whose region names none takes the mark
 * the browser held as the page arrived, which the page's own answer set.
 *
 * What the page then shows is a module of its own (`organization-changed-script.ts`),
 * which this script loads as such an answer arrives and never before: a band
 * above the form that sent, or a sentence. It is handed the form the reader
 * last acted in when the request left, `null` when she acted outside one, and
 * gives back the answer as the caller is to read it; should it fail to load,
 * the caller reads the answer as it came.
 *
 * Inlined in the head and hand-minified, ahead of everything that sends: every
 * caller looks `fetch` up when it sends, the form runtime and the islands
 * alike, and the two buttons that send through `XMLHttpRequest` go the same
 * way. It adds a header and reads the copy of a refusal that came from this
 * origin, never another one's. A request that fails fails for its caller as it
 * would without the script, one nobody handles included. A page of any other
 * app carries none of it.
 */
export const DRAWN_PAGE_SCRIPT =
  `(()=>{var d=document,H="X-Sovrium-Drawn-For",f=null,F=window.fetch,X=XMLHttpRequest.prototype,O=X.open,S=X.send,c=/(?:^|;\\s*)(?:__Host-)?sovrium-session-mark=([^;]*)/.exec(d.cookie),z=c?c[1]:"";` +
  // Whether an address is on this origin; of an answer, where a redirect led: only this origin's words are shown.
  `function o(u){return new URL(u||"",location.href).origin===location.origin}` +
  // The page's mark, for a request that is not a read, to this origin; else nothing.
  `function k(m,u){if(/^(get|head|options)$/i.test(m||"get")||!o(u))return"";var e=d.querySelector("[data-sovrium-mark]");return e?e.dataset.sovriumMark:z}` +
  // The form of the reader's last act: a press, a key, a drop, a submit wherever its button stands.
  `["pointerdown","keydown","drop","submit"].forEach(t=>d.addEventListener(t,e=>{f=e.target.closest?.("form")},true));` +
  // An answer, and what to give its caller: the module's when it is this refusal.
  `function v(b,g,r){return b?.error==="organization_changed"?import("${ORGANIZATION_CHANGED_ASSET_PATH}").then(x=>x.default(b,g,r)):r}` +
  `window.fetch=function(i,n){var m="",g=f;try{var q=i instanceof Request?i:null;m=k(n?.method||q?.method,q?q.url:i);if(m){var h=new Headers(n?.headers||q?.headers);if(!h.has(H))h.set(H,m);n={...n,headers:h}}}catch{m=""}var p=F.call(this||window,i,n);return m?p.then(r=>r.status===409&&o(r.url)?r.clone().json().then(b=>v(b,g,r)).catch(()=>r):r):p};` +
  `X.open=function(m,u){try{this.sovriumDrawn=k(m,u)}catch{}return O.apply(this,arguments)};` +
  `X.send=function(b){var t=this,g=f;try{if(t.sovriumDrawn){t.setRequestHeader(H,t.sovriumDrawn);t.addEventListener("load",()=>{try{if(t.status===409&&o(t.responseURL))v(JSON.parse(t.responseText),g)?.catch(()=>{})}catch{}})}}catch{}return S.call(t,b)}})();`

/** A rendered page with the script in its head, in an app serving organisations; any other is returned as it is. */
export const withDrawnPageScript = (html: string, app: Pick<App, 'auth'>): string => {
  const at = servesOrganizations(app) ? html.indexOf('</head>') : -1
  if (at === -1) return html
  return `${html.slice(0, at)}<script>${DRAWN_PAGE_SCRIPT}</script>${html.slice(at)}`
}
