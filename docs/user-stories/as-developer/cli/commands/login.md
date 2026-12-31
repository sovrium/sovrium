# `sovrium login` — Sign the CLI In to a Sovrium Cloud

> **Feature Area**: CLI - Operations
> **Command**: `sovrium login [--host <url>] [--device] [--api-key <key>] [--status] [--logout]` (`--open` is accepted and changes nothing)
> **Source**: `src/cli/commands/login.ts`, the loopback sign-in `src/cli/commands/login-loopback.ts`, the browser launcher `src/cli/runtime/browser-launch.ts`, shared sign-in file and transport `src/cli/commands/cloud-session.ts`, help `src/cli/runtime/cloud-help.ts`
> **Wire contracts**: `deviceCodeRequestSchema`, `deviceCodeResponseSchema`, `deviceApiKeyRequestSchema`, `deviceApiKeyResponseSchema`, `deviceApiKeyErrorSchema`, `DEVICE_RETURN_HEADER` in `src/domain/models/api/auth/auth.ts`
> **E2E Specs**: `specs/cli/commands/login.spec.ts` (stub cloud: `specs/cli/commands/fixtures/cloud-intake.ts`; `BROWSER` stub and older-cloud proxy: `specs/cli/commands/fixtures/cloud-cli.ts`)
> **Decision**: DEC-336, DEC-490 (one-click loopback sign-in)
> **Status**: `[x]` Complete. `sovrium deploy` signs its calls with the key this command stores

---

## US-CLI-COMMANDS-LOGIN: Sign the CLI in once, in the browser, and keep an API key on this machine

**As a** developer who deploys to a Sovrium Cloud from a laptop,
**I want to** run `sovrium login`, click once in the browser it opens — or approve a short code when no browser can reach this machine — and have the CLI keep an API key of mine,
**so that** `sovrium deploy` can act as me without my password ever reaching the terminal and without a session token the platform does not accept.

### Behavior

By default `sovrium login` signs in with one click (see « One-click sign-in » below). The code flow described first is what `--device` runs, and what every fallback runs.

`sovrium login` drives the device flow of the host's `auth.deviceAuthorization` (`US-AUTH-DEVICE-AUTHORIZATION`):

1. `POST <host>/api/auth/device/code` with `{ client_id: 'sovrium-cli' }`, without a session.
2. Prints the `user_code` and the page to approve it on (`verification_uri_complete`, else `verification_uri`). The browser opens the page by itself when this machine has one (see « How the mode is chosen »).
3. Polls `POST <host>/api/auth/device/api-key` with `{ device_code, client_id }`: every `interval` seconds, five seconds more after a `slow_down`, still waiting on `authorization_pending`. `expired_token`, `access_denied` and `invalid_grant` end the command with exit `1` and write nothing.
4. Writes `~/.sovrium/credentials.json` as `{ host, apiKey, keyId, createdAt }`, owner read/write only (`0600`, asserted after the write), then prints `Signed in to <host> as <name>.` — the name read back with the new key from `GET <host>/api/auth/get-session`.

| Flag              | Does                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--host <url>`    | The cloud to sign in to; `https://cloud.sovrium.com` by default. `https` only — plain `http` is accepted for a private or loopback host under `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` |
| `--api-key <key>` | Skips the device flow: the key is checked with one call to `GET <host>/api/auth/get-session` (its `session.id` is the key id) and stored if the host accepts it                  |
| `--open`          | Accepted, changes nothing — the browser opens by default                                                                                                                         |
| `--status`        | Prints the stored host, key id and sign-in date, with no network call; never prints the key                                                                                      |
| `--logout`        | Revokes the key on the host (`POST <host>/api/auth/api-key/delete`) and deletes the file                                                                                         |

- **One sign-in per machine.** The file holds one host; signing in again replaces it.
- **The key never reaches the screen** after it is stored: `--status` prints its id.
- **A credentials file others can read is refused** by every command that reads it, with the `chmod 600` that fixes it.
- **`SOVRIUM_DISABLE_NETWORK=1`** refuses before any request.
- `--status` and `--logout` are flags rather than `login status` / `login logout` sub-verbs: one verb, no new vocabulary.

### One-click sign-in

With the loopback return, the browser hands the result back to a listener on this machine's own `127.0.0.1`, so a link sent by somebody else can only sign in the machine its reader is sitting at. The code flow is for the machines where no browser can reach this one.

#### How the mode is chosen

In this order, the first that applies:

1. `--api-key <key>` — the key is pasted, as above.
2. `--device` — the code flow.
3. The code flow, automatically, when this machine has no browser that can reach it:
   - an SSH session (`SSH_CONNECTION`, `SSH_CLIENT` or `SSH_TTY` set) — always, even with `BROWSER` set: the person's browser is on the other end of the connection;
   - `BROWSER=none`;
   - when `BROWSER` names no command: Linux with neither `DISPLAY` nor `WAYLAND_DISPLAY`, a container (`/.dockerenv`, `/run/.containerenv`, `KUBERNETES_SERVICE_HOST`), or `CI` set.
     A variable set to the empty string counts as unset. **Having no TTY does not force the code flow**: a script run from a desktop session still has a browser.
4. Otherwise, the loopback sign-in.

A `BROWSER` naming a command is a statement that a browser exists, so it overrides the display, container and CI heuristics (never SSH). It is honoured as the convention reads it: the command runs with the page as its last argument, or with `%s` replaced by the page.

#### The loopback sign-in

1. Start a listener on `127.0.0.1`, on a port the system picks. If that fails, use the code flow.
2. `POST <host>/api/auth/device/code` with `{ client_id: 'sovrium-cli', redirect_uri: 'http://127.0.0.1:<port>/callback', device_name: <this machine's host name, 40 characters at most> }`.
3. If the answer lacks the `Sovrium-Device-Return: loopback` header, the cloud predates the loopback return (it dropped the unknown field silently): print one line saying so, close the listener, and continue with the code flow on the code just issued.
4. Open the approval page (`verification_uri_complete`) in the browser, and always print it too, so it can be opened by hand. Print one quiet line, `(request WDJB-MJHT)`, the user code in two halves — for an approval page older than the loopback return, which still shows a code — and never ask to confirm it.
5. The listener serves `GET /callback` and nothing else: any other path or method answers `404`. A callback with `?code=` redeems `POST /api/auth/device/api-key` with `{ device_code, client_id, code }`; with `?error=access_denied` the sign-in is denied. Either way the browser receives a static page — "Signed in — return to your terminal." or "Sign-in denied — you can close this tab." — sent with `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
6. Meanwhile the command keeps polling `/device/api-key` WITHOUT the code, every `interval` seconds, so a denial, an expiry and an approval made on an older page (the compatibility case, which redeems by polling) all end the wait.
7. A code that expires ends the command with exit `1`, nothing stored, and names the way out: `sovrium login --device`, for a browser that cannot reach this machine.

The stored file, its permissions, the closing `Signed in to <host> as <name>.` line and every refusal above are the same.

#### The code flow

`--device` (and every automatic fallback) is the code flow above: the browser opens the approval page by itself when this machine has one (an explicit `BROWSER` command, or a desktop session; never over SSH and never with `BROWSER=none`), and the request carries no `redirect_uri`.

#### A key from the environment

`SOVRIUM_API_KEY` (and `SOVRIUM_HOST`, the cloud it belongs to, `https://cloud.sovrium.com` by default) takes precedence over `~/.sovrium/credentials.json` for every command that signs a call — the CI case, where no file is written. `sovrium login --status` names where the key in use came from (the variable, or the file) without a network call and never prints the key. `sovrium login --logout` refuses a key that came from the variable — revoking it would break whatever set it — names the variable to unset, and touches neither the host nor the file. The precedence itself lives in `src/cli/commands/cloud-session.ts`.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                         | Status |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LOGIN-001          | `sovrium login` prints a code, keeps polling until the code is approved in the browser, stores an API key owner-only and names the signed-in user                                 | ✅     |
| CLI-LOGIN-002          | `sovrium login --api-key` stores a key the host accepts, and refuses one it rejects without writing anything                                                                      | ✅     |
| CLI-LOGIN-003          | `sovrium login --status` prints the host, key id and sign-in date without any network call and never prints the key; with no sign-in it says how to sign in                       | ✅     |
| CLI-LOGIN-004          | `sovrium login --logout` revokes the key on the host and deletes the stored sign-in                                                                                               | ✅     |
| CLI-LOGIN-005          | With `SOVRIUM_DISABLE_NETWORK=1`, `sovrium login` is refused before any request reaches the host                                                                                  | ✅     |
| CLI-LOGIN-006          | A code denied in the browser ends `sovrium login` with exit 1, and nothing is stored                                                                                              | ✅     |
| CLI-LOGIN-007          | A code that expires before approval ends `sovrium login` with exit 1, and nothing is stored                                                                                       | ✅     |
| CLI-LOGIN-008          | A stored sign-in other users can read is refused, with the command that fixes it                                                                                                  | ✅     |
| CLI-LOGIN-009          | A plain `http` host on the public internet is refused before any request: the key would travel in clear                                                                           | ✅     |
| CLI-LOGIN-010          | `sovrium login` opens the browser, and one approval there returns to a listener on 127.0.0.1 and signs the CLI in, with no code to confirm                                        | ✅     |
| CLI-LOGIN-011          | Against a cloud that predates the loopback return, `sovrium login` says so in one line and signs in with a code instead                                                           | ✅     |
| CLI-LOGIN-012          | `sovrium login --device` signs in with a code, opens the approval page by itself, and asks the cloud for no return address; `--open` is accepted and changes nothing              | ✅     |
| CLI-LOGIN-013          | Over SSH, `sovrium login` signs in with a code and launches no browser, even with one named in `BROWSER`                                                                          | ✅     |
| CLI-LOGIN-014          | A one-click sign-in denied in the browser ends with exit 1 and nothing stored, and one whose code expires names `sovrium login --device`                                          | ✅     |
| CLI-LOGIN-015          | The one-click listener answers on 127.0.0.1 only, and only `GET /callback`: any other path or method answers 404                                                                  | ✅     |
| CLI-LOGIN-016          | A key in `SOVRIUM_API_KEY` takes precedence over the stored sign-in: `--status` names the variable as its source, and `--logout` refuses it without revoking or deleting anything | ✅     |
| CLI-LOGIN-017          | The code to confirm is printed in two halves (`WDJB-MJHT`), as the approval page shows it; the link keeps it whole                                                                | ✅     |
| CLI-LOGIN-REGRESSION   | A developer signs the CLI in, checks it, and signs out, and every refusal holds                                                                                                   | ✅     |
| CLI-LOGIN-REGRESSION-2 | A key in `SOVRIUM_API_KEY` wins over the stored sign-in, and `--logout` refuses it                                                                                                | ✅     |

### Implementation References

- Home directory: `homedir()` (`node:os`), as `src/cli/commands/update.ts` resolves `~/.sovrium/`; the specs point `HOME` at a temporary directory.
- Owner-only write: the `writeKeyFile` pattern of `src/cli/commands/secret.ts` (`mode: 0o600`, then `chmodSync`, because `mode` is masked by the umask).
- Network: `validateOutboundUrl` (`src/infrastructure/egress/`), `withFetchStallTimeout` with redirects never followed (a redirect would carry the key elsewhere), `SOVRIUM_DISABLE_NETWORK` as `init --from-url` reads it, and the `http`-only-for-a-private-host rule of `init --from-url` — all in `src/cli/commands/cloud-session.ts`. The approval link is printed on the origin the CLI reached, with the path and code the cloud named.
- Host side: `auth.deviceAuthorization` + `auth.apiKeys` (`US-AUTH-DEVICE-AUTHORIZATION`); an `x-api-key` request to `GET /api/auth/get-session` answers `{ user, session }` with `session.id` the key id.
- One-click sign-in — **mode choice and the launcher**: `src/cli/runtime/browser-launch.ts` — the headless signals above, `BROWSER` parsing (`none`, `%s`, last argument) and the platform opener (`open`, `cmd /c start`, `xdg-open`).
- **The listener and the return**: `src/cli/commands/login-loopback.ts` — `Bun.serve({ hostname: '127.0.0.1', port: 0 })`, the `/callback` handler, the code-carrying redemption, and the polling without the code that `login.ts`'s `redeem` does.
- **Flags**: `--device` in `src/cli/runtime/flag-vocabulary.ts` and `src/cli/runtime/cloud-help.ts`; `--open` kept as an accepted no-op.
- **Host side**: the loopback return of `US-AUTH-DEVICE-AUTHORIZATION` (`docs/user-stories/as-developer/authentication/device-authorization.md`).
- **The environment key**: `src/cli/commands/cloud-session.ts`; CLI-LOGIN-016 pins only what `login` prints and refuses.
