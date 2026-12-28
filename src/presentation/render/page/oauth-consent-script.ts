/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The accept/deny handler.
 *
 * Script rather than a plain form submit because `/api/auth/oauth2/consent`
 * speaks JSON in and JSON out, answering `{ redirect: true, url }` rather than
 * a 302 — for Allow (`url` carries the code and the state) and Deny (`url`
 * carries `error=access_denied` and the state) alike. The script navigates to
 * `url`. A `401` means the session ended while the screen was open: retrying
 * can never succeed, so the visitor is sent to `/login` with this page's own
 * path and query as `callbackURL` (same origin, never a host). The
 * `<noscript>` branch in the document says so plainly instead of leaving a
 * dead button. With Allow it posts what the person chose the client may do
 * (`access`), when she was asked, and the organisation it will work in
 * (`organization`), in an app serving several.
 *
 * What the client may do is said of the organisation marked. When she marks
 * another, the script asks this page again, naming that one in a header (the
 * signed query stays as it came), and puts what the answer says of it in place
 * of what stood there. Allow waits for it, so she never allows one organisation
 * under the list of another; an answer that does not come unmarks the choice.
 */
export const CONSENT_SCRIPT = `
(function () {
  var node = document.getElementById('oauth-consent-query')
  var oauthQuery = JSON.parse(node.textContent)
  // The app's sign-in page, served as JSON beside the query. Only an
  // app-relative path is followed (a single leading slash, no host), so even a
  // tampered node cannot turn the 401 branch into a redirect off this origin.
  var signInNode = document.getElementById('oauth-consent-sign-in')
  var signInPage = signInNode ? JSON.parse(signInNode.textContent) : '/login'
  if (typeof signInPage !== 'string' || !/^\\/(?![\\/\\\\])[^\\s?#\\\\]*$/.test(signInPage)) {
    signInPage = '/login'
  }
  var errorNode = document.getElementById('oauth-consent-error')
  // The failure sentence, in the page's language, served as JSON beside the query.
  var failedNode = document.getElementById('oauth-consent-failed')
  var failed = failedNode ? JSON.parse(failedNode.textContent) : ''
  if (typeof failed !== 'string' || failed.length === 0) {
    failed = 'The authorization did not go through. Try again, or start over from the application.'
  }
  // Allow is absent where the account has nothing to share: Deny goes back alone.
  var allowButton = document.getElementById('oauth-consent-allow')
  var denyButton = document.getElementById('oauth-consent-deny')
  var buttons = [allowButton, denyButton].filter(Boolean)
  // A redirect URI is the client's to choose, and a native app may use its own
  // scheme (RFC 8252), so only the schemes that EXECUTE are refused. Browsers
  // ignore control characters and spaces inside a scheme, and read it in any
  // case, so the check strips and lowercases before it compares.
  function executes(url) {
    var scheme = url.replace(/[\\u0000-\\u0020\\u007f-\\u009f]/g, '').toLowerCase()
    return /^(javascript|data|vbscript):/.test(scheme)
  }
  // What the client may do, as the person chose it; absent when she was not asked.
  function answer(accept) {
    var body = { accept: accept, oauth_query: oauthQuery }
    var full = document.getElementById('oauth-consent-access-full')
    if (accept && full) body.access = full.checked ? 'full' : 'read'
    var organization = accept ? organizationChosen() : undefined
    if (organization) body.organization = organization
    return body
  }
  // The organisation the client will work in: her only one, or the one she
  // chose; null while she has not, undefined in an app serving none.
  function organizationChosen() {
    var node = document.getElementById('oauth-consent-organization')
    if (!node) return undefined
    var chosen = node.querySelector('input:checked')
    return node.getAttribute('data-organization') || (chosen ? chosen.value : null)
  }
  function submit(accept) {
    if (accept && organizationChosen() === null) {
      errorNode.textContent = JSON.parse(
        document.getElementById('oauth-consent-organization-missing').textContent
      )
      document.getElementById('oauth-consent-organization').querySelector('input').focus()
      return
    }
    buttons.forEach(function (button) { button.disabled = true })
    errorNode.textContent = ''
    fetch('/api/auth/oauth2/consent', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(answer(accept)),
    })
      .then(function (response) {
        if (response.status === 401) {
          window.location.href = signInPage + '?callbackURL=' +
            encodeURIComponent(window.location.pathname + window.location.search)
          return undefined
        }
        return response.json().then(function (payload) {
          var target = payload && (payload.url || payload.redirect_uri)
          if (typeof target === 'string' && target.length > 0 && !executes(target)) {
            window.location.href = target
            return undefined
          }
          throw new Error('no redirect')
        })
      })
      .catch(function () {
        buttons.forEach(function (button) { button.disabled = false })
        errorNode.textContent = failed
      })
  }
  var organizations = document.getElementById('oauth-consent-organization')
  var grant = document.getElementById('oauth-consent-grant')
  var turn = 0
  function describeChosen(event) {
    var chosen = event.target
    var asked = (turn += 1)
    allowButton.disabled = true
    errorNode.textContent = ''
    grant.replaceChildren()
    fetch(window.location.pathname + window.location.search, {
      credentials: 'same-origin',
      redirect: 'manual',
      headers: { 'X-Sovrium-Consent-Organization': chosen.value },
    })
      .then(function (response) {
        if (!response.ok) throw new Error('no answer')
        return response.text()
      })
      .then(function (html) {
        if (asked !== turn) return
        var answered = new DOMParser().parseFromString(html, 'text/html')
        var said = answered.getElementById('oauth-consent-grant')
        grant.replaceChildren.apply(grant, Array.from(said.childNodes))
        allowButton.disabled = false
      })
      .catch(function () {
        if (asked !== turn) return
        chosen.checked = false
        allowButton.disabled = false
        errorNode.textContent = failed
      })
  }
  if (organizations && grant) organizations.addEventListener('change', describeChosen)
  if (allowButton) allowButton.addEventListener('click', function () { submit(true) })
  if (denyButton) denyButton.addEventListener('click', function () { submit(false) })
})()
`
