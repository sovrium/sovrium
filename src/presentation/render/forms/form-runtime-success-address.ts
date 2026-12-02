/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a form's success sends its visitor, as inline JS concatenated into the
 * form runtime: `successAddress(written, filled)` → the address once its
 * answers are filled in, held to the site its author wrote. A redirect and a
 * success-page button that navigates both go through it.
 *
 * The browser twin of the domain's `successRedirectAddress`
 * (`form-redirect-address-service.ts`). The runtime ships as one script string
 * and cannot import it, so the rule is written twice and a unit test runs both
 * over one table of cases (`form-runtime-success-address.test.ts`), as the
 * condition evaluator and the progress line are held to their domain halves:
 *
 * - an absolute address keeps the scheme, host and port its author wrote, read
 *   before any answer is filled in; one whose host quotes an answer, another
 *   site, or credentials, goes to this site's home page;
 * - any other address resolves against the page, and is kept only as a path on
 *   this site that does not open with two slashes (the kernel's
 *   `resolveRedirectAgainst` and `toSafeRedirectPath`).
 *
 * `goTo(url)` then follows it: a page of this site in place, through the
 * page's navigation (this very page drawn again where the reader is), with no
 * document load (the toast kept for the next
 * document is dropped then, the one on screen stays); anything else, or a page
 * whose navigation is off, by loading it.
 *
 * Relies on the browser's `location` and `URL`, read at call time.
 */
export const FORM_RUNTIME_SUCCESS_ADDRESS_SCRIPT = `
  function successAddress(written, filled) {
    try {
      var site = /^(https?:\\/\\/[^\\/?#]*)/i.exec(written)
      if (site) {
        if (site[1].indexOf('$') >= 0) return '/'
        var to = new URL(filled)
        var clean = to.username === '' && to.password === ''
        return to.origin === new URL(site[1]).origin && clean ? to.href : '/'
      }
      var base = 'https://sovrium.invalid'
      var path = new URL(filled, base + location.pathname + location.search)
      var onSite = path.origin === base && path.username === '' && path.password === ''
      return onSite && path.pathname[1] !== '/' ? path.href.slice(base.length) : '/'
    } catch (e) {
      return '/'
    }
  }
  function goTo(url) {
    var to = new URL(url, location.href)
    var here = to.pathname + to.search === location.pathname + location.search
    var page = to.origin === location.origin && !/^\\/(?:api|assets)(?:\\/|$)/.test(to.pathname)
    var ask = new CustomEvent('sovrium:admin-navigate', {
      cancelable: true,
      detail: here ? { quiet: false } : { url: to.href },
    })
    if (page && !(here && to.hash) && !window.dispatchEvent(ask)) {
      try {
        sessionStorage.removeItem('sovrium:flash-toast')
      } catch (e) {}
      return
    }
    window.location.assign(url)
  }
`
