/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import notificationsWeeklySummaryBody from '@/docs/operations/notifications-weekly-summary.md' with { type: 'file' }
import outboundAllowListBody from '@/docs/operations/outbound-requests-allow-list.md' with { type: 'file' }
import outboundAutomationsBody from '@/docs/operations/outbound-requests-automations.md' with { type: 'file' }
import rateLimitsOauthBody from '@/docs/operations/rate-limits-oauth.md' with { type: 'file' }
import rateLimitsProxyBody from '@/docs/operations/rate-limits-proxy.md' with { type: 'file' }
import rateLimitsRecordsBody from '@/docs/operations/rate-limits-records.md' with { type: 'file' }
import rateLimitsSignInBody from '@/docs/operations/rate-limits-sign-in.md' with { type: 'file' }
import securityAccountsBody from '@/docs/operations/security-accounts.md' with { type: 'file' }
import securityCorsBody from '@/docs/operations/security-cors.md' with { type: 'file' }
import securityCsrfBody from '@/docs/operations/security-csrf.md' with { type: 'file' }
import securityEventsBody from '@/docs/operations/security-events.md' with { type: 'file' }
import securityHeadersBody from '@/docs/operations/security-headers.md' with { type: 'file' }
import securityModelChecksBody from '@/docs/operations/security-model-checks.md' with { type: 'file' }
import securityModelLimitsBody from '@/docs/operations/security-model-limits.md' with { type: 'file' }
import securitySecretsBackupsBody from '@/docs/operations/security-secrets-backups.md' with { type: 'file' }
import securityUploadsMailBody from '@/docs/operations/security-uploads-mail.md' with { type: 'file' }
import signingTimestampOtpBody from '@/docs/operations/signing-keys-timestamp-otp.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Operations articles split out of Security Hardening, Rate Limits,
 * Outbound Requests, Security Model, Operator Notifications and Signing
 * Keys, one request each. Not spread into `operations.ts`: the Operations
 * rail group is full, so these are filed into a rail group of their own.
 */
export const operationsDetailBArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'security-headers',
    title: 'Security Headers',
    description:
      'The security headers every response carries, error pages included, and how to let your own dashboard show the app in a frame.',
    keywords: [
      'sovrium',
      'HTTP headers',
      'HSTS',
      'CSP',
      'X-Frame-Options',
      'frame-ancestors',
      'SOVRIUM_FRAME_ANCESTORS',
      'iframe',
    ],
    order: 1620.1,
    sidebarLabel: 'Security Headers',
    body: securityHeadersBody,
    documents: [],
    stories: ['US-SECURITY-RESPONSE-HEADERS'],
  }),
  defineArticle({
    slug: 'security-csrf',
    title: 'CSRF and Local Servers',
    description:
      'Cross-site requests carrying the session cookie are refused, cookies are Secure, a local server answers only its own names, and the startup warnings to act on.',
    keywords: [
      'sovrium',
      'CSRF',
      '403',
      'secure cookies',
      'SOVRIUM_ALLOW_INSECURE',
      'BASE_URL',
      'loopback',
      '415',
      'startup warnings',
    ],
    order: 1620.2,
    sidebarLabel: 'CSRF & Local Servers',
    body: securityCsrfBody,
    documents: [],
    stories: ['US-SECURITY-CSRF-ENFORCEMENT', 'US-SECURITY-SECURE-COOKIES'],
  }),
  defineArticle({
    slug: 'security-cors',
    title: 'Cross-Origin Front-Ends',
    description:
      "Let a front-end on another origin call the API with the person's session, what a listed origin gets, and the size limit of a request body.",
    keywords: [
      'sovrium',
      'CORS',
      'SOVRIUM_CORS_ORIGINS',
      'SameSite',
      'credentials',
      'API_BODY_LIMIT_BYTES',
      '413',
    ],
    order: 1620.3,
    sidebarLabel: 'Cross-Origin Front-Ends',
    body: securityCorsBody,
    documents: [],
    stories: ['US-SECURITY-CORS-ALLOWLIST'],
  }),
  defineArticle({
    slug: 'security-accounts',
    title: 'Account and API Key Safeguards',
    description:
      'Sessions revoked on a password reset, owners told of new keys, SSO domains held, API keys kept from account management, and the switch that turns keys off.',
    keywords: [
      'sovrium',
      'API key',
      'SOVRIUM_API_KEYS',
      'password reset',
      'two-step verification',
      'SSO domains',
      'expiresIn',
    ],
    order: 1620.4,
    sidebarLabel: 'Account Safeguards',
    body: securityAccountsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'security-uploads-mail',
    title: 'Upload and Mail Safeguards',
    description:
      'Who may upload, download and delete files when a bucket says nothing, the upload caps, form files, and the TLS rule for outgoing mail.',
    keywords: [
      'sovrium',
      'uploads',
      'maxFileSize',
      'STORAGE_MAX_FILE_SIZE',
      'SOVRIUM_FORM_FILE_UPLOADS',
      'SMTP_SECURE',
      'SMTP_ALLOW_PLAINTEXT',
      'TLS',
    ],
    order: 1620.5,
    sidebarLabel: 'Upload & Mail Safeguards',
    body: securityUploadsMailBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'security-events',
    title: 'Security Event Streaming',
    description:
      'Send sign-ins, failed sign-ins, key changes and every audit entry to a SIEM by syslog or OTLP: what each event carries and how delivery behaves.',
    keywords: [
      'sovrium',
      'SIEM',
      'syslog',
      'OTLP',
      'SOVRIUM_SECURITY_EVENTS_SYSLOG',
      'SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT',
      'audit log',
      'failed sign-in',
    ],
    order: 1620.6,
    sidebarLabel: 'Security Events',
    body: securityEventsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'security-secrets-backups',
    title: 'Secrets, Backups and Updates',
    description:
      'What rotating the encryption key or AUTH_SECRET breaks, why a backup or a heap snapshot is a master credential, checked updates, and reporting a vulnerability.',
    keywords: [
      'sovrium',
      'secret rotation',
      'SOVRIUM_ENCRYPTION_KEY',
      'AUTH_SECRET',
      'backup',
      'heap snapshot',
      'sovrium update',
      'vulnerability report',
    ],
    order: 1620.7,
    sidebarLabel: 'Secrets & Backups',
    body: securitySecretsBackupsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'rate-limits-records',
    title: 'Rate Limits on Records and Pages',
    description:
      'Record reads and writes, anonymous creates, analytics beacons, activity and admin requests, and everything the per-address ceiling counts.',
    keywords: [
      'sovrium',
      'rate limiting',
      'RATE_LIMIT_WRITES',
      'RATE_LIMIT_READS',
      'batch',
      'analytics beacon',
      'per-address ceiling',
    ],
    order: 1621.1,
    sidebarLabel: 'Limits on Records',
    body: rateLimitsRecordsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'rate-limits-sign-in',
    title: 'Rate Limits on Sign-In and Codes',
    description:
      'Sign-in, sign-up, reset and one-time-code limits per address, the shared budget of sign-in mails, and the lock after ten wrong codes.',
    keywords: [
      'sovrium',
      'brute force',
      'sign-in limit',
      'magic link',
      'one-time code lockout',
      'TOO_MANY_CODE_ATTEMPTS',
      'passkey',
    ],
    order: 1621.2,
    sidebarLabel: 'Limits on Sign-In',
    body: rateLimitsSignInBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'rate-limits-oauth',
    title: 'Rate Limits on OAuth Clients',
    description:
      'How self-registering OAuth clients and metadata-document clients are limited before anyone signs in, and when the daily sweep forgets them.',
    keywords: [
      'sovrium',
      'OAuth',
      'client registration',
      'SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION',
      'metadata document',
      'client_id',
    ],
    order: 1621.3,
    sidebarLabel: 'Limits on OAuth Clients',
    body: rateLimitsOauthBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'rate-limits-proxy',
    title: 'Rate Limits Behind a Reverse Proxy',
    description:
      'Tell the server how many proxies stand in front of it, or which header carries the client address, so each visitor keeps a budget of their own.',
    keywords: [
      'sovrium',
      'TRUSTED_PROXY_HOPS',
      'TRUSTED_CLIENT_IP_HEADER',
      'X-Forwarded-For header',
      'CF-Connecting-IP header',
      'reverse proxy',
    ],
    order: 1621.4,
    sidebarLabel: 'Limits Behind a Proxy',
    body: rateLimitsProxyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'outbound-requests-allow-list',
    title: 'Outbound Allow List and Proxy',
    description:
      'Restrict every request the server sends to a list of hosts, or send them all through one proxy so a partner can allow one fixed address.',
    keywords: [
      'sovrium',
      'egress',
      'SOVRIUM_EGRESS_ALLOW_HOSTS',
      'SOVRIUM_EGRESS_PROXY',
      'allow list',
      'fixed IP',
    ],
    order: 1622.1,
    sidebarLabel: 'Outbound Allow List',
    body: outboundAllowListBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'outbound-requests-automations',
    title: 'Outbound Requests from Automations',
    description:
      'An automation request to the app itself, how refused requests are logged, and the switch that turns whole kinds of automation actions off.',
    keywords: [
      'sovrium',
      'SOVRIUM_AUTOMATION_DISABLED_ACTIONS',
      'code step',
      'PKCE',
      'BASE_URL',
      'refused request log',
    ],
    order: 1622.2,
    sidebarLabel: 'Outbound from Automations',
    body: outboundAutomationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'security-model-checks',
    title: 'Security Model: Read and Write Checks',
    description:
      'The four checks every read runs, the checks every write runs, the doors they apply to, and how two writes to one record are settled.',
    keywords: [
      'sovrium',
      'row-level permissions',
      'field permissions',
      'write checks',
      '409',
      'automations and permissions',
    ],
    order: 1625.1,
    sidebarLabel: 'Read & Write Checks',
    body: securityModelChecksBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'security-model-limits',
    title: 'Security Model: Limits',
    description:
      'One instance serves one app, an app without sign-in has one anonymous caller, row rules compare values, ids can be guessed, and coming from database RLS.',
    keywords: [
      'sovrium',
      'tenancy',
      'anonymous caller',
      'row level security',
      'RLS',
      'enumeration',
    ],
    order: 1625.2,
    sidebarLabel: 'Security Model Limits',
    body: securityModelLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'notifications-weekly-summary',
    title: 'Operator Weekly Summary',
    description:
      'The weekly email an instance sends its operators: what it reports, what it never carries, when it goes out, and how it catches up after downtime.',
    keywords: [
      'sovrium',
      'weekly summary',
      'digest',
      'SOVRIUM_NOTIFY_DIGEST',
      'SOVRIUM_NOTIFY_DIGEST_CRON',
      'SOVRIUM_TIMEZONE',
      'baseline week',
    ],
    order: 1650.1,
    sidebarLabel: 'Weekly Summary',
    body: notificationsWeeklySummaryBody,
    documents: [],
    stories: ['US-ADMIN-NOTIFICATIONS-WEEKLY-DIGEST'],
  }),
  defineArticle({
    slug: 'signing-keys-timestamp-otp',
    title: 'Signing Timestamps and Codes',
    description:
      'Anchor signing evidence with a timestamp authority, send signers a one-time code, check an export elsewhere, and what a deployment cannot prove.',
    keywords: [
      'sovrium',
      'timestamp authority',
      'RFC 3161',
      'SIGNATURE_TSA_URL',
      'SIGNATURE_OTP_SECRET',
      'one-time code',
      'sovrium signature verify',
    ],
    order: 1655.1,
    sidebarLabel: 'Timestamps & Codes',
    body: signingTimestampOtpBody,
    documents: [],
    stories: [],
  }),
]
