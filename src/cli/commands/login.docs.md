# Sign In to a Sovrium Cloud

> Sign the CLI in with `sovrium login`: one click in the browser it opens (or a short code where no browser can reach this machine), and the CLI keeps an API key of yours on this machine for `sovrium deploy`.

Use when the person asks: "connect to my Sovrium Cloud account", "I'm on a server over SSH, how do I sign in?", "use my company's own Sovrium cloud".

## Operation

You approve the sign-in in a browser where you are already signed in, and the cloud hands the CLI an API key. Your password never reaches the terminal.

```console
$ sovrium login
Opening https://cloud.sovrium.com/device?user_code=WDJBMJHT in your browser…
(request WDJB-MJHT)
Waiting for approval…
Signed in to https://cloud.sovrium.com as Noor Haddad.
```

`Usage: sovrium login [options]`

```bash
sovrium login --device                           # approve a code instead (SSH, a remote machine)
sovrium login --host https://cloud.example.org   # another Sovrium cloud
sovrium login --api-key "$SOVRIUM_API_KEY"       # a key you already have, e.g. in CI
```

- The approval page opens in your browser and is printed too. Approve it, and the browser hands the answer back to the CLI. The `(request …)` line is a reference for an approval page that shows a code.
- Checking, signing out and the stored key: **Check and Sign Out of a Sovrium Cloud** ([login-credentials](/en/docs/login-credentials)).
- The cloud side is a Sovrium app with `auth.apiKeys` and `auth.deviceAuthorization` on; see [Device Authorization](/en/docs/device-authorization).

## With no browser here: `--device`

```console
$ sovrium login --device
To sign in, open https://cloud.sovrium.com/device?user_code=WDJBMJHT
and confirm the code WDJB-MJHT.
Waiting for approval…
```

- Approve the code from any device.
- The CLI picks this mode itself over SSH, with `BROWSER=none`, and, unless `BROWSER` names a command, in a container, in CI or on Linux without a display.
- `BROWSER` names the command that opens a page, with `%s` for the page (else the page is its last argument).

## Constraints

- Sovrium Cloud (`https://cloud.sovrium.com`) is a waiting list: signing in needs an account there, or another Sovrium cloud with `--host`.
- The request is denied, or expires before approval: the command exits `1` and stores nothing. Run it again.
- Your browser cannot reach this machine: use `sovrium login --device`.
- The cloud offers no one-click sign-in: the CLI says so in one line and uses a code.
- `--api-key` with a key the cloud rejects: nothing is written.
- A one-click sign-in listens on `127.0.0.1` only, on a port the system picks, for one `GET /callback`. It stops when the sign-in ends.
- The cloud is reached over `https` only. Plain `http` to a private or loopback address needs `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`, for a cloud on your own network.
- `SOVRIUM_DISABLE_NETWORK=1` refuses the command before any request.

## Prove it live

The last line reads `Signed in to <cloud> as <name>.`, and `sovrium login --status` prints the same cloud.
