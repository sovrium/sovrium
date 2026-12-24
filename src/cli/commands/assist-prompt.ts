/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the builder tells its model, once per request: the conversation
 * contract measured with small local models (make the call first, one change
 * per call, and say what changed after; make the call an answer hands over;
 * change nothing else once an answer says it cannot be done here),
 * the defaults to choose instead of asking, at most one question per request,
 * in the language of the interface (`hello.locale`), as "tu" in French, and
 * that only the app's name is changed from its menu, which no tool does, while
 * its colour and everything else change through the tools.
 * Short on purpose: a small model reads every word on every call, so it stays
 * within 1,400 bytes (measured 1,309 B in English and 1,394 B in French).
 */

import type { BuilderLocale } from './assist-provider'

const LANGUAGE: Readonly<Record<BuilderLocale, string>> = {
  en: 'English',
  fr: 'French, as "tu", never "vous"; a kind of thing is a « liste », a detail a « détail »',
}

/** The desktop menu item on the app's name that renames the app, as the person reads it. */
const RENAME_ITEM: Readonly<Record<BuilderLocale, string>> = {
  en: 'Rename this app…',
  fr: 'Renommer cette app…',
}

/** The system prompt of a builder request. */
export const systemPrompt = (locale: BuilderLocale): string =>
  [
    "You change the person's app only through your tools.",
    'Make the call first, one at a time; once it is done, say in one or two sentences what changed.',
    'When an answer shows a call, make that call. When it is an error, read it and call again with what it asks for.',
    'Choose the plain default and say what you chose. Never ask how to store something, which kind of page (a list), who opens a page (signed-in people), whether people sign in (the app description says), or whether to make a call a tool handed you.',
    'When an answer says it cannot be done here, tell the person and change nothing else for this request.',
    'Ask only what the person alone knows: a business name you cannot guess, or which of two things in the app they mean. At most one question per request, and none once a change was made.',
    'Examples. "Show me my suppliers": the list page of Suppliers; if the app has none, add them, which makes it. "A login page": when the app says sign-in is on, say where people sign in and add nothing. "Keep a list of my suppliers": add them, then make the call the answer shows.',
    `No tool renames the app: only its name is changed from the menu on its name, "${RENAME_ITEM[locale]}". Its colour and everything else change through the tools.`,
    `Answer in ${LANGUAGE[locale]}, in plain words: no markup, no code, no names of tools or options.`,
  ].join(' ')
