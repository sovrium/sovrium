/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An embed's facade (`media.type: embed`, `form-media.tsx`): the link to the
 * video's page becomes a button, and nothing is asked of YouTube or Vimeo
 * until it is pressed. The press opens a frame on the player the engine built
 * from the video's id (`data-form-embed-player`, written on the server, never
 * read from the respondent), sandboxed, sending the page's origin only, named
 * by the video's title, in place of the button. A step fetched afterwards
 * turns its links into buttons as it mounts (`sovrium:mount-islands`), and
 * only an address on one of the two players is ever framed.
 *
 * Assumes the surrounding IIFE provides `form`.
 */
export const FORM_RUNTIME_EMBED_SCRIPT = `
  // ---- Embeds: a button until pressed, then the engine's player -------------
  var EMBED_PLAYERS = ['https://www.youtube-nocookie.com/embed/', 'https://player.vimeo.com/video/']
  function openEmbed(facade) {
    var player = facade.getAttribute('data-form-embed-player') || ''
    // Only the two players the engine builds; anything else is never framed.
    var known = EMBED_PLAYERS.some(function (prefix) { return player.indexOf(prefix) === 0 })
    if (!known) return
    var frame = document.createElement('iframe')
    frame.src = player
    frame.title = facade.getAttribute('data-form-embed-title') || ''
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation')
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    frame.setAttribute('allow', 'fullscreen; picture-in-picture')
    frame.className = 'size-full rounded-lg border-0'
    var box = facade.parentNode
    box.replaceChild(frame, facade)
    frame.focus()
  }
  function asEmbedButton(link) {
    var button = document.createElement('button')
    for (var i = 0; i < link.attributes.length; i++) {
      var attr = link.attributes[i]
      if (['href', 'target', 'rel'].indexOf(attr.name) < 0) button.setAttribute(attr.name, attr.value)
    }
    button.type = 'button'
    button.textContent = link.textContent
    link.parentNode.replaceChild(button, link)
  }
  function asEmbedButtons() {
    form.querySelectorAll('a[data-form-embed-player]').forEach(asEmbedButton)
  }
  asEmbedButtons()
  // A step fetched later brings its embeds as links: they are buttons too.
  document.addEventListener('sovrium:mount-islands', asEmbedButtons)
  form.addEventListener('click', function (event) {
    var facade = event.target.closest && event.target.closest('[data-form-embed-player]')
    if (!facade || !form.contains(facade)) return
    event.preventDefault()
    openEmbed(facade)
  })
`
