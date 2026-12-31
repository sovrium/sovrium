/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { invitationLifetime } from '@/domain/models/app/auth/invitation-expiry-service'
import { ENGLISH_WORDS, greetingsOf, minutesIn, type EmailWords } from './email-words'
import { resolveBrand } from './templates'

/** What a default email built here needs: the app's name and the reader's words. */
interface DefaultEmailContext {
  readonly appName?: string
  /** The reader's language; English when absent. */
  readonly words?: EmailWords
}

/**
 * A link an auth email carries, with its token in it once: the link Better
 * Auth hands over usually names the token already (a magic link's
 * `?token=`, a reset link's path segment), and appending a second copy would
 * put it, unencoded, after the encoded callback. A link with a `token`
 * parameter of its own keeps it.
 */
export const withTokenOnce = (url: string, token: string): string =>
  url.includes(token) || /[?&]token=/.test(url)
    ? url
    : `${url}${url.includes('?') ? '&' : '?'}token=${token}`

/**
 * The default magic-link email. The user's name and the link are escaped in
 * the HTML part and left raw in the text part. `expiresInMinutes` is the
 * link's real lifetime (15 minutes on every app).
 */
export const buildMagicLinkDefaultEmail = ({
  userName,
  actionUrl,
  appName,
  expiresInMinutes,
  words = ENGLISH_WORDS,
}: Readonly<{ userName?: string; actionUrl: string; expiresInMinutes: number }> &
  DefaultEmailContext): Readonly<{
  subject: string
  html: string
  text: string
}> => {
  const brand = resolveBrand(appName)
  const greeting = greetingsOf(words, userName)
  const expires = words.t('linkExpires', { expiry: minutesIn(words, expiresInMinutes) })
  return {
    subject: words.t('magicLink.subject', { app: brand }),
    html: `<p>${greeting.html}</p><p>${words.t('magicLink.body', { app: escapeHtmlAttribute(brand) })} <a href="${escapeHtmlAttribute(actionUrl)}">${words.t('magicLink.button')}</a></p><p>${expires}</p>`,
    text: `${greeting.text}\n\n${words.t('magicLink.body', { app: brand })} ${actionUrl}\n\n${expires}`,
  }
}

/**
 * The default invitation email. The invitee's and the inviter's names and the
 * link are escaped in the HTML part and left raw in the text part. An invitee
 * has chosen no language yet, so the app's default language decides.
 */
export const buildInvitationDefaultEmail = ({
  name,
  url,
  inviterName,
  appName,
  words = ENGLISH_WORDS,
}: Readonly<{ name: string; url: string; inviterName: string }> & DefaultEmailContext): Readonly<{
  subject: string
  html: string
  text: string
}> => {
  const brand = resolveBrand(appName)
  const link = `<a href="${escapeHtmlAttribute(url)}">${words.t('invitation.here')}</a>`
  return {
    subject: words.t('invitation.subject', { app: brand }),
    html: `<p>${words.t('greeting', { name: escapeHtmlAttribute(name) })}</p><p>${words.t('invitation.invited', { inviter: escapeHtmlAttribute(inviterName), app: escapeHtmlAttribute(brand) })} ${words.t('invitation.htmlCta', { link })}</p><p>${words.t('invitation.singleUse')}</p>`,
    text: `${words.t('greeting', { name })}\n\n${words.t('invitation.invited', { inviter: inviterName, app: brand })} ${words.t('invitation.textCta')}\n\n${url}\n\n${words.t('invitation.singleUse')}`,
  }
}

/**
 * The look of the invitation to a customer organisation, on each element: many
 * mail readers drop a stylesheet. The order says it all without any of it.
 */
const ORGANIZATION_INVITATION_STYLES = {
  ground: 'margin:0;padding:24px 16px;background-color:#f5f5f5',
  card: "max-width:440px;margin:0 auto;padding:24px;border:1px solid #e5e5e5;border-radius:12px;background-color:#ffffff;color:#0a0a0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif",
  app: 'margin:0 0 16px;font-size:14px;line-height:20px;font-weight:600',
  sentence: 'margin:0 0 16px;font-size:16px;line-height:24px;word-break:break-word',
  action: 'margin:0 0 16px',
  button:
    'display:inline-block;padding:10px 16px;border-radius:8px;background-color:#171717;color:#ffffff;font-size:14px;line-height:20px;font-weight:500;text-decoration:none',
  note: 'margin:0;font-size:13px;line-height:20px;color:#666666',
} as const

/**
 * The default invitation to a customer organisation: the app, who invites and
 * to which organisation, the link, and how long it works. An inviter with no
 * name to show is left out of the sentence. The names are escaped in the HTML
 * part and left raw in the text part. Sent the same whether or not the address
 * has an account, so the app's default language decides.
 */
export const buildOrganizationInvitationEmail = ({
  organizationName,
  inviterName,
  url,
  lastsMs,
  appName,
  words = ENGLISH_WORDS,
}: Readonly<{
  organizationName: string
  inviterName: string | undefined
  url: string
  /** How long the link works, in milliseconds. */
  lastsMs: number
}> &
  DefaultEmailContext): Readonly<{
  subject: string
  html: string
  text: string
}> => {
  const brand = resolveBrand(appName)
  const say = (key: string, slots?: Readonly<Record<string, string>>) =>
    words.t(`organizationInvitation.${key}`, slots)
  const names = { inviter: inviterName ?? '', organization: organizationName, app: brand }
  const shown = {
    inviter: escapeHtmlAttribute(names.inviter),
    organization: escapeHtmlAttribute(organizationName),
    app: escapeHtmlAttribute(brand),
  }
  const invited = inviterName === undefined ? 'invitedUnnamed' : 'invited'
  const { count, unit } = invitationLifetime(lastsMs)
  // Nothing lasts one day: under two of them the lifetime is said in hours.
  const duration = say(count === 1 ? unit : `${unit}s`, { count: String(count) })
  const note = say('ignore', { duration })
  const look = ORGANIZATION_INVITATION_STYLES
  return {
    subject: say('subject', names),
    html: `<!DOCTYPE html>
<html lang="${escapeHtmlAttribute(words.lang)}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="${look.ground}">
<div style="${look.card}">
<p style="${look.app}">${shown.app}</p>
<p style="${look.sentence}">${say(invited, shown)}</p>
<p style="${look.action}"><a href="${escapeHtmlAttribute(url)}" style="${look.button}">${say('button')}</a></p>
<p style="${look.note}">${note}</p>
</div>
</body>
</html>`,
    text: `${brand}\n\n${say(invited, names)}\n\n${say('open')}\n\n${url}\n\n${note}`,
  }
}

/**
 * The reminder an address that already has an account receives when it is
 * asked through an invite link: no invitation, a link to sign in. The person
 * asked for nothing yet, so the app's default language decides.
 */
export const buildInviteLinkReminderEmail = ({
  signInUrl,
  appName,
  words = ENGLISH_WORDS,
}: Readonly<{ signInUrl: string }> & DefaultEmailContext): Readonly<{
  subject: string
  html: string
  text: string
}> => {
  const brand = resolveBrand(appName)
  const asked = (app: string) => words.t('inviteLinkReminder.asked', { app })
  const signIn = words.t('inviteLinkReminder.signIn')
  const ignore = words.t('inviteLinkReminder.ignore')
  return {
    subject: words.t('inviteLinkReminder.subject', { app: brand }),
    html: `<p>${asked(escapeHtmlAttribute(brand))}</p><p>${signIn} <a href="${escapeHtmlAttribute(signInUrl)}">${words.t('inviteLinkReminder.button')}</a></p><p>${ignore}</p>`,
    text: `${asked(brand)}\n\n${signIn}\n\n${signInUrl}\n\n${ignore}`,
  }
}
