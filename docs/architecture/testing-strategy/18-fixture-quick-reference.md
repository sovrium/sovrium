# Fixture Quick Reference for TDD Pipeline

## Overview

This guide provides a fast-lookup reference for all available test fixtures in Sovrium's E2E test infrastructure. Designed for the TDD automation pipeline and agent-driven development, it maps common test scenarios to the correct fixtures and patterns.

## Infrastructure Architecture

Global setup (`specs/global-setup.ts`) starts the following services before any test runs:

```
┌──────────────────────────────────────────────────────────┐
│  Global Setup (specs/global-setup.ts)                     │
│                                                           │
│  Containers                                               │
│  ┌────────────┐  ┌─────────┐  ┌───────┐                  │
│  │ PostgreSQL │  │ Mailpit │  │ MinIO │                  │
│  └────────────┘  └─────────┘  └───────┘                  │
│                                                           │
│  In-process servers                                       │
│  ┌─────────┐  ┌──────────────────┐  ┌─────────────┐      │
│  │ AI mock │  │ Webhook receiver │  │ Mock server │      │
│  └─────────┘  └──────────────────┘  └─────────────┘      │
└──────────────────────────────────────────────────────────┘
```

Ports are assigned by the operating system, so never write one in a spec: read it from the
fixture. `buildServerEnv` (`specs/fixtures/server.ts`) gives each server its environment:
`DATABASE_URL` (a database cloned for the test), the `SMTP_*` variables of Mailpit, and, unless the
boot passes `useStorage: false` or `useAi: false`, the `STORAGE_*` and `AI_*` variables of this
test's own bucket and AI mock. The boot's `env` option is laid over all of them.

## Server Boot Mode (`serverMode`, `mode`, `reuseIfSame`, `serverRuntime`)

Which mode a given spec should use is decided by the matrix in
[09 — Test Execution Strategies](./09-test-execution-strategies.md#server-mode-matrix-canonical-home);
the decision record is [ADR-047](../decisions/047-e2e-architecture-in-process-binary-and-gated-ci.md).
This section is the knob reference.

| Knob                 | Where                                                            | Values                                     | What it does                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ---------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serverMode`         | `test.use({ serverMode })`, per file                             | `'spawn'` (fixture default), `'inprocess'` | spawn: a child Sovrium per boot. in-process: the server is built inside the Playwright worker through the real `ServerFactory` + `PageRenderer` seam, the `src/` graph paid once per worker. New files use `'inprocess'`                                                                                                                |
| `mode`               | `startServerWithSchema(schema, { mode })`, per call              | `'spawn'`, `'inprocess'`                   | boots THIS call in the other mode; the outgoing server of either kind is stopped once the new one is up                                                                                                                                                                                                                                 |
| `reuseIfSame`        | `startServerWithSchema(schema, { reuseIfSame: true })`, per call | `true` / `false` (default)                 | returns the running server when this call would boot an identical one (same serialised schema, options, mode and runtime, server still up). Opt-in only; throws beside `freshDatabase` or `stopPreviousFirst`. Never when the restart is under test. A `server-reuse` annotation records the outcome (`specs/fixtures/server-reuse.ts`) |
| `serverRuntime`      | `test.use({ serverRuntime })`, per file                          | `'auto'` (default), `'source'`             | what runs a SPAWNED Sovrium: `'auto'` is the binary when `SOVRIUM_E2E_BINARY` names a fresh one, else source; `'source'` pins source (sqlite-vec, a `src/` path in a stack, `bun --watch`)                                                                                                                                              |
| `SOVRIUM_E2E_BINARY` | environment, set by CI (`./sovrium`) and the release preflight   | a binary path                              | every spawned boot and CLI helper runs the compiled binary. Verified fresh once by `specs/global-setup.ts` against its build stamp; a stale binary stops the run, never a fallback. No effect on in-process files                                                                                                                       |
| `E2E_DATABASE`       | environment, set by hand for one targeted run                    | `postgres`, `sqlite`                       | the database a spec gets when it names none (default PostgreSQL). Each server started prints the database it got. Refused on a sweep ([`e2e-scope.md`](../e2e-scope.md))                                                                                                                                                                |

Measured on 2026-10-17 (boot to listen, p50, upper bound under load): spawned from source
0.83 s, spawned from the binary 0.20 s, in-process about 0.1 s.

```ts
test.use({ serverMode: 'inprocess' })

// one step needs server stdout
await startServerWithSchema(config, { mode: 'spawn' })

// a later step boots the same config again, and the restart is not the subject
await startServerWithSchema(config, { reuseIfSame: true })
```

Spec bodies do not change — `startServerWithSchema` dispatches internally.

**In-process requires a Bun runner.** `src/` imports Bun built-ins that Node's ESM loader cannot
resolve. Under Node the fixture **throws at setup naming ADR-028** rather than falling back to
spawn — a silent fallback would leave the suite green while the mode did nothing.

**One database engine per in-process worker.** The repositories resolve their tables once at
module load, so the first engine a worker boots stays bound for the worker's life; a second one
is refused with that explanation (`specs/fixtures/inprocess-engine-binding.ts`). A file that
boots SQLite stays on spawn, or boots that call with `mode: 'spawn'`.

**A CLI child beside an in-process server starts from `childBaseEnv()`**
(`specs/fixtures/inprocess-env.ts`): the worker's env with every live in-process overlay
reverted (lock dir, `DATABASE_URL`, the step's `env`), the caller's `env` on top. Every CLI
helper and every spawned boot uses it, so a sibling CLI no longer adopts the in-process server's
lock file and refuses as "Server already running".

**Env latched into module state does not follow a per-step `env` in-process** (AI, office and
storage providers, `ECO_*`, `MCP_*`, CORS, `TRUSTED_PROXY_HOPS`, the private-network switches):
the graph is loaded once per worker. Such a step boots with `mode: 'spawn'`.

**Isolation in a reused worker.** Before every boot the fixture resets `getDb()`'s memo
(`resetDbCache`), the page cache, the CSS cache, the cache of downloaded files and image variants
(`clearTransformCache`) and every rate limiter. It snapshots/restores `process.env` around each test
so a spec's custom `env` cannot leak forward. The environment itself comes from `buildServerEnv`,
shared with the spawned path so the two cannot drift — `SOVRIUM_CSS_FILE` in particular, without
which every boot recompiles Tailwind. The guard is `specs/infrastructure/in-process-server-mode.spec.ts`.

## Fixture Reference Table

| Fixture                                                                | Import                           | Purpose                                                                                     | Location                            |
| ---------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------- |
| `startServerWithSchema`                                                | `specs/fixtures`                 | Start Sovrium with a given app schema                                                       | `specs/fixtures.ts`                 |
| `executeQuery`                                                         | `specs/fixtures`                 | Run raw SQL against the test's database                                                     | `specs/fixtures.ts`                 |
| `signUp`, `signIn`, `signOut`                                          | `specs/fixtures`                 | The session flows, on the page's own cookie jar                                             | `specs/fixtures.ts`                 |
| `createAuthenticatedUser`, `…Admin`, `…Member`, `…Viewer`, `…Engineer` | `specs/fixtures`                 | Create an account in that role and sign it in                                               | `specs/fixtures.ts`                 |
| `mailpit` (`MailpitHelper`)                                            | `specs/fixtures`                 | Read captured emails, scoped to the test                                                    | `specs/fixtures/email.ts`           |
| `ai` (`AiTestHelper`)                                                  | `specs/fixtures`                 | Seeded AI completions/embeddings, scoped to the test                                        | `specs/fixtures/ai.ts`              |
| `storage` (`StorageTestHelper`)                                        | `specs/fixtures`                 | A MinIO bucket of the test's own, seeded and asserted on                                    | `specs/fixtures/storage.ts`         |
| `webhook` (`WebhookTestHelper`)                                        | `specs/fixtures`                 | A receiver for outgoing webhook deliveries                                                  | `specs/fixtures/webhook.ts`         |
| `sftpDouble`                                                           | `specs/fixtures`                 | In-process SFTP server (ssh2 `Server`)                                                      | `specs/fixtures/sftp-double.ts`     |
| `ftpDouble`                                                            | `specs/fixtures`                 | In-process FTP / explicit-FTPS server                                                       | `specs/fixtures/ftp-double.ts`      |
| `startFakeLlmServer`                                                   | `specs/fixtures/fake-llm-server` | Scripted model for an agent loop (OpenAI and Ollama native wires), malformed turns included | `specs/fixtures/fake-llm-server.ts` |

**`executeQuery` announces its writes on PostgreSQL.** A running server keeps some read answers
until a table's write generation moves (the read-set cache,
[read-set-caching.md](../patterns/read-set-caching.md); on). A write made by the
test process is one the server did not make, so after a call that may have written the fixture
sends the signed `all` notice on `sovrium_writes`, as `sovrium seed` does, and returns once a
second connection has received it (`specs/fixtures/sql-write-notice.ts`). A call that provably
only reads sends nothing; neither does a database no server has listened on yet; SQLite needs
no notice and never reaches that code. A spec whose subject is a write nobody announced passes a
third argument: `executeQuery(sql, params, { announce: false })`. A spec that opens its own `pg`
client is outside the fixture and announces nothing.

**`startPeerServer` starts a second server beside the first.** A spec that has booted its app with
`startServerWithSchema` asks for one more process of the same deployment, on the same PostgreSQL
database, when it needs it:

```typescript
await startServerWithSchema(app, { mode: 'spawn', env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
// … seed, sign in, measure the server alone …
const peer = await startPeerServer() // same app, DATABASE_URL, encryption key and boot env
const asInes = await peer.requestAs(page) // the session of `page`, on the peer
expect((await asInes.get('/board')).status()).toBe(200)
await peer.stop() // by PID; the first server keeps running
```

| What                       | Contract                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The process                | always a spawned child, from source or from the compiled binary by the rule of every spawned server; port 0, its own PID, lock directory and data directory                                    |
| What it shares             | the current server's app (harness auth policy included), its `DATABASE_URL`, the suite's encryption key, and the first boot's `env` minus `PEER_ENV_NOT_INHERITED`; `options.env` is laid over |
| `peer.request`             | a request context whose `baseURL` is the peer: no cookie, no redirect followed                                                                                                                 |
| `peer.requestAs(page)`     | the same, carrying the cookies `page` (or a browser context) holds at that moment; both servers honour one session                                                                             |
| `peer.stop()` / `.crash()` | SIGTERM then the real exit, throwing if it had to be killed, or SIGKILL at once; by PID, idempotent                                                                                            |
| Teardown                   | every peer still running is stopped before the first server stops and before the database is dropped, on a pass, a failure or a boot that threw; its output is attached when the test failed   |
| Refused                    | before any server was started, beside a SQLite server, with a `DATABASE_URL` in `options.env` (`peerServerRefusal`, unit-tested in `specs/fixtures/peer-server-core.test.ts`)                  |

It never runs `adminBootstrap` (that is the first boot's), and both processes arm their schedulers.
While two servers share a database neither answers from memory, and each starts again only once it
has heard no other for its trust window: a spec that measures this waits with a retried assertion,
never a sleep. Self-test: `specs/fixtures/self-test/peer-server.spec.ts`.

**Servers and databases in the harness.** Every test gets a database of its own
(`generateTestDatabaseName` is unique per call), so servers of two tests never share one and never
hear each other. Inside one test a replacement server boots before the outgoing one stops, unless
the call passes `stopPreviousFirst` or `freshDatabase` moved it to another database; on the same
database the two overlap for the length of that boot, and the replacement answers from memory only
once the outgoing one has been stopped for its trust window. An in-process replacement also
retires the worker's database client under the outgoing in-process server, which then logs one
`Connection closed` for its presence word and one for its write-listener heartbeat before it is
stopped. Those two lines are the trace of the overlap; stopping a server ends both loops.

Full types: `specs/fixtures/types.ts`

Two fixtures live outside that module, each behind its own `test` export, because each costs more
than a normal boot: `startProcessGroup` (`specs/fixtures/process-group.ts`, N engine processes
booted together over one PostgreSQL database of their own) and `startReloadableServer` (`specs/fixtures/config-reload.ts`, a server
started from a config file with the watcher on). When to reach for them, and when not:
[21 — Multi-Process and Reload Fixtures](./21-multi-process-and-reload-fixtures.md).

## Quick Patterns: "To test X, use Y"

### Server & Schema

```typescript
test('lists tasks', async ({ startServerWithSchema, page }) => {
  await startServerWithSchema({
    name: 'test-app',
    tables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  })
  await page.goto('/') // relative URLs resolve to the server just started
})
```

`startServerWithSchema` resolves to a `StartedServer` (`url`, `databaseUrl`, `dataDir`, `pid`), needed
only to hand the same installation to a CLI verb. There is no cleanup to call: the fixture stops the
server and drops its database when the test ends. `page` and `page.request` already carry the
server's base URL, so a spec writes paths, never hosts.

### Authentication

```typescript
test('a member reads her tasks', async ({
  startServerWithSchema,
  createAuthenticatedMember,
  page,
}) => {
  await startServerWithSchema(appWithAuth)

  // Signs up, signs in, and leaves the session in the page's cookie jar
  const { user } = await createAuthenticatedMember({ email: 'ines@example.com' })

  const response = await page.request.get('/api/tables/tasks/records')
  expect(response.status()).toBe(200)
})
```

Every argument is optional: an omitted email, name or password is generated. The session lives in
the page's cookies, so call the API through `page.request`, never with a `Cookie` header built by
hand. Creating a second account replaces the session of the first: go back with `signIn`.

### Database Assertions

```typescript
// Verify database state directly
const { rows } = await executeQuery(`SELECT * FROM public.tasks WHERE id = $1`, [recordId])
expect(rows).toHaveLength(1)
expect(rows[0].name).toBe('Expected Name')
```

`executeQuery` resolves to `{ rows, rowCount }`, never to an array, so `result[0]` and
`expect(result).toHaveLength(1)` both miss. When exactly one row comes back its columns are also
spread on top (`result.name`), a shorthand that disappears the day the query returns two rows:
assert on `rows`.

### Email Verification

```typescript
test('sends the reset link', async ({ startServerWithSchema, signUp, mailpit, page }) => {
  await startServerWithSchema(appWithAuth)
  const email = mailpit.email('ines') // an address only this test reads
  await signUp({ email, password: 'TestPassword123!', name: 'Ines' })

  await page.request.post('/api/auth/request-password-reset', { data: { email } })

  const message = await mailpit.waitForEmail(
    (m) => m.To.some((to) => to.Address === email) && m.Subject.includes('eset')
  )
  expect(extractTokenFromUrl(message.HTML, 'token')).not.toBeNull()
})
```

`waitForEmail` polls and returns the whole message (`Subject`, `Text`, `HTML`);
`extractTokenFromUrl` and its siblings are exported by `specs/fixtures/email.ts`. One Mailpit serves
every worker, so isolation is by address: use `mailpit.email()`, and never empty the inbox from a
spec, which deletes the messages of the tests running beside it.

### AI Interactions

```typescript
test('...', async ({ ai, request, startServerWithSchema }) => {
  // The server calls the AI mock, tagged with this test's id
  await startServerWithSchema(schema, { env: ai.getEnv() })

  // Seed the answer given when the last message contains the pattern (any case)
  await ai.seedResponse('summarize', 'This is a summary of the record.')

  // ...trigger the AI feature through the app...

  // Verify the model was called (polls: a computed field calls it after the write answers)
  const requests = await ai.waitForChatRequest({ minCount: 1 })
  expect(requests).toHaveLength(1)
})
```

Take `ai` from the test arguments rather than constructing an `AiTestHelper`: seeds and recorded
requests are scoped to a test id, and a helper you build yourself does not carry the id the server
was started with. `ai.getChatRequests()` reads the requests without waiting, for a call that has
already answered.

### An AI agent loop (scripted model, malformed answers)

`AiTestHelper` answers ONE completion by prompt match. A loop that calls the model several times
(the desktop builder, `bun run eval:models`) needs answers by TURN, and needs the model to fail the
way weak models fail. `startFakeLlmServer` plays an ordered script on an ephemeral loopback port,
records every request (the `Authorization` header only as present or absent), estimates token
usage, and answers `500` once the script runs out. Its self-test is
`specs/fixtures/fake-llm-server.test.ts`.

```typescript
const llm = await startFakeLlmServer({
  script: [
    { kind: 'tool_calls', calls: [{ name: 'studio_config_read', arguments: {} }] },
    { kind: 'malformed', fault: 'arguments-not-json' }, // also: unknown-tool, missing-call-id,
    // tool-call-in-content, empty-choices, body-not-json, http-429, http-500
    { kind: 'text', content: 'Done.' },
  ],
})
// point the loop at llm.baseUrl (ends in /v1); assert llm.requests(), llm.exhausted()
await llm.close()
```

#### The same script on Ollama's native wire

The desktop builder reaches a local model through Ollama's native `POST /api/chat`, because the
OpenAI-compatible `/v1` cannot set the context size. The same server answers it from the same
script: point the client at `llm.ollamaUrl` (no `/v1`). The shapes, observed on Ollama 0.40.24 and
compared byte for byte in `specs/fixtures/fake-llm-ollama.test.ts`, are documented in
`specs/fixtures/fake-llm-ollama.ts`.

| Wire behaviour                        | How the fake does it                                                                                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Streaming                             | On by default (`stream` absent means NDJSON); text a word per line, tool calls in one line with `arguments` as an OBJECT, then a `done: true` line         |
| A call to a tool that was not offered | `unknown-tool` is not a call here: HTTP 500 `{"error":"tool '<name>' not found"}`, before any line, as the daemon refuses it                               |
| Native-only faults                    | `model-not-found` (404, a model not pulled yet), `unknown-argument`, `stream-error-line` (an `{"error":…}` line mid-stream, no `done` line)                |
| A slow or dying model                 | `pacing: { chunkDelayMs }` on a `text` or `tool_calls` turn; `pacing: { abortAfterChunks }` drops the connection (both wires)                              |
| What the client sent                  | `llm.requests()[i]`: `wire`, `numCtx`, `think`, `temperature`, `options`, `keepAlive`, `toolNames`, `tools`, `clientAborted` (the client hung up)          |
| Guided install                        | `GET /api/version`, `GET /api/tags`, `POST /api/show` (context length in `model_info`), `POST /api/pull` (progress stream); `ollama: { installed, pulls }` |

```typescript
const llm = await startFakeLlmServer({
  script: [
    { kind: 'tool_calls', calls: [{ name: 'config_read', arguments: { path: 'app.yaml' } }] },
    { kind: 'malformed', fault: 'unknown-tool', call: { name: 'delete_table', arguments: {} } },
    { kind: 'text', content: 'Done.', pacing: { chunkDelayMs: 50 } },
  ],
  ollama: { installed: [], pulls: { 'nope:1b': { kind: 'not-found' } } }, // a fresh install
})
// OLLAMA_BASE_URL = llm.ollamaUrl; turn 2 answers 500 {"error":"tool 'delete_table' not found"}
expect(llm.requests()[0]?.numCtx).toBe(16384)
expect(llm.requests()[0]?.think).toBe(false)
await llm.close()
```

### A child that speaks JSON lines (the builder, the engine's keyed channel)

The desktop shell drives two children by JSON lines on their stdio: the builder (`sovrium assist`)
and the engine. `startJsonLinesChild(args, { env, maxLineBytes, command? })`
(`specs/fixtures/json-lines-child.ts`) spawns one with the spec's env plus `PATH` and `HOME` only,
and reads its stdout frame by frame, by `type`; `driveJsonLines(child, { maxLineBytes })` attaches
to a child something else spawned. Lines are cut by the computer fixture's splitter, so a frame
split across pipe chunks arrives whole and an oversize line is dropped whole. Waits are settled by
the frame or by their own timer, never by polling. `loopbackBaseUrl(port)` and
`assertLoopbackUrl(url)` (from `json-lines-core`) keep a URL handed to a child on loopback. Self-test:
`specs/fixtures/self-test/json-lines-child.spec.ts`; pure half unit-tested by
`specs/fixtures/json-lines-core.test.ts`.

```typescript
const builder = await startJsonLinesChild(['assist', '--apps', appsFile, '--app', appId], {
  env: { SOVRIUM_INSTALL_METHOD: 'desktop', OLLAMA_BASE_URL: llm.ollamaUrl },
  maxLineBytes: 262_144, // the builder channel's limit; the engine's is 65,536
})
builder.send({ v: 1, k: key, type: 'hello', locale: 'en', transcriptDir })
await builder.waitFor('ready')
const mark = builder.count()
builder.send({ v: 1, k: key, type: 'send', id: 'u1', text: 'Add a phone to customers' })
const confirm = await builder.waitFor('confirm', { after: mark })
expect(builder.frames('say').length).toBeGreaterThan(0)
expect(await builder.closeStdin()).toBe(0)
```

### File Storage

```typescript
test('serves an uploaded file', async ({ startServerWithSchema, storage, page }) => {
  await startServerWithSchema(appWithBucket)

  await page.request.post('/api/buckets/documents/files', {
    multipart: { file: { name: 'test.pdf', mimeType: 'application/pdf', buffer: fileBuffer } },
  })

  const [stored] = await storage.listFiles()
  const { content, mimeType } = await storage.getFile(stored!.key)
  expect(mimeType).toBe('application/pdf')
  expect(content.byteLength).toBe(fileBuffer.byteLength)
})
```

Each test gets a bucket of its own, created before it and swept after it. `uploadFile`,
`assertFileExists`, `assertFileNotExists` and `deleteFile` complete the helper.

### Microphone Capture

The `chromium` project in `playwright.config.ts` launches with a **fake
microphone**: `--use-fake-device-for-media-stream` replaces every capture device,
`--use-fake-ui-for-media-stream` accepts the permission prompt, and
`--use-file-for-fake-audio-capture` feeds the input from
`specs/fixtures/audio/reunion-lundi.wav` (2.5 s of 16 kHz mono PCM, regenerated by
`bun run specs/fixtures/audio.ts`). A spec needs no setup at all — the page's own
`getUserMedia({ audio: true })` resolves, and `MediaRecorder` with
`audio/webm;codecs=opus` produces a non-empty blob.

Three things to know. The permission is granted by the launch flag, not by
`test.use({ permissions: ['microphone'] })`, which is **ignored** here because
`specs/fixtures.ts` overrides the `context` fixture; the same override means
`navigator.permissions.query({ name: 'microphone' })` still reads `prompt`, so assert
on the capture, never on that state. The file **loops** — Chromium 148 no longer
honours the old `%noloop` suffix — so a recording longer than 2.5 s wraps rather
than falling silent. And the default `getUserMedia` constraints run noise
suppression, which attenuates the fixture's steady tone within about two seconds:
disable `noiseSuppression`/`autoGainControl` if a spec measures the signal itself.

### Webhook Delivery

```typescript
test('delivers the event', async ({ startServerWithSchema, webhook, page }) => {
  // The receiver's URL goes into the app config: a table webhook, or an automation's HTTP step
  await startServerWithSchema(appWithWebhook(webhook.getEndpointUrl()))

  await page.request.post('/api/tables/tasks/records', { data: { fields: { title: 'New task' } } })

  const delivery = await webhook.waitForWebhook() // polls; takes an optional predicate
  expect(delivery.body).toMatchObject({ event: 'record.create' })
  expect(webhook.verifySignature(delivery, 'my-secret')).toBe(true) // when the config signs
})
```

### File Transfer (SFTP, FTP, FTPS)

Two fixtures start a server per call inside the Playwright worker, on
`127.0.0.1` with port 0, and stop every one they started when the test ends.
Each account has an in-memory tree (64 MiB per file unless `maxFileBytes`
says otherwise); every session is recorded with its account, auth method and
operations in order; `failNext(kind, { op, afterBytes, stallMs })` arms a
one-shot failure. The full list of commands, hooks and recorded fields is the
JSDoc at the top of each file.

```typescript
test('uploads the export over SFTP', async ({ startServerWithSchema, sftpDouble }) => {
  const sftp = await sftpDouble({
    accounts: [{ username: 'ops', password: 'pw', publicKey: true }],
  })
  // sftp.host, sftp.port, sftp.hostKeyFingerprint ('SHA256:…'), sftp.clientKey.privateKey
  await startServerWithSchema(app /* a step pointed at the double */)
  sftp.failNext('drop-mid-transfer', { op: 'upload', afterBytes: 1024 }) // optional
  // … trigger the automation …
  await expect.poll(() => sftp.readText('ops', '/exports/today.csv')).toContain('id,name')
})

test('requires FTPS', async ({ startServerWithSchema, ftpDouble }) => {
  const ftp = await ftpDouble({ tls: 'required' }) // 'off' proves a step refuses clear text
  // ftp.host, ftp.port, ftp.certificatePem, ftp.certificateFingerprint256
  await startServerWithSchema(app)
  // … trigger …
  expect(ftp.operations().at(-1)).toMatchObject({ op: 'upload', dataSecure: true, result: 'ok' })
})
```

**Two start modes, on both doubles** (both default off, so existing specs see
no change):

| Option                 | What the double does                                                                                                                                                                                                                      | What it lets a spec show                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `silent: true`         | Accepts TCP and never speaks: no SSH banner, no FTP `220`, no reply to anything until `stop()`. Each connection is still recorded in `sessions`, with no account.                                                                         | A step that times out on a server that hangs before speaking |
| `renameReplaces: true` | A rename onto an existing FILE replaces it, as rename(2)-based servers do (vsftpd, proftpd, some SFTP servers). By default the target is refused (`550 File exists` on FTP, `FAILURE` on SFTP). A directory target is refused either way. | What a step does when the server would overwrite             |

```typescript
const sftp = await sftpDouble({ silent: true })
// … trigger the step, then:
expect(sftp.sessions).toHaveLength(1) // the step reached the server and waited
const ftp = await ftpDouble({ renameReplaces: true })
```

**Reaching a double from the server under test.** The harness sets
`SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` for every server it starts
(`specs/global-setup.ts`), which is how the automation specs reach their HTTP
doubles, so nothing more is needed. A spec that keeps the outbound guard on
blanks that variable and passes `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS:
double.allowListEntry` (the FTP double's entry lists its control port and its
one passive data port).

**Known client behaviour.** ssh2's `Client` never calls back an SFTP transfer
whose connection died; it emits `close`. An engine step must treat that close
as the failure, and a spec observes the drop through the run's outcome, not a
client callback.

## Per-Test Isolation Patterns

### Test ID Prefix

Every test should generate a unique prefix to avoid collisions with parallel tests:

```typescript
test('creates record', async ({ request }) => {
  const testId = crypto.randomUUID().slice(0, 8)
  const email = `user-${testId}@example.com`
  const tableName = `tasks-${testId}`
  // ...
})
```

### Database Cloning

Each test gets a database of its own, cloned from the migrated template at its first boot or first
`executeQuery` and dropped when it ends. Inside one test, restarting the server keeps the database
unless the call passes `freshDatabase`.

### Mailpit Isolation

One Mailpit serves every worker. Isolation is by address: `mailpit.email('name')` gives one that
belongs to this test, and `getEmails()` / `waitForEmail()` read only those. Never call
`clearEmails()` from a spec: it empties the inbox of every test running at that moment.

## Combining Fixtures

A scenario takes the fixtures it needs as test arguments:

```typescript
test('a new task is stored and announced', async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  webhook,
  executeQuery,
  page,
}) => {
  await startServerWithSchema(appWithWebhook(webhook.getEndpointUrl()))
  await createAuthenticatedAdmin()

  const created = await page.request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Call the supplier' } },
  })
  expect(created.status()).toBe(201)

  await webhook.waitForWebhook()
  const { rows } = await executeQuery('SELECT * FROM tasks WHERE title = $1', ['Call the supplier'])
  expect(rows).toHaveLength(1)
})
```

## References

- Fixture Types: `specs/fixtures/types.ts`
- Global Setup: `specs/global-setup.ts`
- Auth Fixtures: `specs/fixtures/auth.ts`
- Server Fixtures: `specs/fixtures/server.ts`
- Database Fixtures: `specs/fixtures/database.ts`
- Mailpit Fixtures: `specs/fixtures/email.ts`
- AI Fixtures: `specs/fixtures/ai.ts`
- Storage Fixtures: `specs/fixtures/storage.ts`
- Webhook Fixtures: `specs/fixtures/webhook.ts`
- Testing Strategy: @docs/architecture/testing-strategy/02-overview.md
- Playwright Best Practices: @docs/architecture/testing-strategy/08-playwright-best-practices.md
- Authentication Testing: @docs/architecture/testing-strategy/15-authentication-testing-strategy.md
