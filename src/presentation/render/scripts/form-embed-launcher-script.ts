/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The form-embedding launcher, `GET /forms/embed.js`: one standalone script
 * another website loads to open a form of this app over its own page. No
 * dependency, no framework, nothing read from the server's environment: the
 * engine's origin is the origin the script itself was loaded from.
 *
 * - A host element `data-sovrium-form="<name>"` opens the form when pressed,
 *   in the shape `data-sovrium-mode` names: `popup` (the default), `slider`,
 *   `popover`, `side-tab` or `full-page`. A popover and a side tab draw their
 *   own trigger, labelled by `data-sovrium-label`.
 * - `Sovrium.forms.open(name, { mode })` and `Sovrium.forms.close()` do the
 *   same from code. An unknown mode, or a name no form could carry, opens
 *   nothing: the frame only ever points at `/forms/<name>` of the engine.
 * - Each frame carries `data-sovrium-embed-mode`. The panel is a dialog with a
 *   close button, named (with its frame) after the form's title once the frame
 *   reports it; Escape closes it, the focus stays inside it while it is open
 *   and returns to whatever opened it. The host cannot see inside the
 *   cross-origin frame, so a focus sentinel sits after the frame: Tab from the
 *   frame's last control lands on it and is sent back to the close button.
 * - The launcher's own words (a trigger's default label, Close) follow the
 *   host page's `lang`, by its primary subtag; English otherwise.
 * - The host page hears `sovrium:form-ready`, `sovrium:form-submitted` and
 *   `sovrium:form-closed` on `window`, each with `detail` `{ form }` (and, on
 *   a submission a form's endings answered, `ending`, the position the server
 *   chose) and never an answer or the title. A message is read only when it comes from the frame this script
 *   opened AND from the engine's origin, so a script of the host page cannot
 *   fake one.
 *
 * - Each frame carries `allow="geolocation; microphone"`: the form page
 *   inside it still answers with its own policy, which grants the location
 *   only to a form that asks one and the microphone only to a form that
 *   records, so the frame delegates nothing a form does not use.
 *
 * The framed page's half is `form-embed-bridge.ts`.
 */
export const FORM_EMBED_LAUNCHER_SCRIPT = `(function () {
  'use strict'
  if (window.Sovrium && window.Sovrium.forms) return
  var script = document.currentScript
  var ENGINE = script && script.src ? new URL(script.src).origin : ''
  var MODES = { popup: 1, slider: 1, popover: 1, 'side-tab': 1, 'full-page': 1 }
  // A form name as the config writes one: the frame can only ever point at /forms/<name>.
  var FORM_NAME = /^[a-z][a-z0-9-]{0,63}$/
  var Z = 2147483000
  var open = null
  // Frames closed before their form was drawn: hidden at once, removed once it
  // reports ready (or after a short wait), so every open is followed by ready.
  var closing = []
  // The launcher's own words, in the host page's language.
  var WORDS = {
    en: { open: 'Open the form', close: 'Close' },
    fr: { open: 'Ouvrir le formulaire', close: 'Fermer' },
  }
  function words() {
    var lang = (document.documentElement.lang || '').toLowerCase().split('-')[0]
    return WORDS[lang] || WORDS.en
  }

  function css(el, styles) {
    Object.keys(styles).forEach(function (key) { el.style[key] = styles[key] })
    return el
  }
  function raise(type, form, ending) {
    // The ending the server chose, by position: a whole number, never a value the frame invents.
    var detail = typeof ending === 'number' && ending % 1 === 0 && ending > 0 ? { form: form, ending: ending } : { form: form }
    window.dispatchEvent(new CustomEvent('sovrium:form-' + type, { detail: detail }))
  }
  function panelStyle(mode) {
    var base = { position: 'fixed', zIndex: String(Z + 1), background: '#fff', boxShadow: '0 12px 40px rgba(0,0,0,.25)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }
    if (mode === 'full-page') return Object.assign(base, { inset: '0', width: '100vw', height: '100vh' })
    if (mode === 'slider' || mode === 'side-tab') return Object.assign(base, { top: '0', right: '0', width: 'min(480px, 100vw)', height: '100vh' })
    if (mode === 'popover') return Object.assign(base, { right: '24px', bottom: '88px', width: 'min(380px, calc(100vw - 48px))', height: 'min(560px, calc(100vh - 112px))', borderRadius: '12px' })
    return Object.assign(base, { top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width: 'min(640px, 92vw)', height: 'min(720px, 90vh)', borderRadius: '12px' })
  }
  function focusables() {
    return open ? [open.closeButton, open.frame] : []
  }
  function onKeydown(event) {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      return close()
    }
    if (event.key !== 'Tab') return
    var items = focusables()
    var index = items.indexOf(document.activeElement)
    var next = event.shiftKey ? index - 1 : index + 1
    if (next < 0) next = items.length - 1
    if (next >= items.length || index === -1) next = 0
    event.preventDefault()
    items[next].focus()
  }
  function entryOf(source) {
    if (open && open.frame.contentWindow === source) return open
    return closing.filter(function (entry) { return entry.frame.contentWindow === source })[0]
  }
  function onMessage(event) {
    var entry = entryOf(event.source)
    if (!entry || event.origin !== ENGINE) return
    var data = event.data
    if (!data || typeof data !== 'object' || data.sovrium !== 'embed' || data.form !== entry.form) return
    if (data.event === 'ready' && !entry.ready) {
      entry.ready = true
      // The form's title names the dialog and its frame; set as text, never markup.
      if (typeof data.title === 'string' && data.title.trim()) {
        var title = data.title.trim().slice(0, 200)
        entry.panel.setAttribute('aria-label', title)
        entry.frame.setAttribute('title', title)
      }
      raise('ready', entry.form)
      if (entry !== open) finish(entry)
    } else if (entry === open && data.event === 'submitted') raise('submitted', entry.form, data.ending)
    else if (entry === open && data.event === 'escape') close()
  }
  function openForm(name, options) {
    var mode = (options && options.mode) || 'popup'
    if (typeof name !== 'string' || !FORM_NAME.test(name) || !MODES[mode] || !ENGINE) return
    if (open) close()
    var opener = document.activeElement
    var backdrop = null
    if (mode === 'popup' || mode === 'full-page') {
      backdrop = css(document.createElement('div'), { position: 'fixed', inset: '0', zIndex: String(Z), background: 'rgba(0,0,0,.45)' })
      backdrop.addEventListener('click', close)
      document.body.appendChild(backdrop)
    }
    var panel = css(document.createElement('div'), panelStyle(mode))
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', mode === 'popup' || mode === 'full-page' ? 'true' : 'false')
    panel.setAttribute('aria-label', name)
    var closeButton = css(document.createElement('button'), { position: 'absolute', top: '8px', right: '8px', zIndex: '1', width: '32px', height: '32px', border: '0', borderRadius: '999px', background: 'rgba(0,0,0,.6)', color: '#fff', font: '18px/1 sans-serif', cursor: 'pointer' })
    closeButton.type = 'button'
    closeButton.setAttribute('aria-label', words().close)
    closeButton.textContent = '\\u00d7'
    closeButton.addEventListener('click', close)
    var frame = css(document.createElement('iframe'), { border: '0', width: '100%', height: '100%', flex: '1' })
    frame.setAttribute('data-sovrium-embed-mode', mode)
    frame.setAttribute('title', name)
    frame.setAttribute('allow', 'geolocation; microphone')
    frame.src = ENGINE + '/forms/' + encodeURIComponent(name)
    // Tab from the frame's last control reaches this sentinel, which hands it to
    // Close. Hidden from assistive technology, so a virtual cursor never meets it.
    var sentinel = document.createElement('span')
    sentinel.tabIndex = 0
    sentinel.setAttribute('aria-hidden', 'true')
    sentinel.addEventListener('focus', function () { closeButton.focus() })
    panel.appendChild(closeButton)
    panel.appendChild(frame)
    panel.appendChild(sentinel)
    document.body.appendChild(panel)
    open = { form: name, panel: panel, backdrop: backdrop, frame: frame, closeButton: closeButton, opener: opener, ready: false }
    closeButton.focus()
  }
  function finish(entry) {
    if (entry.done) return
    entry.done = true
    closing = closing.filter(function (other) { return other !== entry })
    entry.panel.remove()
    raise('closed', entry.form)
  }
  function close() {
    if (!open) return
    var entry = open
    open = null
    if (entry.backdrop) entry.backdrop.remove()
    if (entry.opener && typeof entry.opener.focus === 'function') entry.opener.focus()
    if (entry.ready) return finish(entry)
    entry.panel.style.visibility = 'hidden'
    entry.panel.style.pointerEvents = 'none'
    closing.push(entry)
    setTimeout(function () { finish(entry) }, 3000)
  }
  // A dark fill inside a white then a dark ring: an edge of 3:1 or more on any page, dark or light.
  var RING = '0 0 0 2px #fff, 0 0 0 3px #111'
  function trigger(label, mode) {
    var button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    if (mode === 'side-tab') {
      css(button, { position: 'fixed', right: '0', top: '50%', transform: 'translateY(-50%) rotate(-90deg)', transformOrigin: 'bottom right', zIndex: String(Z - 1), padding: '8px 16px', border: '0', borderRadius: '8px 8px 0 0', background: '#111', color: '#fff', font: '14px sans-serif', cursor: 'pointer', boxShadow: RING })
    } else {
      button.setAttribute('aria-label', label)
      button.textContent = '?'
      css(button, { position: 'fixed', right: '24px', bottom: '24px', zIndex: String(Z - 1), width: '56px', height: '56px', border: '0', borderRadius: '999px', background: '#111', color: '#fff', font: '22px/1 sans-serif', cursor: 'pointer', boxShadow: RING })
    }
    return button
  }
  function bind(el) {
    if (el.hasAttribute('data-sovrium-bound')) return
    el.setAttribute('data-sovrium-bound', '')
    var name = el.getAttribute('data-sovrium-form')
    var mode = el.getAttribute('data-sovrium-mode') || 'popup'
    if (mode === 'side-tab' || mode === 'popover') {
      var button = trigger(el.getAttribute('data-sovrium-label') || words().open, mode)
      button.addEventListener('click', function () { openForm(name, { mode: mode }) })
      el.appendChild(button)
      return
    }
    el.addEventListener('click', function (event) {
      event.preventDefault()
      openForm(name, { mode: mode })
    })
  }
  function bindAll() {
    document.querySelectorAll('[data-sovrium-form]').forEach(bind)
  }
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('message', onMessage)
  window.Sovrium = window.Sovrium || {}
  window.Sovrium.forms = { open: openForm, close: close }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindAll)
  else bindAll()
})()
`
