/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The connected apps page's behaviour: the dates in the reader's own time, the
 * change of what a connection may do (widening asked first in a dialog,
 * narrowing not), and the disconnect, asked first in a dialog.
 *
 * Script rather than a form because a disconnect is a `DELETE` on the account
 * API. A `401` means the session ended while the page was open: the visitor is
 * sent to the app's sign-in page with this page as `callbackURL` (same origin,
 * an app-relative path only). A `404` means the connection is already gone,
 * which is the outcome asked for, so the row leaves the list either way. A
 * change of access is a `PATCH` on the same API; its answer is the row, whose
 * `access` the page then shows.
 */
export const CONNECTED_APPS_SCRIPT = `
(function () {
  function json(id, fallback) {
    var node = document.getElementById(id)
    try { return node ? JSON.parse(node.textContent) : fallback } catch (e) { return fallback }
  }
  var signInPage = json('connected-apps-sign-in', '/login')
  if (typeof signInPage !== 'string' || !/^\\/(?![\\/\\\\])[^\\s?#\\\\]*$/.test(signInPage)) {
    signInPage = '/login'
  }
  var confirmTitle = String(json('connected-apps-confirm-template', ''))
  var failed = String(json('connected-apps-failed', ''))
  var lang = document.documentElement.lang || undefined
  Array.prototype.forEach.call(document.querySelectorAll('time[datetime]'), function (node) {
    var date = new Date(node.getAttribute('datetime'))
    if (!isNaN(date.getTime())) {
      node.textContent = date.toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
    }
  })
  var dialog = document.getElementById('connected-apps-confirm')
  var title = document.getElementById('connected-apps-confirm-title')
  var confirm = document.getElementById('connected-apps-confirm-disconnect')
  var cancel = document.getElementById('connected-apps-cancel')
  var errorNode = document.getElementById('connected-apps-error')
  var empty = document.querySelector('[data-testid="connected-apps-empty"]')
  var current = null
  function rows() { return document.querySelectorAll('[data-testid="connected-app"]') }
  Array.prototype.forEach.call(rows(), function (row) {
    var button = row.querySelector('[data-disconnect]')
    if (!button) return
    button.addEventListener('click', function () {
      current = row
      title.textContent = confirmTitle.split('{name}').join(row.getAttribute('data-connection-name') || '')
      errorNode.textContent = ''
      confirm.disabled = false
      dialog.showModal()
    })
  })
  cancel.addEventListener('click', function () { current = null; dialog.close() })
  var words = json('connected-apps-access-words', {}) || {}
  var widen = document.getElementById('connected-apps-widen')
  var widenTitle = document.getElementById('connected-apps-widen-title')
  var widenConfirm = document.getElementById('connected-apps-widen-confirm')
  var widenError = document.getElementById('connected-apps-widen-error')
  var widening = null
  function closeMenus() {
    Array.prototype.forEach.call(document.querySelectorAll('[role="menu"]'), function (menu) {
      menu.hidden = true
    })
    Array.prototype.forEach.call(document.querySelectorAll('[data-change-access]'), function (b) {
      b.setAttribute('aria-expanded', 'false')
    })
  }
  function showAccess(row, access) {
    var label = row.querySelector('[data-testid="connected-app-access"]')
    if (label) {
      label.textContent = String(words[access] || access)
      label.setAttribute('data-access', access)
    }
    Array.prototype.forEach.call(row.querySelectorAll('[role="menuitemradio"]'), function (item) {
      item.setAttribute('aria-checked', String(item.getAttribute('data-access') === access))
    })
  }
  function changeAccess(row, access, errorTarget) {
    var id = row.getAttribute('data-connection-id') || ''
    return fetch('/api/account/connected-apps/' + encodeURIComponent(id), {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access: access }),
    })
      .then(function (response) {
        if (response.status === 401) {
          window.location.href = signInPage + '?callbackURL=' +
            encodeURIComponent(window.location.pathname)
          return false
        }
        if (!response.ok) throw new Error('refused')
        return response.json().then(function (payload) {
          showAccess(row, payload && payload.access === 'full' ? 'full' : 'read')
          return true
        })
      })
      .catch(function () {
        if (errorTarget) errorTarget.textContent = String(words.failed || failed)
        return false
      })
  }
  Array.prototype.forEach.call(rows(), function (row) {
    var opener = row.querySelector('[data-change-access]')
    var menu = row.querySelector('[role="menu"]')
    if (!opener || !menu) return
    opener.addEventListener('click', function () {
      var open = menu.hidden
      closeMenus()
      menu.hidden = !open
      opener.setAttribute('aria-expanded', String(open))
    })
    Array.prototype.forEach.call(menu.querySelectorAll('[role="menuitemradio"]'), function (item) {
      item.addEventListener('click', function () {
        var access = item.getAttribute('data-access') === 'full' ? 'full' : 'read'
        closeMenus()
        if (item.getAttribute('aria-checked') === 'true') return
        if (access === 'read') return changeAccess(row, 'read', null)
        widening = row
        widenTitle.textContent = String(words.widenTitle || '').split('{name}')
          .join(row.getAttribute('data-connection-name') || '')
        widenError.textContent = ''
        widenConfirm.disabled = false
        widen.showModal()
      })
    })
  })
  document.getElementById('connected-apps-widen-cancel').addEventListener('click', function () {
    widening = null
    widen.close()
  })
  widenConfirm.addEventListener('click', function () {
    if (!widening) return
    var row = widening
    widenConfirm.disabled = true
    widenError.textContent = ''
    changeAccess(row, 'full', widenError).then(function (done) {
      widenConfirm.disabled = false
      if (done) { widening = null; widen.close() }
    })
  })
  confirm.addEventListener('click', function () {
    if (!current) return
    var row = current
    confirm.disabled = true
    errorNode.textContent = ''
    var id = row.getAttribute('data-connection-id') || ''
    fetch('/api/account/connected-apps/' + encodeURIComponent(id), {
      method: 'DELETE',
      credentials: 'same-origin',
    })
      .then(function (response) {
        if (response.status === 401) {
          window.location.href = signInPage + '?callbackURL=' +
            encodeURIComponent(window.location.pathname)
          return
        }
        if (!response.ok && response.status !== 404) throw new Error('refused')
        row.remove()
        current = null
        dialog.close()
        if (rows().length === 0 && empty) empty.hidden = false
      })
      .catch(function () {
        confirm.disabled = false
        errorNode.textContent = failed
      })
  })
})()
`
