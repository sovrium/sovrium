/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/**
 * A handler's answer as text: what a read keeps to answer again later
 * (`kept-read.ts`) and hands to the identical reads that joined it
 * (`shared-read.ts`), written once for both, and the response made from it.
 */

/** A handler's answer as kept: its status, the headers it set, its body. */
interface StoredAnswer {
  readonly status: number
  readonly headers: readonly (readonly [string, string])[]
  readonly body: string
}

/** Headers never kept: they belong to one request, or to one reader's session. */
const NOT_KEPT = new Set([
  'set-cookie',
  'x-sovrium-db-queries',
  'server-timing',
  'date',
  'x-request-id',
])

/** Whether a header of the handler's answer is kept: none that names the request or its origin. */
const isKeptHeader = (name: string): boolean =>
  !NOT_KEPT.has(name) && !name.startsWith('access-control-')

/** A failure of the server, or a refusal for budget, says nothing lasting. */
export const isLasting = (status: number): boolean => status < 500 && status !== 429

/** A handler's answer as kept and shared: its body, and the whole answer as text. */
interface AnswerText {
  readonly body: string
  readonly answer: string
}

/**
 * Each handler answer's text, written at most once whoever asks (the cache, a joiner), from a
 * copy of its body taken while its own body was still unread. Kept per response, never past it.
 */
const answerTexts = new WeakMap<Response, { readonly copy: Response; text?: Promise<AnswerText> }>()

/** Take a copy of `response`'s body now, so its text can be written later, once it was sent. */
export const keepAnswerCopy = (response: Response): void => {
  if (!answerTexts.has(response)) answerTexts.set(response, { copy: response.clone() })
}

/** `response` as a stored answer's text, written once for every asker. */
export const answerTextOf = (response: Response): Promise<AnswerText> => {
  keepAnswerCopy(response)
  const kept = answerTexts.get(response) ?? { copy: response.clone() }
  kept.text ??= kept.copy.text().then((body): AnswerText => {
    const stored: StoredAnswer = {
      status: response.status,
      headers: [...response.headers.entries()].filter(([name]) => isKeptHeader(name.toLowerCase())),
      body,
    }
    return { body, answer: JSON.stringify(stored) }
  })
  return kept.text
}

/**
 * A kept answer, as the response the handler gave. It is answered through the
 * request's own context, as the handler answers: what the middlewares ahead of
 * the handler already said of THIS request (its id, the origin it came from)
 * stands, and a kept header only fills what they left unsaid. The body's type
 * is the answer's own.
 */
export const responseOf = (c: Context, answer: string): Response => {
  const stored = JSON.parse(answer) as StoredAnswer
  const response = c.body(stored.body, stored.status as ContentfulStatusCode)
  stored.headers
    .filter(([name]) => name === 'content-type' || !response.headers.has(name))
    .forEach(([name, value]) => response.headers.set(name, value))
  // Its text is the answer it was made from: keeping it writes nothing again.
  answerTexts.set(response, {
    copy: response,
    text: Promise.resolve({ body: stored.body, answer }),
  })
  return response
}
