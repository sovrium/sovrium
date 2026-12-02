/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only: the welcome
   and the predicate that decides it are read together by the form page. */

/**
 * A hosted form's welcome screen (`display.welcome`): a heading, a short text
 * and a start button before the first question.
 *
 * Without JavaScript the welcome is drawn above the questions and its start is
 * a link to them on the same page, so nothing is out of reach; the form's own
 * title is then a heading 2 under the welcome's heading 1, and the script
 * makes it the heading 1 once the welcome is gone. With it, the
 * script below turns the link into a button, takes the questions off screen
 * until it is pressed, then removes the welcome and gives the focus to the
 * first question. Nothing about having started is kept (no cookie, no browser
 * storage), so a reload, and a frame on another site, show it again.
 *
 * Shown on a first visit only: a page opened from an edit link, a resumed or
 * autosaved draft, or drawn again after a refused post opens on the questions.
 * A form placed in a page with `formRef` never reaches this (the form page's
 * own `<main>` draws it).
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { InlineScript } from '@/presentation/design/inline-script'
import { renderInlineMarkdown } from '@/presentation/render/markdown/inline-markdown'
import { resolveDocumentLang } from './form-document-lang'
import { FormDuration } from './form-duration'
import { durationSentenceOf } from './form-duration-sentence'
import { resolveText } from './form-field-text'
import { DescriptionText } from './form-help-text'
import type { FormLinkState } from './form-prefill-resolver'
import type { Form } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/**
 * Turns the start link into a button, keeps every element between the welcome
 * and this script off screen until it is pressed, then focuses the first control a respondent
 * can reach. Reads no storage and writes none.
 */
const FORM_WELCOME_SCRIPT = `(function () {
  var self = document.currentScript, root = self && self.parentNode
  var welcome = root && root.querySelector('[data-form-welcome]')
  if (!welcome) return
  var link = welcome.querySelector('[data-form-welcome-start]')
  if (!link) return
  var start = document.createElement('button')
  for (var a = 0; a < link.attributes.length; a++) {
    if (link.attributes[a].name !== 'href') start.setAttribute(link.attributes[a].name, link.attributes[a].value)
  }
  start.type = 'button'
  start.textContent = link.textContent
  link.parentNode.replaceChild(start, link)
  // The form's own heading and description wait off the page (one heading 1
  // at a time); everything else between the welcome and here is hidden.
  var held = [], parked = []
  for (var el = welcome.nextElementSibling; el && el !== self; el = el.nextElementSibling) {
    if (el.matches('.form-title, .form-description')) parked.push(el)
    else if (el.tagName !== 'SCRIPT' && !el.hidden) { el.hidden = true; held.push(el) }
  }
  parked = parked.map(function (el) {
    var mark = document.createComment('')
    el.parentNode.replaceChild(mark, el)
    return [mark, el]
  })
  start.addEventListener('click', function () {
    parked.forEach(function (p) { p[0].parentNode.replaceChild(p[1], p[0]) })
    held.forEach(function (el) { el.hidden = false })
    welcome.parentNode.removeChild(welcome)
    // The form's title waited as a heading 2 (one heading 1 without script
    // too); it is the page's heading 1 now.
    var title = root.querySelector('.form-title')
    if (title && title.tagName === 'H2') {
      var h1 = document.createElement('h1')
      h1.className = title.className
      while (title.firstChild) h1.appendChild(title.firstChild)
      title.parentNode.replaceChild(h1, title)
    }
    self.parentNode.removeChild(self)
    var controls = document.querySelectorAll('main form input, main form select, main form textarea, main form button')
    for (var i = 0; i < controls.length; i++) {
      var c = controls[i]
      if (c.type === 'hidden' || c.disabled || c.tabIndex < 0 || c.closest('[aria-hidden="true"]')) continue
      if (c.getClientRects().length === 0) continue
      c.focus()
      return
    }
  })
})()`

/** The id of the questions a welcome's start link points at, without JavaScript. */
export const formQuestionsAnchorOf = (formName: string): string =>
  `form-questions-${formName.replace(/[^A-Za-z0-9_-]/g, '-')}`

/**
 * Whether the page opens on the welcome: the form has one, and the page is a
 * first visit (no edit, resumed or autosaved draft, no page drawn again).
 */
export const showsWelcome = (form: Readonly<Form>, link: FormLinkState | undefined): boolean =>
  form.display?.welcome !== undefined && link === undefined

/**
 * The script that holds the questions behind the welcome, placed after them
 * (last in the page's `<main>`) so they are parsed when it runs.
 */
export function FormWelcomeScript() {
  return <InlineScript source={FORM_WELCOME_SCRIPT} />
}

/**
 * The welcome screen, and the anchor its start link points at without JavaScript.
 *
 * @cssPart form:welcome
 */
export function FormWelcome({
  form,
  languages,
  activeLang,
}: {
  readonly form: Form
  readonly languages: Languages | undefined
  readonly activeLang: string | undefined
}) {
  const welcome = form.display?.welcome
  if (welcome === undefined) return undefined
  const lang = resolveDocumentLang(languages, activeLang)
  const title = resolveText(welcome.title ?? form.title, languages, form.name, activeLang)
  const description = resolveText(
    welcome.description ?? form.description,
    languages,
    '',
    activeLang
  )
  const startLabel = resolveText(
    welcome.startLabel,
    languages,
    resolveInterpreterString('form.welcomeStart', lang, languages),
    activeLang
  )
  return (
    <>
      <section
        className="flex flex-col gap-6"
        data-form-welcome=""
      >
        <h1 className="form-title">{title}</h1>
        <FormDuration sentence={durationSentenceOf(form, lang, languages)} />
        <DescriptionText
          html={renderInlineMarkdown(description)}
          className="form-description"
        />
        <a
          {...buttonSlotAttributes()}
          href={`#${formQuestionsAnchorOf(form.name)}`}
          className={`${computeButtonDefaultClasses()} w-full sm:w-auto sm:self-start`}
          data-form-welcome-start=""
        >
          {startLabel}
        </a>
      </section>
      <span
        id={formQuestionsAnchorOf(form.name)}
        tabIndex={-1}
      />
    </>
  )
}
