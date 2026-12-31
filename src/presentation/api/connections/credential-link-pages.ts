/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fixed pages the person following a credential request link sees.
 *
 * She is outside the team and holds no account, so every answer of the link's
 * road is one of these pages, never a JSON envelope or an exception message:
 * the link itself (one button), the link that no longer works (used, expired,
 * revoked, unknown, or carried to another connection), the consent cancelled,
 * the consent that could not complete, the connection that cannot be
 * authorised now, and the consent completed. French when her browser's first
 * preferred language is French, English otherwise.
 *
 * Each page is kept out of caches, referrers and indexes, and its content
 * security policy loads nothing and lets a form post only to the app itself:
 * the button's answer is a page moving on to the provider, never a redirect.
 */

import {
  escapeHtmlDoubleQuotedAttribute,
  escapeHtmlText,
} from '@/domain/kernel/sanitize/html-escaping'
import {
  credentialLinkLanguage,
  type CredentialLinkLanguage,
} from '@/domain/models/app/connections/credential-link-service'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/** The pages that carry only a title and a sentence. */
export type CredentialLinkOutcome =
  'no-longer-works' | 'cancelled' | 'could-not-complete' | 'unavailable' | 'completed'

const OUTCOMES: Readonly<
  Record<CredentialLinkOutcome, Readonly<Record<CredentialLinkLanguage, readonly [string, string]>>>
> = {
  'no-longer-works': {
    en: [
      'This link no longer works.',
      'It has been used, has expired or does not exist. Ask the person who sent it for a new one.',
    ],
    fr: [
      'Ce lien ne fonctionne plus.',
      "Il a déjà servi, a expiré ou n'existe pas. Demandez-en un nouveau à la personne qui vous l'a envoyé.",
    ],
  },
  cancelled: {
    en: [
      'Authorisation cancelled.',
      'Nothing was connected. You can open the link again while it is valid.',
    ],
    fr: [
      'Autorisation annulée.',
      "Rien n'a été connecté. Vous pouvez rouvrir le lien tant qu'il est valide.",
    ],
  },
  'could-not-complete': {
    en: [
      'The authorisation could not be completed.',
      'Nothing was connected. Open the link again to retry.',
    ],
    fr: [
      "L'autorisation n'a pas pu aboutir.",
      "Rien n'a été connecté. Rouvrez le lien pour réessayer.",
    ],
  },
  unavailable: {
    en: [
      'This connection cannot be authorised right now.',
      'Tell the person who sent you the link.',
    ],
    fr: [
      'Cette connexion ne peut pas être autorisée pour le moment.',
      'Prévenez la personne qui vous a envoyé le lien.',
    ],
  },
  completed: {
    en: ['Connection authorised.', 'Thank you. You can close this window.'],
    fr: ['Connexion autorisée.', 'Merci. Vous pouvez fermer cette fenêtre.'],
  },
}

/** The headers every page of the link's road carries. */
const PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy':
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
} as const

/** The page's language, from the browser's preferences. */
const languageOf = (c: Context): CredentialLinkLanguage =>
  credentialLinkLanguage(c.req.header('Accept-Language'))

/**
 * One page: its title (a heading without its full stop) and body, in its
 * language, with `head` (already escaped markup) at the end of its head.
 */
const page = (language: CredentialLinkLanguage, title: string, body: string, head = ''): string =>
  `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtmlText(title.replace(/\.$/, ''))}</title>${head}</head><body><main>${body}</main></body></html>`

/** Answer one of the outcome pages with `status`. */
export const credentialLinkPage = (
  c: Context,
  outcome: CredentialLinkOutcome,
  status: ContentfulStatusCode,
  headers: Readonly<Record<string, string>> = {}
): Response => {
  const language = languageOf(c)
  const [title, sentence] = OUTCOMES[outcome][language]
  const body = `<h1>${escapeHtmlText(title)}</h1><p>${escapeHtmlText(sentence)}</p>`
  return c.html(page(language, title, body), status, { ...PAGE_HEADERS, ...headers })
}

/**
 * The page a working link opens: it names the app and the connection, and its
 * one button posts the link's secret to `action`, which starts the consent.
 * Showing it uses nothing up.
 */
export const credentialLinkButtonPage = (
  c: Context,
  input: {
    readonly appName: string
    readonly connection: string
    readonly action: string
    readonly secret: string
  }
): Response => {
  const language = languageOf(c)
  const connection = escapeHtmlText(input.connection)
  const appName = escapeHtmlText(input.appName)
  const words =
    language === 'fr'
      ? {
          title: `Autoriser ${input.connection}`,
          heading: `Autoriser ${connection}.`,
          sentence: `${appName} vous demande d'autoriser sa connexion ${connection} avec votre propre compte. Vous choisissez ce que vous partagez sur la page du fournisseur.`,
          button: 'Continuer',
        }
      : {
          title: `Authorise ${input.connection}`,
          heading: `Authorise ${connection}.`,
          sentence: `${appName} asks you to authorise its connection ${connection} with your own account. You choose what to share on the provider's page.`,
          button: 'Continue',
        }
  const form = `<form method="post" action="${escapeHtmlDoubleQuotedAttribute(input.action)}"><input type="hidden" name="request" value="${escapeHtmlDoubleQuotedAttribute(input.secret)}"><button type="submit">${words.button}</button></form>`
  const body = `<h1>${words.heading}</h1><p>${words.sentence}</p>${form}`
  return c.html(page(language, words.title, body), 200, PAGE_HEADERS)
}

/**
 * The page answering the link's button: it moves the browser on to the
 * provider's consent at once (a refresh, which `form-action` does not govern,
 * where a redirect answering the post would be held to the app's own origin),
 * and carries a plain link to the same address for a browser that does not
 * refresh. `address` is built from the connection's configuration and the
 * state the server generated; it is escaped as an attribute value.
 */
export const credentialLinkProviderPage = (c: Context, address: string): Response => {
  const language = languageOf(c)
  const words =
    language === 'fr'
      ? {
          title: 'Redirection vers le fournisseur.',
          sentence: 'Si rien ne se passe, appuyez sur Continuer.',
          link: 'Continuer',
        }
      : {
          title: 'Continuing to the provider.',
          sentence: 'If nothing happens, press Continue.',
          link: 'Continue',
        }
  const href = escapeHtmlDoubleQuotedAttribute(address)
  const refresh = `<meta http-equiv="refresh" content="${escapeHtmlDoubleQuotedAttribute(`0;url=${address}`)}">`
  const body = `<h1>${escapeHtmlText(words.title)}</h1><p>${escapeHtmlText(words.sentence)}</p><p><a href="${href}">${words.link}</a></p>`
  return c.html(page(language, words.title, body, refresh), 200, PAGE_HEADERS)
}
