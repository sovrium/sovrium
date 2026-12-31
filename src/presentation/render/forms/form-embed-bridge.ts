/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'

/**
 * The framed page's half of the form-embedding launcher
 * (`render/scripts/form-embed-launcher-script.ts`): on the page of a form that
 * declares `embed.enabled`, framed by another site, it tells that site the form
 * is drawn, that an answer was accepted, and that Escape was pressed inside the
 * frame. It names the form, and on `ready` the page's title so the framing
 * dialog is named after it, and nothing of the answer.
 *
 * It posts only to the origins the operator named (`SOVRIUM_FORM_EMBED_ORIGINS`),
 * one `postMessage` per origin with that origin as its target, never `*`: the
 * browser delivers a message only when the framing page is of that origin, so
 * a site the operator did not name hears nothing (and its frame is refused by
 * the page's `frame-ancestors` anyway).
 */
const BRIDGE_SCRIPT = `(function () {
  if (window.parent === window) return
  var cfg = JSON.parse(document.currentScript.previousElementSibling.textContent || '{}')
  function tell(event, title, ending) {
    (cfg.origins || []).forEach(function (origin) {
      try {
        window.parent.postMessage({ sovrium: 'embed', event: event, form: cfg.form, title: title, ending: ending }, origin)
      } catch (_e) {}
    })
  }
  document.addEventListener('sovrium:form-accepted', function (e) { tell('submitted', undefined, e.detail && e.detail.ending) })
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') tell('escape')
  })
  // The page's own title, in its language: the framing site names its dialog after it.
  tell('ready', document.title)
})()`

/**
 * The bridge as markup to append to the end of the form page's `<body>`, or
 * `''` when the form does not opt in or no origin is named.
 */
export const formEmbedBridgeMarkup = (
  form: { readonly name: string; readonly embed?: { readonly enabled: boolean } },
  origins: readonly string[]
): string => {
  if (form.embed?.enabled !== true || origins.length === 0) return ''
  const config = serializeJsonForScript({ form: form.name, origins })
  return `<script type="application/json" data-embed-bridge-config="">${config}</script><script>${BRIDGE_SCRIPT}</script>`
}

/** {@link formEmbedBridgeMarkup} placed at the end of a rendered form page's `<body>`. */
export const withFormEmbedBridge = (
  html: string,
  form: Parameters<typeof formEmbedBridgeMarkup>[0],
  origins: readonly string[]
): string => {
  const markup = formEmbedBridgeMarkup(form, origins)
  if (markup === '') return html
  const end = html.lastIndexOf('</body>')
  return end < 0 ? `${html}${markup}` : `${html.slice(0, end)}${markup}${html.slice(end)}`
}
