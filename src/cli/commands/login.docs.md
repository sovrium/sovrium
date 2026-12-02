# Sign In to a Sovrium Cloud

> Sign the CLI in with `sovrium login`: one click in the browser it opens (or a short code where no browser can reach this machine), and the CLI keeps an API key of yours on this machine for `sovrium deploy`.

You approve the sign-in in a browser where you are already signed in, and the cloud hands the CLI an API key. Your password never reaches the terminal.

## `sovrium login`

```text
Usage: sovrium login [options]
```

```bash
sovrium login                                    # https://cloud.sovrium.com, one click in the browser
sovrium login --device                           # approve a code instead (SSH, a remote machine)
sovrium login --host https://cloud.example.org   # another Sovrium cloud
sovrium login --api-key "$SOVRIUM_API_KEY"       # a key you already have, e.g. in CI
sovrium login --status                           # who is this machine signed in as?
sovrium login --logout                           # revoke the key and forget it
```

```console
$ sovrium login
Opening https://cloud.sovrium.com/device?user_code=WDJBMJHT in your browser…
(request WDJB-MJHT)
Waiting for approval…
Signed in to https://cloud.sovrium.com as Noor Haddad.
```

The approval page opens in your browser and is printed too. Approve it, and the browser hands the answer back to the CLI. The `(request …)` line is a reference for an approval page that shows a code.

### When there is no browser here: `--device`

```console
$ sovrium login --device
To sign in, open https://cloud.sovrium.com/device?user_code=WDJBMJHT
and confirm the code WDJBMJHT.
Waiting for approval…
Signed in to https://cloud.sovrium.com as Noor Haddad.
```

Approve the code from any device. The CLI picks this mode itself over SSH, with `BROWSER=none`, and, unless `BROWSER` names a command, in a container, in CI or on Linux without a display.

`BROWSER` names the command that opens a page, with `%s` for the page (else the page is its last argument).

:::details When the sign-in stops

- **The request is denied, or expires** before approval. The command exits 1 and stores nothing. Run it again.
- **Your browser cannot reach this machine.** Use `sovrium login --device`.
- **The cloud offers no one-click sign-in.** The CLI says so in one line and uses a code.
- **`--api-key` with a key the cloud rejects.** Nothing is written.

:::

### What it stores

One file, `~/.sovrium/credentials.json`, readable by you alone (`0600`):

```json
{
  "host": "https://cloud.sovrium.com",
  "apiKey": "…",
  "keyId": "KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX",
  "createdAt": "2026-10-08T09:15:00.000Z"
}
```

A machine holds one sign-in; signing in again replaces it. A file other users can read is refused by every command, which prints the `chmod 600` that fixes it.

### Check and sign out

```console
$ sovrium login --status
Signed in to https://cloud.sovrium.com
  Key id   KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX
  Since    2026-10-08
  Key from /home/kofi/.sovrium/credentials.json
```

`--status` makes no network call and never prints the key. It exits 1 when the machine is not signed in. `--logout` revokes the key on the cloud, then deletes the file. If the cloud refuses for another reason than an already revoked key, the file stays so you can retry.

### A key from the environment

`SOVRIUM_API_KEY` takes precedence over the file, so a CI job writes nothing to disk. The key goes only to the cloud in `SOVRIUM_HOST`, or `https://cloud.sovrium.com` when unset. `--status` then prints `Key from SOVRIUM_API_KEY`. `--logout` refuses it: unset the variable instead.

:::details Network rules

- **A one-click sign-in listens on `127.0.0.1`** only, on a port the system picks, for one `GET /callback`. It stops when the sign-in ends.
- **The cloud is reached over `https` only.** Plain `http` to a private or loopback address needs `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`, for a cloud on your own network.
- **`SOVRIUM_DISABLE_NETWORK=1`** refuses the command before any request.

:::

The cloud side is a Sovrium app with `auth.apiKeys` and `auth.deviceAuthorization` on; see [Device Authorization](/en/docs/device-authorization).
