/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sidebar current-entry mark (SECURITY: Safe - static code, no user input).
 *
 * The server marks the entry of the page being read (`aria-current="page"`),
 * which is right at load and stays right while every move is a page load. A
 * move that keeps the document (the engine's in-page navigation, an author's
 * own `pushState` announced with `sovrium:navigated`, browser back and forward)
 * leaves a sidebar outside the swapped region on screen, and its mark on the
 * page the reader has left. This script moves it, on those two signals only.
 *
 * It ships in the body-end enhancer script of a page that draws a sidebar, so
 * the mark needs neither the island runtime nor a fetch: at load it only
 * starts watching, since the server's mark is already right. A link inside an
 * expandable entry (`sidebar-disclosure`) is left to that island, which renders
 * it and derives the same mark from the same rule.
 *
 * Only the state classes change. The server writes them on the navigation root
 * (`data-sidebar-marks`, see `sidebarMarkSwaps`): the classes the current look
 * adds and the ones the resting look adds, already merged with the author's own
 * `parts.link` classes, so an author's ink, height or weight is never displaced
 * by a default one on the entry the mark moves to or from.
 *
 * The three functions below are literal transcriptions, not `String(fn)`: a
 * script assembled from a function's text is what CodeQL's
 * `js/bad-code-sanitization` reports, and the text also changes with the
 * minifier. The module's test holds {@link SIDEBAR_ENTRY_MATCH_SOURCE} to
 * `sidebarEntryMatches`, {@link SIDEBAR_ENTRY_SPECIFICITY_SOURCE} to
 * `sidebarEntrySpecificity` and {@link SIDEBAR_ENTRY_MARK_SOURCE} to
 * `setSidebarEntryMark` over the same cases.
 */

/**
 * `sidebarEntryMatches` (`domain/models/app/pages/sidebar-active-match.ts`):
 * `h` the entry's href, `a` its `activeMatch`, `f` the live address with its
 * query. `n` normalises a path, `q` reads an address's query pairs, first one
 * of a repeated name winning.
 */
export const SIDEBAR_ENTRY_MATCH_SOURCE = `function(h,a,f){function n(p){p=p.split("?")[0].split("#")[0];return p.length>1&&p.slice(-1)==="/"?p.slice(0,-1):p||"/"}function q(s){s=s.split("#")[0];var i=s.indexOf("?"),o=[];if(i>=0)new URLSearchParams(s.slice(i+1)).forEach(function(v,x){if(!o.some(function(g){return g[0]===x}))o.push([x,v])});return o}var t=n(h),c=n(f),r=q(f);return(a==="prefix"?c===t||c.indexOf(t+"/")===0:t===c)&&q(h).every(function(d){return r.some(function(g){return g[0]===d[0]&&g[1]===d[1]})})}`

/**
 * `setSidebarEntryMark` (`islands/navigation/sidebar-entry-mark.ts`): `e` the
 * entry, `c` whether it is current. `f` holds the root's four class lists
 * (entry current, entry resting, nested current, nested resting).
 */
export const SIDEBAR_ENTRY_MARK_SOURCE = `function(e,c){if(e.hasAttribute("data-active")===c)return;var r=e.closest("[data-sidebar-root]"),f=(r&&r.getAttribute("data-sidebar-marks")||"").split("|"),o=e.getAttribute("data-slot")==="sidebar-menu-sub-button"?2:0,s=e.classList,l=function(i){return(f[o+i]||"").split(" ").filter(Boolean)};s.remove.apply(s,l(c?1:0));s.add.apply(s,l(c?0:1));if(c)e.setAttribute("aria-current","page");else e.removeAttribute("aria-current");e.toggleAttribute("data-active",c)}`

/**
 * `sidebarEntrySpecificity` (`domain/models/app/pages/sidebar-active-match.ts`):
 * `h` an entry's href, measured as the match compares it, its normalised path
 * and the query it declares (first one of a repeated name winning).
 */
export const SIDEBAR_ENTRY_SPECIFICITY_SOURCE = `function(h){var p=h.split("?")[0].split("#")[0],s=h.split("#")[0],i=s.indexOf("?"),o=[];p=p.length>1&&p.slice(-1)==="/"?p.slice(0,-1):p||"/";if(i>=0)new URLSearchParams(s.slice(i+1)).forEach(function(v,x){if(!o.some(function(g){return g[0]===x}))o.push([x,v])});return p.length+(o.length?new URLSearchParams(o).toString().length+1:0)}`

/**
 * The enhancer: re-mark every server-drawn entry on an in-page move, back and
 * forward included, by the server's rule: among the entries matching the
 * address, only those with the longest href are current. A row another island
 * marks (an open disclosure's authored sub-entry, a group's fetched row) counts
 * among them, so a section entry gives the mark up to the page below it and
 * takes it back when the reader shuts that list: each sidebar root is watched
 * for those rows, never for the marks this script writes itself. A disclosure's
 * FETCHED rows do not compete: the server never sees them.
 */
export const SIDEBAR_CURRENT_MARK_SCRIPT = `!function(){var m=${SIDEBAR_ENTRY_MATCH_SOURCE},k=${SIDEBAR_ENTRY_MARK_SOURCE},s=${SIDEBAR_ENTRY_SPECIFICITY_SOURCE},D='[data-island="sidebar-disclosure"]';function h(e){return e.getAttribute("href")||""}function o(e){return e instanceof Element&&e.matches("a[data-sidebar-entry]")&&!e.closest(D)}function c(e){var d=e.closest(D);return!o(e)&&!(d&&(d.getAttribute("data-island-props")||"").indexOf('"source":')>=0)}function b(r){var p=location.pathname+location.search,E=[].filter.call(r.querySelectorAll("a[data-sidebar-entry]"),o),M=E.filter(function(e){return m(h(e),e.getAttribute("data-active-match"),p)}),x=0;M.concat([].filter.call(r.querySelectorAll('[data-island] a[aria-current="page"]'),function(e){return c(e)&&m(h(e),"prefix",p)})).forEach(function(e){x=Math.max(x,s(h(e)))});E.forEach(function(e){k(e,M.indexOf(e)>=0&&s(h(e))===x)})}function w(r){if(r.__sovriumMark)return;r.__sovriumMark=1;new MutationObserver(function(R){if(R.some(function(t){return t.type==="childList"||!o(t.target)}))b(r)}).observe(r,{subtree:!0,childList:!0,attributes:!0,attributeFilter:["aria-current"]})}function a(){document.querySelectorAll("[data-sidebar-root]").forEach(function(r){w(r);b(r)})}document.querySelectorAll("[data-sidebar-root]").forEach(w);document.addEventListener("sovrium:navigated",a);addEventListener("popstate",a)}();`
