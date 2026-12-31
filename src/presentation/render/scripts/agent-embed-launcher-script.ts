/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'

/**
 * The agent launcher, `GET /agents/embed.js`: one standalone script another
 * website loads to open an agent of this app as a chat widget. No dependency,
 * nothing read from the host page but its own script tag and its `lang`: the
 * engine's origin is the origin the script was loaded from.
 *
 * - The script tag names the agent: `data-sovrium-agent="<name>"`. It draws one
 *   button, fixed at the bottom right of the page and named by the widget's
 *   title; pressing it opens the widget page `/agents/<name>/embed` of the
 *   engine (its address written in by the server) in a frame carrying
 *   `data-sovrium-agent`, inside a dialog with a
 *   Close button. Escape closes it and the focus returns to the button.
 * - Only the agents the app embeds are known to the script (`AGENTS`, written
 *   in by the server); any other name draws nothing, so the frame only ever
 *   points at an embedded agent's widget page.
 * - The host page's `lang` (its primary subtag) is handed to the widget, which
 *   speaks it when the app's catalogue does, English otherwise.
 * - No message crosses between the host page and the frame: the conversation
 *   stays inside the frame, which the host page cannot read.
 */
const LAUNCHER_BODY = `
  'use strict'
  var script = document.currentScript
  var ENGINE = script && script.src ? new URL(script.src).origin : ''
  var name = script ? script.getAttribute('data-sovrium-agent') : null
  if (!ENGINE || !name || !Object.prototype.hasOwnProperty.call(AGENTS, name)) return
  window.__sovriumAgents = window.__sovriumAgents || {}
  if (window.__sovriumAgents[name]) return
  window.__sovriumAgents[name] = true
  var title = AGENTS[name].title
  var lang = (document.documentElement.lang || '').toLowerCase().split('-')[0]
  var CLOSE = { en: 'Close', fr: 'Fermer' }
  var Z = 2147483000
  var RING = '0 0 0 2px #fff, 0 0 0 3px #111'
  function css(el, styles) {
    Object.keys(styles).forEach(function (key) { el.style[key] = styles[key] })
    return el
  }
  var button = css(document.createElement('button'), { position: 'fixed', right: '24px', bottom: '24px', zIndex: String(Z - 1), padding: '12px 18px', border: '0', borderRadius: '999px', background: '#111', color: '#fff', font: '15px/1.2 sans-serif', cursor: 'pointer', boxShadow: RING })
  button.type = 'button'
  button.textContent = title
  button.setAttribute('aria-expanded', 'false')
  var panel = null
  function close() {
    if (!panel) return
    panel.remove()
    panel = null
    button.setAttribute('aria-expanded', 'false')
    button.focus()
  }
  function open() {
    if (panel) return close()
    panel = css(document.createElement('div'), { position: 'fixed', right: '24px', bottom: '88px', zIndex: String(Z), width: 'min(380px, calc(100vw - 48px))', height: 'min(560px, calc(100vh - 112px))', background: '#fff', borderRadius: '12px', boxShadow: '0 12px 40px rgba(0,0,0,.25)', overflow: 'hidden', display: 'flex', flexDirection: 'column' })
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', title)
    var closeButton = css(document.createElement('button'), { position: 'absolute', top: '8px', right: '8px', width: '32px', height: '32px', border: '0', borderRadius: '999px', background: 'rgba(0,0,0,.6)', color: '#fff', font: '18px/1 sans-serif', cursor: 'pointer' })
    closeButton.type = 'button'
    closeButton.setAttribute('aria-label', CLOSE[lang] || CLOSE.en)
    closeButton.textContent = '\\u00d7'
    closeButton.addEventListener('click', close)
    var frame = css(document.createElement('iframe'), { border: '0', width: '100%', height: '100%', flex: '1' })
    frame.setAttribute('data-sovrium-agent', name)
    frame.setAttribute('title', title)
    frame.src = ENGINE + AGENTS[name].path + (/^[a-z]{2,3}$/.test(lang) ? '?lang=' + lang : '')
    panel.appendChild(frame)
    panel.appendChild(closeButton)
    document.body.appendChild(panel)
    button.setAttribute('aria-expanded', 'true')
    frame.focus()
  }
  button.addEventListener('click', open)
  document.addEventListener('keydown', function (event) {
    if (panel && event.key === 'Escape') close()
  })
  function mount() { document.body.appendChild(button) }
  if (document.body) mount()
  else document.addEventListener('DOMContentLoaded', mount)
`

/** What the launcher knows of one embedded agent: the title it is named by, its widget's address. */
export interface LauncherAgent {
  readonly title: string
  /** The widget page's path, checked by the canonical URL check on the server. */
  readonly path: string
}

/**
 * The launcher for the app's embedded agents, each name mapped to the title
 * its button and its dialog are named by and the address of its widget page,
 * which the server built and checked: the frame's address never comes from
 * the host page, whose tag only picks among these.
 */
export const agentEmbedLauncherScript = (agents: Readonly<Record<string, LauncherAgent>>): string =>
  `(function () {\n  var AGENTS = ${serializeJsonForScript(agents)}\n${LAUNCHER_BODY}})()\n`
