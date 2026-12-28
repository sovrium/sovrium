# Device Login Loopback

> The one-click return of `sovrium login`: the approval page sends the browser back to the CLI on this machine, with no code to compare.

Use when the person asks: "sovrium login should finish by itself in the browser", "approve the CLI with one click", "what is the 127.0.0.1 callback?".

## Operation

No operation ships for this yet: turn device authorization on, then run `sovrium login`.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
  deviceAuthorization: true
```

`sovrium login` listens on `127.0.0.1` and names that address when it asks for a code. Once the person decides, the approval page sends the browser back to it. Where no browser can reach the machine, it falls back to the code flow (**Device Authorization**).

1. The CLI: `POST /api/auth/device/code` with `{ "client_id": "sovrium-cli", "redirect_uri": "http://127.0.0.1:53682/callback", "device_name": "…" }` answers the grant, plus the header `Sovrium-Device-Return: loopback`.
2. The person, signed in: `GET /api/auth/device?user_code=<code>` also answers `mode` (`loopback` or `code`), `requested_at` and `device_name`.
3. The person: `POST /api/auth/device/decide` with `{ "userCode": "<code>", "decision": "approve" }` (or `"deny"`, and `"organization": "<id>"` in an app serving several) answers `{ "redirectTo": "http://127.0.0.1:53682/callback?code=…" }`.
4. The browser follows `redirectTo` to the CLI's listener.
5. The CLI: `POST /api/auth/device/api-key` with `{ "device_code": "…", "client_id": "sovrium-cli", "code": "…" }` answers `{ "key", "keyId", "name" }`, once.

Sovrium's own page does steps 2 to 4. It shows when and from which machine the request came, and says to approve only one she just made. A page your app declares at `/device` replaces it, and must do the same.

## Constraints

- `redirect_uri` must be `http://127.0.0.1:<port>/callback` or `http://[::1]:<port>/callback`, port 1024 to 65535. `localhost` and anything else answer `400` `invalid_request`.
- `device_name` is 40 characters at most.
- A server that does not offer the loopback return sends no `Sovrium-Device-Return` header. The client then uses the code flow.
- `/device/decide` needs the session of the person who claimed the code, and decides a loopback request once. Approving puts a single-use code in `redirectTo`, valid two minutes. Denying sends `?error=access_denied`.
- Polling a request approved at `/device/decide` without its code answers `authorization_pending`; a wrong code answers `invalid_grant`. Neither spends it.
- A loopback request approved at the plain `/device/approve` is still redeemed by polling, without a code.

## Prove it live

`sovrium login --host https://app.example.com` opens the browser; approving returns it to `127.0.0.1` and the CLI prints that it is signed in.
