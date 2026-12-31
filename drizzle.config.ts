import { defineConfig } from 'drizzle-kit'
import { parseDatabaseDialectConfig } from './src/domain/models/process-env/database/database-dialect'

/**
 * Dialect-aware drizzle-kit configuration.
 *
 * The active dialect is resolved by `parseDatabaseDialectConfig(process.env)` — the single
 * source of truth shared with the runtime client (`db-bun.ts`). It is frugal by
 * default: `DATABASE_URL` set → PostgreSQL; otherwise → SQLite.
 *
 * Each dialect owns an isolated migration set so a schema change is never
 * silently applied to only one engine:
 *
 * - PostgreSQL → `schema.ts`         → `drizzle/`        (pg-core)
 * - SQLite     → `schema-sqlite.ts`  → `drizzle/sqlite/` (sqlite-core)
 *
 * `bun run db:generate` resolves to the PostgreSQL branch (it sets/keeps
 * `DATABASE_URL`); `bun run db:generate:sqlite` runs with `DATABASE_URL` unset
 * so the resolver falls through to the SQLite branch.
 */

const config = parseDatabaseDialectConfig(process.env)

export default config.dialect === 'postgres'
  ? defineConfig({
      // Schema files location (supports glob patterns)
      schema: './src/infrastructure/database/drizzle/schema.ts',

      // Migration output directory
      out: './drizzle',

      // Database dialect
      dialect: 'postgresql',

      // Database connection
      dbCredentials: {
        url: config.databaseUrl,
      },

      // Enable verbose logging (optional)
      verbose: true,
    })
  : defineConfig({
      // sqlite-core mirror barrel (parallel to schema.ts)
      schema: './src/infrastructure/database/drizzle/schema-sqlite.ts',

      // Isolated SQLite migration output directory (own migration folder set)
      out: './drizzle/sqlite',

      // Database dialect
      dialect: 'sqlite',

      // SQLite `dbCredentials.url` is a filesystem path (not a connection URI)
      dbCredentials: {
        url: config.path,
      },

      // Enable verbose logging (optional)
      verbose: true,
    })
