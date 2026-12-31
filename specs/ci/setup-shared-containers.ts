/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CI Shared Container Setup
 *
 * Pre-starts the Docker containers (PostgreSQL, Mailpit, MinIO) shared by
 * one E2E shard (each CI job has a machine of its own). The lightweight in-process
 * support servers (AI mock server, webhook receiver, OAuth/HTTP mock server)
 * are NOT started here — Playwright's global-setup.ts starts them so they
 * live for the whole test run inside its long-lived process (a short-lived
 * workflow step would orphan them; see specs/global-setup.ts).
 *
 * Usage: bun run specs/ci/setup-shared-containers.ts
 * Output: Writes key=value lines to stdout for CI job output capture.
 */

import { execSync } from 'node:child_process'
import { DatabaseTemplateManager, e2ePostgresCommandArgs } from '@/specs/fixtures/database'
import { startGlobalMailpit } from '@/specs/fixtures/email'
import { MINIO_IMAGE } from '@/specs/fixtures/storage'

const POSTGRES_CONTAINER = 'sovrium-postgres-e2e'
const POSTGRES_PORT = 15_432
const POSTGRES_USER = 'test'
const POSTGRES_PASSWORD = 'test'
const POSTGRES_DB = 'test'
const POSTGRES_IMAGE = 'pgvector/pgvector:pg16'

const MINIO_CONTAINER = 'sovrium-minio-e2e'
const MINIO_PORT = 9000
const MINIO_CONSOLE_PORT = 9001
// The pinned image (MINIO_IMAGE) is defined once, in specs/fixtures/storage.ts.
const MINIO_ROOT_USER = 'minioadmin'
const MINIO_ROOT_PASSWORD = 'minioadmin'

/**
 * Owner labels on every container this script starts, so that a cleanup removes
 * only what an E2E run created. `sovrium.e2e=true` marks them; `sovrium.e2e.run`
 * names the CI run that created the container (`GITHUB_RUN_ID`, or `local`),
 * so a leftover can be told apart from a live one's by run. On CI the machine is
 * thrown away after the job; anywhere else, remove them with `docker rm -f -v`,
 * so their anonymous volumes go too.
 */
const OWNER_LABELS = `--label sovrium.e2e=true --label sovrium.e2e.run=${process.env.GITHUB_RUN_ID ?? 'local'} `

function findDockerPath(): string {
  const paths = ['/opt/homebrew/bin/docker', '/usr/local/bin/docker', '/usr/bin/docker']
  for (const path of paths) {
    try {
      execSync(`test -x ${path}`, { stdio: 'ignore' })
      return path
    } catch {
      // Continue
    }
  }
  return 'docker'
}

async function waitForPostgres(connectionUrl: string, maxAttempts = 30): Promise<void> {
  const { Pool } = await import('pg')

  for (let i = 0; i < maxAttempts; i++) {
    const pool = new Pool({
      connectionString: connectionUrl,
      max: 1,
      connectionTimeoutMillis: 2000,
    })
    try {
      await pool.query('SELECT 1')
      await pool.end()
      return
    } catch {
      try {
        await pool.end()
      } catch {
        // Ignore cleanup errors
      }
      if (i === maxAttempts - 1) {
        throw new Error(`PostgreSQL not ready after ${maxAttempts} attempts`)
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
}

/**
 * Check container state: 'running', 'stopped', or 'missing'.
 */
function inspectContainerState(
  dockerPath: string,
  name: string
): 'running' | 'stopped' | 'missing' {
  try {
    const out = execSync(`${dockerPath} inspect --format '{{.State.Running}}' ${name}`, {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
    return out === 'true' ? 'running' : 'stopped'
  } catch {
    return 'missing'
  }
}

/**
 * The `sovrium.e2e.run` label of an existing container, for the reuse log line: a job
 * says whose container it adopted. `unlabelled` for one that carries no label.
 */
function inspectOwnerRun(dockerPath: string, name: string): string {
  try {
    const out = execSync(
      `${dockerPath} inspect --format '{{index .Config.Labels "sovrium.e2e.run"}}' ${name}`,
      { stdio: ['ignore', 'pipe', 'ignore'] }
    )
      .toString()
      .trim()
    return out === '' ? 'unlabelled' : out
  } catch {
    return 'unknown'
  }
}

async function waitForMinioReady(port: number, maxAttempts = 60): Promise<void> {
  // A cold MinIO container under shared-VM load routinely needs longer than a few
  // seconds to bind its HTTP port. Wait briefly before the first probe so we don't
  // hammer a container that hasn't started its HTTP server yet, then poll up to
  // maxAttempts × 1s.
  await new Promise((resolve) => setTimeout(resolve, 4000))

  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/minio/health/live`)
      if (res.ok) return
    } catch {
      // Not ready yet
    }
    if (i === maxAttempts - 1) {
      throw new Error(`MinIO not ready after ${maxAttempts} attempts`)
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

async function createTestBucket(port: number): Promise<void> {
  const { S3Client, CreateBucketCommand } = await import('@aws-sdk/client-s3')
  const client = new S3Client({
    endpoint: `http://127.0.0.1:${port}`,
    region: 'us-east-1',
    credentials: { accessKeyId: MINIO_ROOT_USER, secretAccessKey: MINIO_ROOT_PASSWORD },
    forcePathStyle: true,
  })
  try {
    await client.send(new CreateBucketCommand({ Bucket: 'test' }))
  } catch {
    // Bucket may already exist from a previous run
  }
}

async function main() {
  const dockerPath = findDockerPath()

  console.log('=== CI Shared Container Setup ===')

  // 1. Idempotent PostgreSQL container lifecycle (reuse → start → create).
  //    Another run on the same machine may be using this container; never destroy it here.
  const state = inspectContainerState(dockerPath, POSTGRES_CONTAINER)
  if (state === 'running') {
    console.log(
      `Reusing running container: ${POSTGRES_CONTAINER} (owner run ${inspectOwnerRun(dockerPath, POSTGRES_CONTAINER)})`
    )
  } else if (state === 'stopped') {
    console.log(`Starting existing container: ${POSTGRES_CONTAINER}`)
    execSync(`${dockerPath} start ${POSTGRES_CONTAINER}`, { stdio: 'pipe' })
  } else {
    console.log(`Creating new container ${POSTGRES_CONTAINER} on port ${POSTGRES_PORT}...`)
    execSync(
      `${dockerPath} run -d --name ${POSTGRES_CONTAINER} ` +
        OWNER_LABELS +
        `-p ${POSTGRES_PORT}:5432 ` +
        `-e POSTGRES_USER=${POSTGRES_USER} ` +
        `-e POSTGRES_PASSWORD=${POSTGRES_PASSWORD} ` +
        `-e POSTGRES_DB=${POSTGRES_DB} ` +
        `${POSTGRES_IMAGE} ` +
        e2ePostgresCommandArgs().join(' '),
      { stdio: 'pipe' }
    )
  }

  // Use 127.0.0.1, NOT `localhost`. `pg` may resolve `localhost` to ::1 (IPv6) first;
  // Postgres binds 0.0.0.0 (IPv4 only), so on a host that drops IPv6 the dial stalls
  // until connectionTimeoutMillis and the readiness loop burns its full ~90s before
  // failing. The MinIO probes above pin 127.0.0.1 for the same reason.
  const connectionUrl = `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:${POSTGRES_PORT}/${POSTGRES_DB}`

  // 3. Wait for PostgreSQL to be ready
  console.log('Waiting for PostgreSQL to be ready...')
  await waitForPostgres(connectionUrl)
  console.log('PostgreSQL ready')

  // 4. Start Mailpit (reuse existing idempotent function)
  console.log('Starting Mailpit...')
  await startGlobalMailpit()
  console.log('Mailpit ready')

  // 5. Idempotent MinIO container lifecycle (same pattern as PostgreSQL)
  const minioState = inspectContainerState(dockerPath, MINIO_CONTAINER)
  if (minioState === 'running') {
    console.log(
      `Reusing running container: ${MINIO_CONTAINER} (owner run ${inspectOwnerRun(dockerPath, MINIO_CONTAINER)})`
    )
  } else if (minioState === 'stopped') {
    console.log(`Starting existing container: ${MINIO_CONTAINER}`)
    execSync(`${dockerPath} start ${MINIO_CONTAINER}`, { stdio: 'pipe' })
  } else {
    console.log(`Creating new container ${MINIO_CONTAINER} on port ${MINIO_PORT}...`)
    execSync(
      `${dockerPath} run -d --name ${MINIO_CONTAINER} ` +
        OWNER_LABELS +
        `-p ${MINIO_PORT}:9000 ` +
        `-p ${MINIO_CONSOLE_PORT}:9001 ` +
        `-e MINIO_ROOT_USER=${MINIO_ROOT_USER} ` +
        `-e MINIO_ROOT_PASSWORD=${MINIO_ROOT_PASSWORD} ` +
        `${MINIO_IMAGE} ` +
        `server /data --console-address :9001`,
      { stdio: 'pipe' }
    )
  }

  // Wait for MinIO to be ready
  console.log('Waiting for MinIO to be ready...')
  await waitForMinioReady(MINIO_PORT)
  console.log('MinIO ready')

  // Create the default test bucket
  await createTestBucket(MINIO_PORT)
  console.log('MinIO test bucket ready')

  // 6. Create template database with migrations
  console.log('Creating database template with migrations...')
  const templateManager = new DatabaseTemplateManager(connectionUrl)
  await templateManager.createTemplate()
  console.log('Database template ready')

  // 7. Output values for CI job capture
  console.log(`database_url=${connectionUrl}`)
  console.log(`minio_port=${MINIO_PORT}`)
}

main().catch((error) => {
  console.error('Setup failed:', error)
  process.exit(1)
})
