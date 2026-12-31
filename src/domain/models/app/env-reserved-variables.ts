/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The variables the server keeps for itself: its own access to its database,
 * its sessions, its storage, its AI and mail accounts. A config may declare
 * one, so a start checks it is set, but never reads one: the check of every
 * `$env` reference, the lookup those references resolve in and
 * `postgres.secrets` share this one list.
 *
 * A setting that is no secret (`AI_MODEL`, `BASE_URL`) is not on it, nor is a
 * name an app holds an account of its own under: a provider's key
 * (`OPENAI_API_KEY`) or a sign-in application's secret (`GOOGLE_CLIENT_SECRET`).
 */
const RESERVED_VARIABLES: ReadonlySet<string> = new Set([
  // Database and sessions
  'DATABASE_URL',
  'DATABASE_READ_REPLICA_URLS',
  'AUTH_SECRET',
  'AUTH_ADMIN_PASSWORD',
  'SOVRIUM_ENCRYPTION_KEY',
  // Server and command line
  'INTERNAL_SCHEDULER_TOKEN',
  'SOVRIUM_PREVIEW_TOKEN',
  'SOVRIUM_METRICS_TOKEN',
  'SOVRIUM_SEED_PASSWORD',
  'SOVRIUM_DEV_PASSWORD',
  'SOVRIUM_API_KEY',
  'SOVRIUM_PREVIEW_API_KEY',
  // Signatures
  'SIGNATURE_SEAL_KEY',
  'SIGNATURE_OTP_SECRET',
  // Secret store and storage
  'VAULT_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'STORAGE_S3_ACCESS_KEY_ID',
  'STORAGE_S3_SECRET_ACCESS_KEY',
  // AI, speech, mail and text messages
  'AI_API_KEY',
  'STT_API_KEY',
  'SMTP_PASS',
  'EMAIL_SES_ACCESS_KEY_ID',
  'EMAIL_SES_SECRET_ACCESS_KEY',
  'SMS_GATEWAY_TOKEN',
  // Telemetry and browser
  'OTEL_EXPORTER_OTLP_HEADERS',
  'SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS',
  'BROWSER_CDP_URL',
  'RENDERER_CDP_URL',
  // Addresses whose login, when they need one, has no variable of its own
  'SOVRIUM_EGRESS_PROXY',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'SMS_GATEWAY_URL',
  'OFFICE_URL',
  'RENDERER_URL',
  'SIGNATURE_TSA_URL',
])

/** The credential of each MCP server the instance calls: one variable per server name. */
const MCP_TOKEN_PREFIX = 'MCP_AUTH_TOKEN_'

/** Whether the server keeps `key` for itself, so no config reads it. */
export const isReservedVariable = (key: string): boolean =>
  RESERVED_VARIABLES.has(key) || key.startsWith(MCP_TOKEN_PREFIX)
