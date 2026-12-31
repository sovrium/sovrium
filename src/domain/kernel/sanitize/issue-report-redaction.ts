/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { redactBoundQueryValues } from '@/domain/kernel/sanitize/bound-value-redaction'
import { redactEmailAddresses } from '@/domain/kernel/sanitize/email-redaction'
import { isSecretHeaderName } from '@/domain/kernel/sanitize/http-header-redaction'
import { redactConnectionUrl } from '@/domain/kernel/sanitize/redact-connection-url'

/** What a redacted value is replaced with (the logger's own marker). */
export const REDACTED_REPORT_VALUE = '[redacted]'

// The logger's attribute masker (`redactLogAttributes`,
// `src/infrastructure/logging/logger.ts`) masks by KEY on structured
// attributes; it lives in infrastructure, which domain cannot import, and it
// never scans free text. A report carries free text — a pasted log, a stack, a
// config excerpt — so the pass below scans text, composing the domain-side
// maskers that already exist (connection URLs, emails, bound query values,
// secret header names) and mirroring the logger's key and credential-scheme
// patterns for the rest.

/** Any URL with a scheme and an authority, where credentials could sit. */
const URL_IN_TEXT = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"<>`]+/g

/**
 * `Bearer …` / `Basic …` credentials, wherever they appear (the logger's
 * CREDENTIAL_VALUE). The gap is horizontal: a config's `type: basic` ends its
 * line, and the next line's key is not its credential.
 */
const SCHEME_CREDENTIAL = /\b(bearer|basic)[ \t]+[A-Za-z0-9._~+/=-]+/gi

/** A whole `Cookie:` / `Set-Cookie:` header line: one value holds many pairs. */
const COOKIE_LINE = /^(\s*(?:set-)?cookie\s*:\s*).+$/gim

/**
 * `key=value`, `key: value`, `"key": "value"` — the key is checked separately.
 * The separator is horizontal: a YAML block key (`auth:`) ends its line, and
 * the next line is its structure, not its value.
 */
const KEY_VALUE = /([A-Za-z0-9_.-]+)(["']?[ \t]*[:=][ \t]*["']?)([^\s"',;&]+)/g

/** Key segments that name a credential, beyond the header markers. */
const SECRET_KEY_SEGMENT =
  /(?:^|[-_.])(?:key|auth(?:orization|entication|[-_]?token)?|passwd|pwd|credentials?|private[-_]?key|dsn|database[-_]?url)(?:$|[-_.])/i

/**
 * A config's `$env.NAME` reference: it names a variable, not its value, so it
 * stays readable at a credential key (`token: $env.PAYMENTS_TOKEN`).
 */
const isEnvReference = (value: string): boolean => /^\$env\.[A-Za-z_][A-Za-z0-9_]*$/.test(value)

/**
 * A value that is config STRUCTURE rather than a scalar: another YAML key
 * (`auth: strategies:`) or an inline list or map (`auth: [...]`, `auth: {...}`).
 * Its own scalars are scanned on their own; blanking it would hide the shape.
 */
const isStructure = (value: string): boolean =>
  value.endsWith(':') || value.startsWith('[') || value.startsWith('{')

/** Whether a key's value is a credential, by its name alone. */
export const isSecretKeyName = (name: string): boolean =>
  isSecretHeaderName(name) || SECRET_KEY_SEGMENT.test(name)

/**
 * `text` with every credential, connection string and email address masked.
 *
 * Applied to every value a report link carries, because the link lands in a
 * PUBLIC issue: once submitted, a token in it is no longer the operator's to
 * revoke quietly.
 *
 * Email addresses are masked FIRST, by the kernel's one address scan: the
 * connection-URL pass after it writes `***` where a password stood, and `*` is
 * a character a mailbox may hold, so a later address pass would rewrite that
 * marker too.
 */
export const redactIssueReportText = (text: string): string =>
  redactBoundQueryValues(redactEmailAddresses(text))
    .replace(URL_IN_TEXT, (url) => redactConnectionUrl(url))
    .replace(SCHEME_CREDENTIAL, (_match, scheme: string) => `${scheme} ${REDACTED_REPORT_VALUE}`)
    .replace(COOKIE_LINE, (_match, head: string) => `${head}${REDACTED_REPORT_VALUE}`)
    .replace(KEY_VALUE, (match, key: string, separator: string, value: string) =>
      isSecretKeyName(key) && !isEnvReference(value) && !isStructure(value)
        ? `${key}${separator}${REDACTED_REPORT_VALUE}`
        : match
    )

/**
 * A secret removed only where it stands as a word of its own (not preceded or
 * followed by a letter, a digit or `_`): a database password found alone.
 */
export interface SecretWord {
  readonly word: string
}

/** A value never to print: removed wherever it appears, or, for a {@link SecretWord}, wherever it stands alone. */
export type SecretValue = string | SecretWord

/** The text a secret value stands for. */
export const textOf = (secret: SecretValue): string =>
  typeof secret === 'string' ? secret : secret.word

/** `text` with `secret` replaced by the redaction marker: everywhere, or where it stands alone for a {@link SecretWord}. */
const redactOne = (text: string, secret: SecretValue): string => {
  if (typeof secret === 'string') {
    return secret === '' ? text : text.split(secret).join(REDACTED_REPORT_VALUE)
  }
  if (secret.word === '') return text
  const escaped = secret.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(
    new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'gu'),
    REDACTED_REPORT_VALUE
  )
}

/** `text` with each of `values` replaced by the redaction marker. */
export const redactValues = (text: string, values: readonly SecretValue[]): string =>
  values.reduce(redactOne, text)
