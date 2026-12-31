# Testcontainers - Docker-Based Test Database Isolation

## Overview

**Package**: `@testcontainers/postgresql`
**Version**: ^12.2.3 (`@testcontainers/postgresql`)
**Purpose**: Provides lightweight, disposable PostgreSQL database instances for E2E testing using Docker containers. Ensures complete test isolation with real database behavior without affecting local development databases.

## What Testcontainers Provides

1. **Real Database Testing** - Tests run against actual PostgreSQL (not mocks or in-memory DBs)
2. **Test Isolation** - Each test gets a fresh database copy from a pre-migrated template
3. **Docker-Based** - Automatically manages Docker containers (start/stop/cleanup)
4. **Zero Configuration** - Works with any Docker-compatible runtime (Colima, Docker Desktop, Podman)
5. **Fast Cloning** - Template-based approach: run migrations once, duplicate database per test
6. **Parallel Safe** - Tests can run in parallel with isolated databases
7. **Auto-Cleanup** - Containers and databases are automatically cleaned up after tests
8. **CI/CD Ready** - Works in GitHub Actions and other CI environments

## Why Testcontainers?

### The Problem Without Testcontainers

**Option 1: Shared test database**

- ❌ Tests interfere with each other (race conditions)
- ❌ Cannot run tests in parallel
- ❌ Test failures leave dirty data
- ❌ Hard to reproduce failures

**Option 2: In-memory database (SQLite)**

- ❌ Different SQL dialect than production (PostgreSQL)
- ❌ Missing PostgreSQL-specific features (arrays, JSONB, etc.)
- ❌ Doesn't catch database-specific bugs

**Option 3: Mock database calls**

- ❌ Not testing real database behavior
- ❌ Misses SQL syntax errors
- ❌ Doesn't validate migrations

### The Solution: Testcontainers + Template Pattern

✅ **Real PostgreSQL** - Same database as production
✅ **Isolated** - Each test gets fresh database from template
✅ **Fast** - Migrations run once, then duplicate database (10-50ms per test)
✅ **Parallel** - Tests run concurrently without conflicts
✅ **Reliable** - Auto-cleanup prevents leftover containers/data

## Architecture

### Template-Based Database Pattern

```
Global Setup (Once per test run)
├── Start PostgreSQL container (pgvector/pgvector:pg16)
├── Create template database with all migrations
└── Store connection URL in process.env

Test Fixture (Per test)
├── Duplicate template database → a name unique to this call
├── Start server with DATABASE_URL pointing to test database
├── Run test against isolated database
└── Cleanup: Drop test database + stop server

Global Teardown (Once per test run)
└── Drop the run's databases, stop PostgreSQL container
```

### Why Template Pattern?

**Without template** (naive approach):

- Each test: Start container → Run migrations → Test → Stop container
- 20 tests × 5 seconds = 100 seconds

**With template** (current approach):

- Global setup: Start container → Run migrations (once) = 5 seconds
- Each test: Duplicate database → Test = 50ms
- 20 tests × 0.05 seconds + 5 seconds = 6 seconds

**Result**: 16x faster test execution

## Integration Architecture

### File Structure

```
specs/
├── global-setup.ts                    # Starts the services once, returns the teardown
├── fixtures.ts                        # The `test` export: startServerWithSchema, executeQuery, …
├── ci/setup-shared-containers.ts      # The same services as named containers, for a CI job
└── fixtures/
    ├── database.ts                    # DatabaseTemplateManager, the SQLite manager
    ├── server.ts                      # Server boot, getTemplateManager
    ├── email.ts, storage.ts           # Mailpit and MinIO containers
    └── docker.ts                      # Docker runtime detection, Colima install and start
```

### Global Setup (specs/global-setup.ts)

Runs once before all tests:

1. `ensureDockerRunning()`: installs or starts a Docker runtime if none answers.
2. On Colima, points `DOCKER_HOST` at its real socket and sets
   `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE`.
3. Starts Mailpit, MinIO and the in-process servers (AI mock, webhook receiver, mock server).
4. Starts PostgreSQL from `pgvector/pgvector:pg16` with the settings of `E2E_POSTGRES_SETTINGS`, and
   publishes its URL as `TEST_DATABASE_CONTAINER_URL`.
5. `DatabaseTemplateManager.createTemplate()`: one template database with every migration applied.
6. Returns the teardown, which drops this run's databases, then stops what the run started.

With `E2E_SHARED_CONTAINERS=true` and `TEST_DATABASE_CONTAINER_URL` set, steps 1 to 5 start no
container: the run uses the services the environment names.

### Test Fixture (specs/fixtures.ts)

`startServerWithSchema` clones the template into a database of the test's own
(`duplicateTemplate(generateTestDatabaseName(testInfo))`), boots a server on it, and points the page
at that server. The fixture stops the server and drops the database when the test ends; a spec has
nothing to clean up. `executeQuery` clones the database itself when it is called before any boot.

## Docker Runtime Compatibility

### Supported Runtimes

| Runtime        | Platform | Auto-Install | Status                               |
| -------------- | -------- | ------------ | ------------------------------------ |
| **Colima**     | macOS    | ✅ Yes       | ✅ Recommended (lightweight, free)   |
| Docker Desktop | All      | ❌ No        | ✅ Supported (if already installed)  |
| Docker Engine  | Linux    | ❌ No        | ✅ Supported                         |
| Podman         | All      | ❌ No        | ⚠️ Experimental (may require config) |

### Colima Integration (macOS)

**Why Colima?**

- Free and open source (vs Docker Desktop licensing)
- Lightweight (uses minimal resources)
- Zero configuration required
- Auto-installed by specs/fixtures/docker.ts

**Auto-Installation Flow**:

```bash
# specs/fixtures/docker.ts automatically:
1. Detects if Docker is running
2. If not found on macOS: Installs Colima via Homebrew
3. Starts Colima with PostgreSQL-compatible config
4. Configures Testcontainers socket paths
```

**Manual Colima Setup** (optional):

```bash
# Install Colima (macOS)
brew install colima

# Start Colima
colima start

# Verify
docker ps
```

## Usage in Tests

### Test with Direct SQL Queries

```typescript
import { test, expect } from '@/specs/fixtures'

test('stores the task', async ({ startServerWithSchema, executeQuery, page }) => {
  await startServerWithSchema({
    name: 'test-app',
    tables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  })

  await page.request.post('/api/tables/tasks/records', { data: { fields: { title: 'Call Ines' } } })

  const { rows } = await executeQuery('SELECT * FROM tasks WHERE title = $1', ['Call Ines'])
  expect(rows).toHaveLength(1)
})
```

### Test on SQLite

`databaseEngine: 'sqlite'` boots the server on a private SQLite file instead of a PostgreSQL clone,
and routes `executeQuery` to it. `useDatabase: false` does the same with a new file: it never meant
"no database", since a Sovrium server always has one.

## Configuration

### PostgreSQL Image

`pgvector/pgvector:pg16`: PostgreSQL 16 with the `vector` extension, which the migrations need for
the AI embeddings table; a plain `postgres` image fails at `createTemplate()`. The oldest version
served is 15 (`docs/infrastructure/database/drizzle.md`).
`SOVRIUM_E2E_POSTGRES_IMAGE` swaps the image for one local run (one carrying PostGIS, say). CI's
shared container does not read it.

### Container Reuse

A local run starts its own PostgreSQL container and stops it at the end. Mailpit and MinIO are
shared by the local runs of a machine: a run attaches to the one already up, and each test isolates
itself by address and by bucket. MinIO stays up between runs.

### Environment Variables

```bash
# Connection URL (set by global-setup.ts, or by you with E2E_SHARED_CONTAINERS=true)
TEST_DATABASE_CONTAINER_URL=postgresql://test:test@localhost:12345/test

# Docker configuration (auto-configured for Colima)
DOCKER_HOST=unix://$HOME/.colima/docker.sock
TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock

# Testcontainers debug logging
DEBUG=testcontainers*
```

### PostgreSQL client tools (`pg_dump`, `psql`) are not on the host

The client tools live inside the database container; the E2E runners' PATH carries
neither, and none is installed for E2E. This is deliberate, and it bounds what the
`sovrium backup` / `sovrium restore` specs (`specs/cli/commands/backup-restore.spec.ts`)
can prove:

| Criterion                                              | How it runs                                                                                                                                                                                    | What it proves                                                                                                                                      | What it does not                                                                                                                                                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup` without `pg_dump`                             | The real binary, PATH without `pg_dump`                                                                                                                                                        | The refusal names the tool and writes nothing                                                                                                       | A real `pg_dump` archive                                                                                                                                                                                               |
| `restore --force` over a populated PostgreSQL database | The real binary, PATH pointing at a Bun **`psql` stand-in** that replays stdin into the real container database, in one transaction under `--single-transaction`, exiting 3 on the first error | The replace script (`REPLACE_APP_OBJECTS_SQL`), the transaction rollback on failure, and the refusal without `--force`, all against real PostgreSQL | The real `psql` binary: its argument parsing, `COPY … FROM stdin` blocks and backslash meta-commands, which real `pg_dump` output carries and the stand-in does not parse (the crafted dumps write rows with `INSERT`) |

So the real-tool round trip (`pg_dump` → archive → `psql`) is untested end to end. Closing it
means putting the PostgreSQL client tools on the CI machines and adding one criterion that runs the real
tools, at the client-tool major matching the container's server major. Until then the gap is
known and accepted: the engine's own logic around the tools is covered, the tools are not.

## Performance Optimization

### Current Performance

| Operation             | Time        | Notes                               |
| --------------------- | ----------- | ----------------------------------- |
| Container startup     | 1-2 seconds | Once per test run (global setup)    |
| Template creation     | 2-3 seconds | Run all migrations once             |
| Database duplication  | 30-50ms     | Fast PostgreSQL template clone      |
| Test database cleanup | 10-20ms     | Drop database (non-blocking)        |
| Container shutdown    | 500ms       | Once per test run (global teardown) |

### Optimization Strategies

**1. Template Pattern (Current)**
✅ Migrations run once, not per test
✅ Fast database cloning (30-50ms)

**2. Parallel Test Execution**

```bash
# Run 4 tests concurrently (4 isolated databases)
bun test:e2e -- <spec file> --workers 4
```

## Troubleshooting

### Common Issues

**Issue: Container fails to start**

```
Error: Failed to start PostgreSQL container
```

**Causes & Fixes**:

1. **Docker not running**

   ```bash
   # macOS (Colima)
   colima status
   colima start

   # Linux/Windows
   systemctl status docker
   sudo systemctl start docker
   ```

2. **Port conflict** (port 5432 already in use)
   - Testcontainers uses random ports by default
   - Check if manual port mapping is causing conflict

3. **Insufficient resources**
   ```bash
   # macOS (Colima) - increase resources
   colima stop
   colima start --cpu 4 --memory 8
   ```

**Issue: Colima socket not found**

```
Error: DOCKER_HOST points to non-existent socket
```

**Fix**:

```bash
# Verify Colima is running
colima status

# Check socket exists
ls -la ~/.colima/docker.sock

# Restart Colima
colima stop && colima start
```

**Issue: Tests hang during database creation**

```
Test timeout waiting for database duplication
```

**Causes & Fixes**:

1. **Connection pool exhaustion** - Too many parallel tests

   ```bash
   # Reduce workers
   bun test:e2e -- <spec file> --workers 2
   ```

2. **Migrations failing** - Check template creation logs
   ```bash
   # Enable debug logging
   DEBUG=testcontainers* bun test:e2e -- <spec file>
   ```

**Issue: Container not cleaned up**

```
Multiple PostgreSQL containers running after tests
```

**Fix**:

```bash
# List all containers
docker ps -a | grep postgres

# Manual cleanup
docker stop $(docker ps -q --filter ancestor=pgvector/pgvector:pg16)
docker rm $(docker ps -a -q --filter ancestor=pgvector/pgvector:pg16)
```

**Prevention**: Ensure global teardown runs properly (check Playwright config)

**Issue: a spec is red on the Linux runner and green on macOS**

Reproduce it in the image Playwright publishes for the version pinned in `package.json`,
`mcr.microsoft.com/playwright:v<version>-noble`, instead of pushing guesses. The harness does not
need Docker inside that container: when `E2E_SHARED_CONTAINERS=true` and
`TEST_DATABASE_CONTAINER_URL` are both set, `specs/global-setup.ts` starts no container and uses the
services the environment names.

1. Copy the tree in (a bind mount brings macOS `node_modules` with it), install Bun at the pinned
   version, then `bun install`.
2. Provide what `specs/ci/setup-shared-containers.ts` provides in CI: PostgreSQL with pgvector (user,
   password and database `test`), Mailpit on the ports `specs/fixtures/email.ts` expects, and MinIO
   with its `test` bucket.
3. Create the template database, `new DatabaseTemplateManager(url).createTemplate()`, as that script
   does.
4. Run the one spec:

   ```bash
   CI=true E2E_SHARED_CONTAINERS=true \
     TEST_DATABASE_CONTAINER_URL=postgresql://test:test@localhost:<port>/test \
     MINIO_PORT=<port> \
     bun test:e2e -- <spec file> --grep <ID>
   ```

The variables, the shared-container branch and the services come from the harness code. The
container steps around them are a recipe no gate runs, so expect to adjust an install command.

### Debug Mode

**Enable Testcontainers logging**:

```bash
DEBUG=testcontainers* bun test:e2e -- <spec file>
```

**Enable Playwright debug mode**:

```bash
bun test:e2e -- <spec file> --debug
```

**Inspect running containers**:

```bash
docker ps
docker logs <container-id>
docker exec -it <container-id> psql -U test -d test
```

## Best Practices

### ✅ Do

- **Use template pattern** - Duplicate databases, don't run migrations per test
- **Enable parallel execution** - Tests are isolated, safe to run concurrently
- **Clean up after tests** - Use fixtures to ensure cleanup (automatic with current setup)
- **Test with real PostgreSQL** - Don't use SQLite or mocks for integration tests
- **Check Docker is running** - Use `ensureDockerRunning()` utility
- **Use specific PostgreSQL version** - Match production version (currently 16)

### ❌ Don't

- **Don't share databases** - Each test must have isolated database
- **Don't run migrations per test** - Use template pattern instead (16x faster)
- **Don't forget cleanup** - Always use fixtures (current setup handles this)
- **Don't hardcode connection strings** - Use `process.env.TEST_DATABASE_CONTAINER_URL`
- **Don't use Docker Desktop licensing** - Prefer Colima on macOS (free, lightweight)
- **Don't commit container IDs** - Containers are ephemeral

## CI/CD Integration

A CI job starts the services once as named containers (`specs/ci/setup-shared-containers.ts`), then
runs with `E2E_SHARED_CONTAINERS=true`, so `specs/global-setup.ts` attaches to them instead of
starting its own. The workflows are described in
[workflows.md](../cicd/workflows.md).

## Related Documentation

- **Playwright E2E Testing**: `@docs/infrastructure/testing/playwright.md`
- **Database Migrations**: `@docs/infrastructure/database/drizzle.md`
- **Bun Test (Unit Tests)**: `@docs/infrastructure/testing/bun-test.md`
- **Docker Setup**: `@docs/infrastructure/runtime/docker.md` (if exists)

## External Resources

- [Testcontainers Documentation](https://testcontainers.com/)
- [Testcontainers Node](https://node.testcontainers.org/)
- [PostgreSQL Testcontainer](https://node.testcontainers.org/modules/postgresql/)
- [Colima (Docker for macOS)](https://github.com/abiosoft/colima)
- [Playwright Global Setup](https://playwright.dev/docs/test-global-setup-teardown)

## Version History

| Date       | Version | Change                                                       |
| ---------- | ------- | ------------------------------------------------------------ |
| 2025-01-25 | 11.8.1  | Initial integration with template pattern and Colima support |
