/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the page's click enhancer follows: the address a `navigate` or an
 * `openUrl` click names, held to the address rule before the tab moves.
 *
 * The enhancer is the last reader of `data-click-navigate` and
 * `data-click-open-url`, whatever wrote them: the config, the server's fill, or
 * a drawer copy filled in the browser. So it follows only what a page may send
 * its reader to, and does nothing with anything else:
 *
 *  - a path on this site, by the rule `toSafeRedirectPath` applies (never
 *    `//…` or `/\…`, never a path that resolves to one);
 *  - an `http:` or `https:` address, by the rule `toSafeAssetUrl` applies to an
 *    absolute web address (written with its `//`, no user name or password in
 *    it); the scheme may be written in any case, since an author's own
 *    `HTTPS://` address is still a web address;
 *  - a `mailto:` or `tel:` address the contact rule keeps (`toSafeContactAddress`,
 *    whose pattern this restates: lower-case scheme, no bare query, only the
 *    characters a mail or phone program reads), handed to that program;
 *  - a reference relative to the current page (`#pricing`, `?tab=2`, `next`)
 *    that names no scheme and stays on this page's site.
 *
 * An address that names a scheme is judged by that scheme; one that names none
 * is resolved against the page and followed only when it stays on the page's
 * site, which also refuses `//host`, `/\host` and a scheme hidden by a tab or a
 * leading space, since the parser drops those before it reads the scheme.
 *
 * A literal transcription, not `String(fn)`: the release binary is minified,
 * and a function's own source text would carry its mangled names. The
 * module's test holds it to `toSafeRedirectPath`, `toSafeAssetUrl`,
 * `toSafeContactAddress` and `toSafeClickDestination` case for case. Called as `F(address, location.href)`; answers the address to follow,
 * or `""` for none.
 */
export const CLICK_DESTINATION_SOURCE = String.raw`function(s,h){if(!s)return"";if(/^(?:mailto|tel):(?!\?)(?:[\w.~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})+$/.test(s))return s;try{var u=new URL(s,h);return/^[a-z][a-z0-9+.-]*:/i.test(s)?/^https?:\/\//i.test(s)&&/^https?:$/.test(u.protocol)&&!u.username&&!u.password?s:"":u.origin===new URL(h).origin&&u.pathname.charAt(1)!=="/"?s:""}catch(e){return""}}`
