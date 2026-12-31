/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  escapeHtmlDoubleQuotedAttribute,
  escapeHtmlText,
} from '@/domain/kernel/sanitize/html-escaping'
import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'

/**
 * The widget page of an agent embedded on another website,
 * `GET /agents/<name>/embed`: the frame the launcher (`/agents/embed.js`)
 * opens. A standalone page with its own few lines of CSS and script, loading
 * nothing from anywhere: no framework, no island, no third-party file.
 *
 * - The agent's title heads it and names the log (`role="log"`, a polite live
 *   region) holding the greeting and the conversation, then a form: a box labelled
 *   "Message" and a "Send" button. Enter sends, Shift+Enter starts a new line.
 * - Every text is drawn as text (`textContent`): the reply, the greeting and
 *   the visitor's own words are never read as HTML.
 * - The conversation lives in this page only. Each turn posts the message and
 *   the turns before it (the last {@link EMBED_HISTORY_TURNS}) to
 *   `POST /api/agents/<name>/embed/chat`, without credentials; a refused or
 *   failed turn shows one sentence and keeps the message in the box.
 *
 * Its script and style carry the request's nonce: the page's CSP admits
 * nothing else.
 */

/** The earlier turns a widget sends with each message, the most the route accepts. */
export const EMBED_HISTORY_TURNS = 20

/** The widget's own words, in the reader's language. */
export interface AgentEmbedWidgetWords {
  readonly message: string
  readonly send: string
  readonly responding: string
  readonly failure: string
}

/** What the widget page draws. */
export interface AgentEmbedWidget {
  readonly agent: string
  readonly title: string
  readonly greeting?: string | undefined
  readonly lang: string
  readonly words: AgentEmbedWidgetWords
}

const WIDGET_STYLE = `
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{display:flex;flex-direction:column;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#111;background:#fff}
h1{margin:0;padding:14px 48px 12px 16px;font-size:16px;font-weight:600;border-bottom:1px solid #e5e5e5}
[role=log]{flex:1;overflow-y:auto;padding:12px 16px;display:flex;flex-direction:column;gap:8px}
.turn{max-width:85%;padding:8px 12px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.agent{align-self:flex-start;background:#f1f1f1}
.visitor{align-self:flex-end;background:#111;color:#fff}
.note{align-self:center;color:#555;font-size:13px}
form{display:flex;gap:8px;padding:12px 16px;border-top:1px solid #e5e5e5}
label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
textarea{flex:1;resize:none;min-height:40px;max-height:120px;padding:8px 10px;border:1px solid #bbb;border-radius:8px;font:inherit}
button{padding:0 16px;border:0;border-radius:8px;background:#111;color:#fff;font:inherit;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
:focus-visible{outline:2px solid #111;outline-offset:2px}
`

const WIDGET_SCRIPT = `(function () {
  'use strict'
  var cfg = JSON.parse(document.getElementById('widget-config').textContent || '{}')
  var log = document.getElementById('log')
  var form = document.getElementById('composer')
  var box = document.getElementById('message')
  var send = document.getElementById('send')
  var history = []
  function show(kind, text) {
    var p = document.createElement('p')
    p.className = 'turn ' + kind
    p.textContent = text
    log.appendChild(p)
    log.scrollTop = log.scrollHeight
    return p
  }
  function ask(message) {
    var sent = history.slice(-cfg.turns)
    send.disabled = true
    var pending = show('note', cfg.words.responding)
    return fetch('/api/agents/' + encodeURIComponent(cfg.agent) + '/embed/chat', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sent.length ? { message: message, history: sent } : { message: message })
    }).then(function (response) {
      return response.ok ? response.json() : Promise.reject(response.status)
    }).then(function (body) {
      var reply = body && typeof body.reply === 'string' ? body.reply : ''
      history.push({ role: 'visitor', text: message })
      if (reply) history.push({ role: 'agent', text: reply })
      pending.remove()
      show('visitor', message)
      if (reply) show('agent', reply)
      box.value = ''
    }).catch(function () {
      pending.remove()
      show('note', cfg.words.failure)
    }).then(function () {
      send.disabled = false
      box.focus()
    })
  }
  form.addEventListener('submit', function (event) {
    event.preventDefault()
    var message = box.value.trim()
    if (message && !send.disabled) ask(message)
  })
  box.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      form.requestSubmit()
    }
  })
})()`

/** The widget page's HTML, its script and style admitted by `nonce`. */
export const agentEmbedWidgetPage = (widget: AgentEmbedWidget, nonce: string): string => {
  const { words } = widget
  const config = serializeJsonForScript({
    agent: widget.agent,
    turns: EMBED_HISTORY_TURNS,
    words: { responding: words.responding, failure: words.failure },
  })
  const greeting =
    widget.greeting === undefined
      ? ''
      : `<p class="turn agent">${escapeHtmlText(widget.greeting)}</p>`
  const attr = escapeHtmlDoubleQuotedAttribute
  return `<!doctype html>
<html lang="${attr(widget.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtmlText(widget.title)}</title>
<style nonce="${attr(nonce)}">${WIDGET_STYLE}</style>
</head>
<body>
<h1 id="title">${escapeHtmlText(widget.title)}</h1>
<div id="log" role="log" aria-live="polite" aria-labelledby="title">${greeting}</div>
<form id="composer">
<label for="message">${escapeHtmlText(words.message)}</label>
<textarea id="message" name="message" rows="1" required></textarea>
<button id="send" type="submit">${escapeHtmlText(words.send)}</button>
</form>
<script type="application/json" id="widget-config">${config}</script>
<script nonce="${attr(nonce)}">${WIDGET_SCRIPT}</script>
</body>
</html>
`
}
