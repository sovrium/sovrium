/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isReservedVariable } from './env-reserved-variables'

/** The release from which a server setting declared with `fromStore` is refused. */
const REFUSED_FROM = '0.54.0'

/** Every name under it is the server's, those a later release adds included. */
const SERVER_PREFIX = 'SOVRIUM_'

/**
 * The server's settings that are neither `SOVRIUM_*` nor a credential it keeps
 * for itself (`isReservedVariable`), one name at a time: `SMS_FROM` is a
 * setting, and an app may well hold an `SMS_PROVIDER_KEY` of its own. A
 * provider's key (`OPENAI_API_KEY`) or a sign-in application's secret is none:
 * an app holds an account of its own under that name.
 */
const SERVER_SETTINGS: ReadonlySet<string> = new Set([
  // Server
  'BASE_URL',
  'PORT',
  'NODE_ENV',
  'LOG_LEVEL',
  'DEBUG',
  'API_BODY_LIMIT_BYTES',
  'API_IP_RATE_LIMIT',
  'API_TIMEOUT_MS',
  'RATE_LIMIT_READS',
  'RATE_LIMIT_WRITES',
  'RATE_LIMIT_WINDOW_SECONDS',
  'COMMAND_SEARCH_RATE_LIMIT_MAX',
  'COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS',
  'TRUSTED_CLIENT_IP_HEADER',
  'TRUSTED_PROXY_HOPS',
  'PAGES_PREVIEW_DRAFT_LANGUAGES',
  'AUTOMATION_CONCURRENCY_DEFAULT',
  // Console
  'ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED',
  'ADMIN_OVERVIEW_BLOCK_TIMEOUT_MS',
  'ADMIN_OVERVIEW_MAX_CONCURRENT',
  'ADMIN_TABLES_OVERVIEW_MAX_CONCURRENT',
  // Accounts
  'AUTH_ADMIN_EMAIL',
  'AUTH_ADMIN_NAME',
  'AUTH_ADMIN_ROLE',
  'AUTH_ORGANIZATIONS_PER_PERSON',
  'AUTH_PEOPLE_PER_ORGANIZATION',
  // Database
  'DATABASE_POOL_IDLE_TIMEOUT_SECONDS',
  'DATABASE_POOL_MAX',
  'DATABASE_READ_YOUR_WRITES_SECONDS',
  'DATABASE_REPLICA_MAX_LAG_SECONDS',
  'DATABASE_SQLITE_READERS',
  'DATABASE_STATEMENT_TIMEOUT_MS',
  'DATABASE_TABLE_ACCESS_METHOD',
  'DATABASE_TIMESTAMPTZ_MIGRATION',
  'DATABASE_TIMESTAMPTZ_MIGRATION_ACK_NON_UTC',
  // Storage and uploads
  'STORAGE_DEFAULT_ACCESS',
  'STORAGE_LOCAL_DIRECTORY',
  'STORAGE_MAX_FILE_SIZE',
  'STORAGE_MAX_TOTAL_SIZE',
  'STORAGE_PROVIDER',
  'STORAGE_PUBLIC_PATHS',
  'STORAGE_S3_BUCKET',
  'STORAGE_S3_ENDPOINT',
  'STORAGE_S3_FORCE_PATH_STYLE',
  'STORAGE_S3_REGION',
  'STORAGE_TEMP_CLEANUP_AFTER',
  'STORAGE_TRANSFORM_CACHE_MAX_SIZE',
  'STORAGE_TRANSFORM_CACHE_TTL_SECONDS',
  'STORAGE_TRANSFORM_PRESETS',
  'BUCKET_UPLOAD_TIMEOUT_MS',
  'UPLOAD_SPOOL_DIR',
  'UPLOAD_SPOOL_MAX_BYTES',
  // Secret store
  'AWS_REGION',
  'SECRETS_AWS_ENDPOINT',
  'SECRETS_CACHE_SECONDS',
  'SECRETS_PROVIDER',
  'SECRETS_TIMEOUT_MS',
  'VAULT_ADDR',
  'VAULT_KV_MOUNT',
  'VAULT_NAMESPACE',
  // AI and speech
  'AI_ANON_RATE_LIMIT',
  'AI_ANON_RATE_WINDOW',
  'AI_BASE_URL',
  'AI_CHAT_MAX_FILE_CHARS',
  'AI_CHAT_MAX_MESSAGE_LENGTH',
  'AI_CHAT_MAX_QUERY_ROWS',
  'AI_CHAT_MAX_RETRIES',
  'AI_CHAT_MAX_TOOL_ITERATIONS',
  'AI_CHAT_MAX_TURN_FILE_CHARS',
  'AI_CHAT_RATE_LIMIT',
  'AI_CHAT_RATE_WINDOW',
  'AI_CHAT_STREAM_TIMEOUT',
  'AI_CHAT_TIMEOUT',
  'AI_CONFIRMATION_TTL_MS',
  'AI_EMBEDDING_DIMENSIONS',
  'AI_EMBEDDING_MODEL',
  'AI_KNOWLEDGE_DIR',
  'AI_MAX_TOKENS',
  'AI_MEMORY_CONTEXT_MESSAGES',
  'AI_MEMORY_MAX_AGE_DAYS',
  'AI_MODEL',
  'AI_PROPOSALS_MAX_PER_FIELD',
  'AI_PROVIDER',
  'AI_RAG_MAX_RESULTS',
  'AI_RAG_SIMILARITY',
  'AI_TEMPERATURE',
  'AI_VISION',
  'OLLAMA_BASE_URL',
  'STT_BASE_URL',
  'STT_MAX_FILE_BYTES',
  'STT_MODEL',
  'STT_MODEL_ACCURATE',
  'STT_MODEL_FAST',
  'STT_PROVIDER',
  'STT_TIMEOUT_MS',
  // MCP
  'MCP_AUDIT_ENABLED',
  'MCP_AUTH_STRATEGY',
  'MCP_CLIENT_SERVERS',
  'MCP_CLIENT_TIMEOUT',
  'MCP_CONFIG_WRITE',
  'MCP_CONFIRM_DESTRUCTIVE',
  'MCP_ENABLED',
  'MCP_EXPOSE_INTERNALS',
  'MCP_MOUNT_PATH',
  'MCP_RATE_LIMIT_PER_DAY',
  'MCP_RATE_LIMIT_PER_MINUTE',
  'MCP_TOKEN_ADMIN',
  'MCP_TOKEN_MEMBER',
  'MCP_TOKEN_VIEWER',
  'MCP_TRANSPORT',
  // Mail and text messages
  'EMAIL_API_URL',
  'EMAIL_PROVIDER',
  'EMAIL_SES_REGION',
  'SMTP_FROM',
  'SMTP_FROM_NAME',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMS_ALLOWED_COUNTRY_CODES',
  'SMS_FROM',
  'SMS_GATEWAY_FORMAT',
  'SMS_GATEWAY_USER',
  // Documents, browser and maps
  'RENDERER_CHROME_PATH',
  'RENDERER_CONCURRENCY',
  'RENDERER_MAX_OUTPUT_BYTES',
  'RENDERER_MAX_PAGES',
  'RENDERER_NO_SANDBOX',
  'RENDERER_PROVIDER',
  'RENDERER_TIMEOUT_MS',
  'OFFICE_CONCURRENCY',
  'OFFICE_PROVIDER',
  'OFFICE_SOFFICE_PATH',
  'OFFICE_TIMEOUT_MS',
  'SIGNATURE_SEAL_CERT_CHAIN',
  'BROWSER_ARTIFACT_RETENTION_DAYS',
  'BROWSER_BACKEND',
  'BROWSER_CHROME_PATH',
  'BROWSER_CONCURRENCY',
  'BROWSER_HOLD_MAX_MS',
  'BROWSER_NO_SANDBOX',
  'BROWSER_PROVIDER',
  'BROWSER_RUN_TIMEOUT_MS',
  'BROWSER_STEP_TIMEOUT_MS',
  'GEOCODER_URL',
  'GEOIP_DATABASE',
  'MAP_TILES_ATTRIBUTION',
  'MAP_TILES_URL',
  'VIDEO_ROOM_URL',
  // Ecoconception
  'ECO_AI_PROVIDER_PRECEDENCE',
  'ECO_DESIGN_LAYER',
  'ECO_FORM_ANALYTICS',
  'ECO_INDEX_HEADER',
  'ECO_LOW_DATA_DEFAULT',
  'ECO_MODE',
  'ECO_PAGE_CACHE',
  'ECO_PAGE_CACHE_MAX_MB',
  // Telemetry
  'OTEL_BSP_SCHEDULE_DELAY',
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
  'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
  'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
  'OTEL_METRIC_EXPORT_INTERVAL',
  'OTEL_SERVICE_NAME',
  'OTEL_TRACES_SAMPLER',
  'OTEL_TRACES_SAMPLER_ARG',
  'SENTRY_DEDUP_WINDOW_MS',
  'SENTRY_DSN',
  'SENTRY_ENVIRONMENT',
  'SENTRY_TRACES_SAMPLE_RATE',
])

/** Whether the server reads `key` for itself, so the app needs another name for a variable of its own. */
export const isServerSetting = (key: string): boolean =>
  key.startsWith(SERVER_PREFIX) || isReservedVariable(key) || SERVER_SETTINGS.has(key)

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The keys a raw config declares with `fromStore`, in the order written. */
const storeKeysOf = (config: unknown): readonly string[] => {
  const declared = isRecord(config) ? config['env'] : undefined
  if (!Array.isArray(declared)) return []
  return declared
    .filter(isRecord)
    .flatMap(({ key, fromStore }) =>
      typeof key === 'string' && typeof fromStore === 'string' ? [key] : []
    )
}

/**
 * One warning per variable declared with `fromStore` under the name of a
 * server setting (refused from 0.54.0): the server reads its settings from the
 * environment it was started with, so the declaration sets nothing for it,
 * while `$env.NAME` answers the store's value. Read on the RAW config, before
 * it is decoded, like the other deprecation warnings `sovrium validate`,
 * `start` and `build` print.
 */
export const collectStoreSettingNameWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> =>
  [...new Set(storeKeysOf(config))].filter(isServerSetting).map((key) => ({
    message:
      `Variable "${key}" is declared with fromStore, but it is a setting of the server, read ` +
      `from the server's own environment only: this declaration sets nothing for the server. ` +
      `Give your variable another name; it is refused from ${REFUSED_FROM}.`,
  }))
