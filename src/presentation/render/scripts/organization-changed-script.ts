/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { WRITE_UI_STRINGS } from '@/domain/models/app/languages/interpreter-ui-strings-write'
import {
  computeAlertClasses,
  computeAlertDescriptionClasses,
  computeAlertTitleClasses,
} from '@/presentation/design/alert-default-classes'
import {
  joinPartButtonClasses,
  PART_BUTTON_OUTLINE,
  PART_BUTTON_PRIMARY,
  PART_BUTTON_SIZE,
  PART_BUTTON_SM,
} from '@/presentation/design/button-variant-classes'
import { beginPending } from '@/presentation/design/pending-state'
import { PRESS_GROUP } from '@/presentation/design/press-group'
import { SPINNER_MARK } from '@/presentation/design/spinner-mark-markup'

/** The mark of the band above a form, by which a page finds the one it already shows. */
export const ORGANIZATION_CHANGED_BAND = 'data-organization-changed'

/** The attributes of the triangle in front of the band's title. */
const TRIANGLE = {
  attributes: {
    viewBox: '0 0 24 24',
    width: '16',
    height: '16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: [
    'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
    'M12 9v4',
    'M12 17h.01',
  ],
}

const CLASSES = {
  // The form of an app's page starts right under its title: the band keeps its distance there.
  band: `${computeAlertClasses({ variant: 'warning' })} col-span-full outline-none [.embedded-form_&]:mt-3`,
  title: computeAlertTitleClasses(),
  body: computeAlertDescriptionClasses(),
  row: 'col-start-2 mt-1.5 flex min-w-0 gap-2',
  stacked: 'col-start-2 mt-1.5 flex min-w-0 flex-col gap-2',
  label: 'truncate',
  /** Of a button: side by side with the other, then on a line of its own. */
  back: [
    joinPartButtonClasses(PART_BUTTON_PRIMARY, PART_BUTTON_SM),
    `${joinPartButtonClasses(PART_BUTTON_PRIMARY, PART_BUTTON_SIZE)} w-full`,
  ],
  on: [
    joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SM),
    `${joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SIZE)} w-full`,
  ],
}

/** What going back says when it got no answer, or one that names no reason, in English. */
const WORDS = {
  'write.offline': WRITE_UI_STRINGS['write.offline']?.['en'],
  'write.notSaved': WRITE_UI_STRINGS['write.notSaved']?.['en'],
}

/**
 * What a page shows when the server refused what it sent because its reader
 * works in another customer organisation now: a module the page's head script
 * (`drawn-page-script.ts`) loads as the first such answer arrives, so no page
 * carries it before it needs it. Its words, its buttons and its addresses all
 * come in that answer (`api/runtime/organization-changed.ts`); what is here
 * draws them, lays the two buttons out for the width there is, and answers their
 * presses.
 *
 * `default(body, form, response)` is the whole of it. `form` is the one that
 * sent, when a form did: it takes the band, inside it and above its first
 * field, so a form in a dialog or a drawer has it there. The rest shows the
 * sentence in the page's toast container, until it is dismissed: a button, a
 * card, a cell (whose editor is a form too), and a form drawn on one line,
 * which has no room above its field.
 *
 * It answers the refusal as the caller is to read it, with an EMPTY `message`:
 * the page has said it, and whoever sent says nothing more. A caller that
 * reads its own answer (`response` absent) may still say it, so the sentence
 * waits a moment and is not said twice. The runtime of a hosted form asks who
 * draws its refusals (`sovrium:form-refused`), and is told.
 *
 * Going back makes her work in the organisation of the page again: one write,
 * nothing re-sent, and the form as she left it, a chosen file included; the
 * names a switcher read meanwhile are read again. Starting again loads the page
 * at its own address: replacing it rather than reloading it, so no browser
 * restores what was typed, and asking nothing about what she leaves.
 */
export const ORGANIZATION_CHANGED_SCRIPT = `
var SPINNER_MARK = ${serializeJsonForScript(SPINNER_MARK)}
var TRIANGLE = ${serializeJsonForScript(TRIANGLE)}
var CLASSES = ${serializeJsonForScript(CLASSES)}
var WORDS = ${serializeJsonForScript(WORDS)}
var BAND = '${ORGANIZATION_CHANGED_BAND}'
var beginPending = ${String(beginPending)}
function make(tag, className, text) {
  var element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}
function draw(tag, attributes) {
  var element = document.createElementNS('http://www.w3.org/2000/svg', tag)
  Object.keys(attributes).forEach(function (name) { element.setAttribute(name, attributes[name]) })
  return element
}
function wordOf(key) {
  try {
    return JSON.parse(document.documentElement.dataset.writeWords)[key] || WORDS[key]
  } catch (_) {
    return WORDS[key]
  }
}
function removeBand(form) {
  var shown = form.querySelector('[' + BAND + ']')
  if (shown) shown.remove()
}
document.addEventListener('submit', function (event) { removeBand(event.target) }, true)
document.addEventListener('sovrium:form-refused', function (event) {
  // A send that was never answered tells no body.
  var body = event.detail.body
  if (body && body.error === 'organization_changed') event.detail.claim('')
})
function sentence(words) {
  if (!words) return
  var page = document.documentElement.dataset
  var box = document.querySelector('[data-sonner-toaster]')
  if (!box) {
    box = make('div')
    box.dataset.sonnerToaster = box.dataset.toastContainer = ''
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999'
    document.body.append(box)
  }
  box.querySelectorAll('[data-toast-message]').forEach(function (said) {
    if (said.textContent === words) said.closest('[data-toast]').remove()
  })
  var toast = make('div', page.toastClassError || page.toastClass)
  toast.dataset.toast = ''
  toast.dataset.variant = 'error'
  toast.setAttribute('role', 'alert')
  var message = make('span', '', words)
  message.dataset.toastMessage = ''
  var dismiss = make('button', '', '\\u00d7')
  dismiss.type = 'button'
  dismiss.dataset.toastDismiss = ''
  dismiss.setAttribute('aria-label', box.dataset.dismissLabel || page.toastDismissLabel || 'Dismiss')
  dismiss.onclick = function () { toast.remove() }
  toast.append(message, dismiss)
  box.append(toast)
}
function hasRoom(form) {
  if (!form || !form.isConnected || !form.getClientRects().length) return false
  if (form.closest('td,th,[role="gridcell"]')) return false
  var style = getComputedStyle(form)
  return !(style.display.endsWith('flex') && style.flexDirection.startsWith('row'))
}
// Lay a band out again each time its width is no longer the one it was last laid out for: a
// window narrowed, a phone turned. On the next frame, as a layout changes its height, and an
// observer told of that while it answers is an error of the page. The width is read again once
// laid out, so a layout that moves it asks for no other. It ends with the band.
function followWidth(band, arrange) {
  var laidFor = band.offsetWidth
  function follow() {
    if (band.offsetWidth === laidFor) return
    arrange()
    laidFor = band.offsetWidth
  }
  new ResizeObserver(function (_, observer) {
    if (band.isConnected) requestAnimationFrame(follow)
    else observer.disconnect()
  }).observe(band)
}
function showBand(form, body) {
  removeBand(form)
  var words = body.band
  var before = document.activeElement
  var busy = false
  var band = make('div', CLASSES.band)
  band.setAttribute(BAND, '')
  band.setAttribute('${PRESS_GROUP}', '')
  band.setAttribute('data-slot', 'alert')
  band.setAttribute('role', 'alert')
  band.tabIndex = -1
  var icon = draw('svg', TRIANGLE.attributes)
  TRIANGLE.paths.forEach(function (path) { icon.append(draw('path', { d: path })) })
  var title = make('div', CLASSES.title, words.title)
  title.dataset.slot = 'alert-title'
  var said = make('div', CLASSES.body)
  said.dataset.slot = 'alert-description'
  said.append(make('div', '', words.body))
  var refusal = make('div')
  said.append(refusal)
  var row = make('div')
  band.append(icon, title, said, row)
  function presses() { return Array.from(row.children) }
  // Side by side when they fit; else each on a line of its own.
  function arrange() {
    row.className = CLASSES.row
    presses().forEach(function (press) { press.className = CLASSES[press.dataset.press][0] })
    if (row.scrollWidth <= row.clientWidth) return
    row.className = CLASSES.stacked
    presses().forEach(function (press) { press.className = CLASSES[press.dataset.press][1] })
  }
  function add(tag, kind, label) {
    var press = make(tag)
    press.dataset.slot = 'button'
    press.dataset.press = kind
    press.append(make('span', CLASSES.label, label))
    row.append(press)
    return press
  }
  // One press at a time: the one pressed is pending, the others take none.
  function hold(pressed) {
    busy = true
    var others = presses().filter(function (press) { return press !== pressed })
    others.forEach(function (other) { other.setAttribute('aria-disabled', 'true') })
    var restore = beginPending(pressed, { spinner: SPINNER_MARK })
    function giveBack() {
      busy = false
      if (restore) restore()
      restore = undefined
      others.forEach(function (other) { other.removeAttribute('aria-disabled') })
    }
    window.addEventListener('pageshow', giveBack, { once: true })
    return giveBack
  }
  function onPress(press, run) {
    press.type = 'button'
    press.addEventListener('click', function () { if (!busy) run(hold(press)) })
  }
  function wentBack() {
    band.remove()
    var next = before && before.isConnected && before !== document.body
      ? before
      : form.querySelector('[type="submit"]')
    if (next) next.focus()
    document.dispatchEvent(new CustomEvent('sovrium:crud-success', {
      detail: { receipt: '{"tables":[{"table":"organization-names"}]}', close: false },
    }))
  }
  function goBack(giveBack) {
    refusal.textContent = ''
    fetch('/api/organizations/active', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Sovrium-Mutation-Id': crypto.getRandomValues(new Uint32Array(4)).join('-'),
      },
      body: JSON.stringify({ organization: body.drawnIn.id }),
    })
      .then(function (answer) {
        if (answer.ok) return wentBack
        if (answer.status !== 404) return function () { refusal.textContent = wordOf('write.notSaved') }
        return answer.json().then(function (gone) {
          return function () {
            refusal.textContent = gone.message
            back.remove()
            arrange()
            band.focus()
          }
        })
      })
      .catch(function () { return function () { refusal.textContent = wordOf('write.offline') } })
      .then(function (tell) {
        giveBack()
        tell()
      })
  }
  function startAgain() {
    window.addEventListener('beforeunload', function (event) { event.stopImmediatePropagation() }, {
      capture: true,
      once: true,
    })
    location.replace(location.href.split('#')[0])
  }
  var back = words.back && add('button', 'back', words.back)
  if (back) onPress(back, goBack)
  if (words.again) onPress(add('button', 'on', words.again), startAgain)
  if (words.choose) {
    var choose = add('a', 'on', words.choose.label)
    choose.href = words.choose.address
    choose.addEventListener('click', function (event) { if (busy) event.preventDefault() })
  }
  form.prepend(band)
  arrange()
  followWidth(band, arrange)
  band.focus()
}
export default function (body, form, response) {
  if (hasRoom(form)) showBand(form, body)
  else if (response) sentence(body.message)
  else setTimeout(function () {
    if (!document.body.innerText.includes(body.message)) sentence(body.message)
  }, 250)
  return response && new Response(JSON.stringify(Object.assign({}, body, { message: '' })), {
    status: response.status,
    headers: response.headers,
  })
}
`
