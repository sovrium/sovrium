/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import { getEmailConfigFromEffect } from './email-config'
import type Nodemailer from 'nodemailer'
import type { Transporter } from 'nodemailer'
import type Mail from 'nodemailer/lib/mailer'
import type SMTPTransport from 'nodemailer/lib/smtp-transport'

/**
 * Email configuration from environment variables
 *
 * Required environment variables:
 * - SMTP_HOST: SMTP server hostname (e.g., smtp.gmail.com)
 * - SMTP_PORT: SMTP server port (e.g., 587 for TLS, 465 for SSL)
 * - SMTP_USER: SMTP authentication username
 * - SMTP_PASS: SMTP authentication password
 *
 * Optional environment variables:
 * - SMTP_SECURE: Use SSL (true for port 465, false for other ports)
 * - SMTP_FROM: Default "from" email address
 * - SMTP_FROM_NAME: Default "from" display name
 */
export interface EmailConfig {
  readonly host: string
  readonly port: number
  readonly secure: boolean
  /**
   * Refuse to send unless a connection that is not TLS from the first byte
   * upgrades with STARTTLS first. Absent reads as `false`.
   */
  readonly requireTLS?: boolean
  readonly auth: {
    readonly user: string
    readonly pass: string
  }
}

/**
 * Get email configuration from environment variables.
 *
 * Returns `undefined` when `SMTP_HOST` is unset — outgoing email is disabled
 * and no transport should be created. When set, returns the resolved SMTP
 * configuration.
 *
 * Environment Variables:
 * - SMTP_HOST: SMTP server hostname (required to enable email)
 * - SMTP_PORT: SMTP server port (default: 587)
 * - SMTP_SECURE: Use SSL/TLS (default: false for port 587, true for port 465)
 * - SMTP_USER: SMTP authentication username
 * - SMTP_PASS: SMTP authentication password
 * - SMTP_FROM: Default "from" email address (default: noreply@sovrium.com)
 * - SMTP_FROM_NAME: Default "from" display name (default: the app's name, else 'Sovrium')
 *
 * @see ./email-config.ts for the underlying configuration resolution
 */
export function getEmailConfig(): EmailConfig | undefined {
  return getEmailConfigFromEffect().config
}

/**
 * Default per-phase SMTP timeout (milliseconds). Nodemailer's own defaults are
 * generous (~2min to connect, ~30s greeting), which lets a slow or half-open
 * SMTP server stall a synchronous `sendMail` for minutes — e.g. a comment
 * automation email action awaited inside the comment-create POST. Bounding each
 * phase keeps a degraded transport from holding the request open.
 */
const DEFAULT_SMTP_TIMEOUT_MS = 10_000

/**
 * Resolve an SMTP phase timeout (milliseconds) from an env var, falling back to
 * {@link DEFAULT_SMTP_TIMEOUT_MS}. Read directly from `process.env` — matching
 * how `getDefaultFrom` reads `SMTP_FROM` — so operators can tune transport
 * timeouts without touching `EmailConfig`. Non-numeric / non-positive values
 * fall back to the default.
 */
function resolveSmtpTimeout(envVar: string): number {
  const raw = process.env[envVar]
  if (raw === undefined) return DEFAULT_SMTP_TIMEOUT_MS
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SMTP_TIMEOUT_MS
}

/**
 * Create a nodemailer transporter from configuration.
 *
 * The transport is bounded on every phase (TCP connect, SMTP greeting, socket
 * inactivity) so a slow/half-open SMTP server fails fast instead of stalling a
 * synchronous send. Each bound is env-overridable (`SMTP_CONNECTION_TIMEOUT`,
 * `SMTP_GREETING_TIMEOUT`, `SMTP_SOCKET_TIMEOUT`, all in ms) with a 10s default.
 */
export function createTransporter(
  config: Readonly<EmailConfig>
): Transporter<SMTPTransport.SentMessageInfo> {
  // Required here, by the first transport an SMTP-configured process builds —
  // never at start, and never in a process without SMTP. Synchronous because
  // this factory is; the literal specifier keeps it in the compiled binary.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred load, see above
  const nodemailer = require('nodemailer') as typeof Nodemailer
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: config.requireTLS ?? false,
    auth: config.auth,
    connectionTimeout: resolveSmtpTimeout('SMTP_CONNECTION_TIMEOUT'),
    greetingTimeout: resolveSmtpTimeout('SMTP_GREETING_TIMEOUT'),
    socketTimeout: resolveSmtpTimeout('SMTP_SOCKET_TIMEOUT'),
  })
}

/**
 * Pre-configured transporter using environment variables
 *
 * @example
 * ```typescript
 * import { getTransporter, getDefaultFrom } from '@/infrastructure/email/nodemailer'
 *
 * const transporter = getTransporter()
 * if (transporter) {
 *   await transporter.sendMail({
 *     from: getDefaultFrom(),
 *     to: 'user@example.com',
 *     subject: 'Hello',
 *     text: 'Hello World',
 *   })
 * }
 * ```
 */
let _config: EmailConfig | undefined
let _transporter: Transporter<SMTPTransport.SentMessageInfo> | undefined

function getLazyConfig(): EmailConfig | undefined {
  if (!_config) {
    _config = getEmailConfig()
  }
  return _config
}

/**
 * Returns the SMTP transporter, or `undefined` when email is unconfigured
 * (`SMTP_HOST` unset). Callers MUST handle the `undefined` case — when email is
 * disabled no transport is created and no connection is attempted.
 */
export function getTransporter(): Transporter<SMTPTransport.SentMessageInfo> | undefined {
  const config = getLazyConfig()
  if (!config) return undefined
  if (!_transporter) {
    _transporter = createTransporter(config)
  }
  return _transporter
}

/**
 * Get the default "from" address formatted for email headers.
 *
 * Reads `SMTP_FROM` / `SMTP_FROM_NAME` directly so it remains usable even when
 * no transport exists (email disabled). The display name is, in order: the
 * operator's `SMTP_FROM_NAME`, then `fallbackName` (the sending app's `name`),
 * then "Sovrium" for a bare engine with neither.
 */
export function getDefaultFrom(fallbackName?: string): string {
  const email = process.env.SMTP_FROM ?? 'noreply@sovrium.com'
  const appName = senderNameOf(fallbackName ?? '')
  const name =
    process.env.SMTP_FROM_NAME === undefined
      ? appName.trim() !== ''
        ? appName
        : 'Sovrium'
      : senderNameOf(process.env.SMTP_FROM_NAME)
  return `"${name}" <${email}>`
}

/**
 * A sender name safe in a `From:` header and for every HTTP transport.
 *
 * A quote or backslash would end the quoted display name early; an angle
 * bracket makes the HTTP transports read the whole string as the address, so
 * the provider refuses the mail; a line break would start a new header line;
 * any other control, and a bidirectional control, would make the name display
 * as something else. The app's name is config, not guaranteed to be any of
 * those, so they are all removed.
 */
export const senderNameOf = (name: string): string =>
  withoutDisplayControls(name).replace(/["\\<>]/g, '')

/**
 * Send email options type (re-exported for convenience)
 */
export type SendMailOptions = Mail.Options

/**
 * Verify SMTP connection
 *
 * Useful for health checks and startup validation. Returns `false` when email
 * is unconfigured (no transport to verify).
 *
 * @returns Promise that resolves to true if the connection is valid, false when
 *   email is disabled
 * @public
 */
export async function verifyConnection(): Promise<boolean> {
  const transporter = getTransporter()
  if (!transporter) return false
  return transporter.verify()
}
