/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app's own first-account page: where the owner of an app nobody has an
 * account on yet makes theirs, an administrator.
 *
 * The desktop app opens it at the one-time address the engine hands it on its
 * keyed channel (`first_account`), the token after `#token=`. The fragment is
 * never sent to the server, so the token reaches no request line, log or
 * `Referer`; this document never holds it either. Its script reads the token
 * from the address, takes it out of the address bar and the history at once,
 * and sends the name, email and password the owner types to the first
 * administrator claim (`POST /api/admin/bootstrap/claim`) with the token as
 * its bearer. The claim decides everything: without a live token it makes no
 * account. The page loads nothing else and posts nowhere else (its
 * Content-Security-Policy says so).
 */

import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'

/** The page's words, in English and in French. */
interface FirstAccountWords {
  readonly title: (app: string) => string
  readonly intro: string
  readonly name: string
  readonly email: string
  readonly password: string
  readonly submit: string
  readonly done: string
  readonly expired: string
  readonly failed: string
  readonly noScript: string
}

const WORDS: Readonly<Record<'en' | 'fr', FirstAccountWords>> = {
  en: {
    title: (app) => `Make your account on ${app}`,
    intro: 'You own this app. Make your account: it can do everything in the app.',
    name: 'Your name',
    email: 'Your email address',
    password: 'Your password',
    submit: 'Make my account',
    done: 'Your account is made. The app opens signed in as you.',
    expired: 'This page has expired. Close this window and open the app again to get a new one.',
    failed: 'Your account could not be made. Try again.',
    noScript: 'This page needs JavaScript to make your account.',
  },
  fr: {
    title: (app) => `Crée ton compte sur ${app}`,
    intro: 'Cette app est à toi. Crée ton compte : il peut tout faire dans l’app.',
    name: 'Ton nom',
    email: 'Ton adresse e-mail',
    password: 'Ton mot de passe',
    submit: 'Créer mon compte',
    done: 'Ton compte est créé. L’app s’ouvre connectée avec ton compte.',
    expired:
      'Cette page a expiré. Ferme cette fenêtre et rouvre l’app pour en obtenir une nouvelle.',
    failed: 'Ton compte n’a pas pu être créé. Réessaie.',
    noScript: 'Cette page a besoin de JavaScript pour créer ton compte.',
  },
}

/** What the page needs: the app's name and language, its password lengths, a script nonce. */
export interface FirstAccountPage {
  readonly appName: string
  readonly lang: string
  readonly minPasswordLength: number
  readonly maxPasswordLength: number
  readonly nonce: string
}

/**
 * Read the token from the fragment, drop it from the address, and send the
 * form to the claim with it. A 400 carries the engine's own sentence (an
 * address nobody can reach, a breached password); a 401 is a token no longer
 * live; anything else is a failure to try again. Once the account is made the
 * page navigates to the app's own root: the desktop shell reads that move to
 * its own origin as the account being made, and asks for a session again.
 */
const SCRIPT = `
(function () {
  var words = JSON.parse(document.getElementById('first-account-words').textContent)
  var token = new URLSearchParams(window.location.hash.slice(1)).get('token') || ''
  if (window.location.hash) {
    window.history.replaceState(null, '', window.location.pathname)
  }
  var form = document.getElementById('first-account-form')
  var message = document.getElementById('first-account-message')
  var button = document.getElementById('first-account-submit')
  form.addEventListener('submit', function (event) {
    event.preventDefault()
    message.textContent = ''
    button.disabled = true
    fetch('/api/admin/bootstrap/claim', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        name: form.elements.name.value,
        email: form.elements.email.value,
        password: form.elements.password.value,
      }),
    })
      .then(function (response) {
        return response.json().catch(function () { return {} }).then(function (body) {
          if (response.status === 200) {
            token = ''
            form.hidden = true
            message.textContent = words.done
            window.location.replace('/')
            return
          }
          button.disabled = false
          if (response.status === 400 && body && typeof body.message === 'string') {
            message.textContent = body.message
          } else if (response.status === 401 || response.status === 404) {
            message.textContent = words.expired
          } else {
            message.textContent = words.failed
          }
        })
      })
      .catch(function () {
        button.disabled = false
        message.textContent = words.failed
      })
  })
})()
`

const STYLE =
  'body{font-family:system-ui,sans-serif;max-width:420px;margin:4rem auto;padding:0 1rem;line-height:1.5}label{display:block;margin-top:1rem}input{display:block;width:100%;box-sizing:border-box;padding:.5rem;margin-top:.25rem}button{margin-top:1.25rem;padding:.6rem 1rem}#first-account-message{margin-top:1rem}'

/** The words of the page's language: French for a French app, English otherwise. */
const wordsFor = (lang: string): FirstAccountWords =>
  lang.toLowerCase().startsWith('fr') ? WORDS.fr : WORDS.en

/** Render the complete, self-contained first-account document. */
export const renderFirstAccountDocument = (page: FirstAccountPage): string => {
  const words = wordsFor(page.lang)
  const lengths = `minlength="${String(page.minPasswordLength)}" maxlength="${String(page.maxPasswordLength)}"`
  return `<!DOCTYPE html>
<html lang="${escapeHtmlAttribute(page.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtmlText(words.title(page.appName))}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${escapeHtmlText(words.title(page.appName))}</h1>
<p>${escapeHtmlText(words.intro)}</p>
<form id="first-account-form">
<label for="name">${escapeHtmlText(words.name)}</label>
<input id="name" name="name" autocomplete="name" required maxlength="200">
<label for="email">${escapeHtmlText(words.email)}</label>
<input id="email" name="email" type="email" autocomplete="username" required maxlength="320">
<label for="password">${escapeHtmlText(words.password)}</label>
<input id="password" name="password" type="password" autocomplete="new-password" required ${lengths}>
<button type="submit" id="first-account-submit">${escapeHtmlText(words.submit)}</button>
</form>
<p id="first-account-message" role="status"></p>
<noscript><p>${escapeHtmlText(words.noScript)}</p></noscript>
</main>
<script type="application/json" id="first-account-words">${serializeJsonForScript({ done: words.done, expired: words.expired, failed: words.failed })}</script>
<script nonce="${escapeHtmlAttribute(page.nonce)}">${SCRIPT}</script>
</body>
</html>
`
}
