# Device Authorization

> Sign the `sovrium` CLI in with a short code approved in the browser, and hand it an API key, never a password.

The device flow signs the `sovrium` CLI in without a password. The person approves a short code in a browser where they are signed in, and the CLI receives an API key.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true # required: an approved code is redeemed for an API key
  deviceAuthorization: true
```

Without `deviceAuthorization`, every endpoint below answers `404`. With it but without `apiKeys`, the config is refused.

The CLI starts the flow:

```bash
sovrium login --host https://app.example.com --device
```

## The flow, end to end

| Step | Who               | Request                                                                              | Answer                                                                              |
| ---- | ----------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| 1    | CLI               | `POST /api/auth/device/code` `{ "client_id": "sovrium-cli" }`                        | `device_code`, `user_code`, `verification_uri`, `expires_in` (1800), `interval` (5) |
| 2    | Person, signed in | `GET /api/auth/device?user_code=<code>`                                              | The code's status; the first signed-in reader claims it                             |
| 3    | Person            | `POST /api/auth/device/approve` `{ "userCode": "<code>" }`                           | Approved, or `POST /api/auth/device/deny` to refuse it                              |
| 4    | CLI, polling      | `POST /api/auth/device/api-key` `{ "device_code": "…", "client_id": "sovrium-cli" }` | `{ "key", "keyId", "name" }`, once                                                  |

Your app supplies the page at `verification_uri`. It reads the code, shows it, and calls approve or deny. Only the signed-in person who claimed a code can approve it.

The key carries that person's role, like one they minted themselves (see **API Keys**). Its value appears in that one answer only.

**Tell people to type a code only when they started the sign-in themselves**, on a device in front of them, after checking the address is your app's. A code someone else sent hands that person an API key in their name.

:::details What polling answers before the key

Polling answers `400` with one of these errors:

| `error`                 | Means                                                          |
| ----------------------- | -------------------------------------------------------------- |
| `authorization_pending` | Not approved yet: poll again after `interval` seconds          |
| `slow_down`             | Polled faster than `interval`: wait longer                     |
| `access_denied`         | The person denied the request: start over                      |
| `expired_token`         | The 30 minutes ran out: request a new code                     |
| `invalid_grant`         | Unknown code, already redeemed, or requested by another client |

- `POST /api/auth/device/token` refuses every CLI code without spending it. Redeem through `/device/api-key`.

:::

:::details Limits and refusals

- Only `client_id: "sovrium-cli"` can request a code. Any other answers `400`.
- `GET /api/auth/device` answers 5 lookups per client address per 30 minutes, then `429`.
- `POST /api/auth/device/code` issues 20 codes per client address per rate-limit window, then `429`.
- A code expires 30 minutes after it was requested, approved or not.

:::

## One click: the loopback return

`sovrium login` listens on `127.0.0.1` and names that address when it asks for a code. Once the person decides, the approval page sends the browser back to it: no code to compare. Where no browser can reach the machine, it falls back to the code flow.

| Step | Who               | Request                                                                                                                              | Answer                                                               |
| ---- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| 1    | CLI               | `POST /api/auth/device/code` `{ "client_id": "sovrium-cli", "redirect_uri": "http://127.0.0.1:53682/callback", "device_name": "…" }` | The grant, plus the header `Sovrium-Device-Return: loopback`         |
| 2    | Person, signed in | `GET /api/auth/device?user_code=<code>`                                                                                              | Also `mode` (`loopback` or `code`), `requested_at` and `device_name` |
| 3    | Person            | `POST /api/auth/device/decide` `{ "userCode": "<code>", "decision": "approve" }` (or `"deny"`)                                       | `{ "redirectTo": "http://127.0.0.1:53682/callback?code=…" }`         |
| 4    | Browser           | follows `redirectTo` to the CLI's listener                                                                                           |                                                                      |
| 5    | CLI               | `POST /api/auth/device/api-key` `{ "device_code": "…", "client_id": "sovrium-cli", "code": "…" }`                                    | `{ "key", "keyId", "name" }`, once                                   |

On a `loopback` request, show when and from which machine it came, with a line such as « Only approve if you just ran `sovrium login` on your computer ».

:::details When a loopback request is refused

- `redirect_uri` must be `http://127.0.0.1:<port>/callback` or `http://[::1]:<port>/callback`, port 1024 to 65535. `localhost` and anything else answer `400` `invalid_request`.
- `device_name` is 40 characters at most.
- A server that does not offer the loopback return sends no `Sovrium-Device-Return` header. The client then uses the code flow.
- `/device/decide` needs the session of the person who claimed the code, and decides a loopback request once. Approving puts a single-use code in `redirectTo`, valid two minutes. Denying sends `?error=access_denied`.
- Polling a request approved at `/device/decide` without its code answers `authorization_pending`; a wrong code answers `invalid_grant`. Neither spends it.
- A loopback request approved at the plain `/device/approve` is still redeemed by polling, without a code.

:::

## Related reading

- **API Keys**: what the CLI's key can do, and how to revoke it.
