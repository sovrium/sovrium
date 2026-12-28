# Upgrade to 0.51: server, sign-in and templates

> What Sovrium 0.51 changes in how the server listens, behind a proxy, in sign-in links and codes, in `sovrium init` and `sovrium dev`, with no config refused.

Use when the person asks: "since 0.51 my server is not reachable", "my password-reset link stopped working after the update", "sovrium dev refuses to start", "the airtable template is gone", "my script now does a dry run".

## Operation

No operation ships for this yet: set the environment variables below on the server. Moving to 0.52 or later, read **Upgrade from 0.51: what can stop the start** as well.

```bash
SOVRIUM_BIND_HOST=0.0.0.0 sovrium start app.yaml   # replaces HOSTNAME=0.0.0.0
```

## Upgrading from 0.50 to 0.51: listening and proxies

- `HOSTNAME` is no longer read as the address the server listens on; set `SOVRIUM_BIND_HOST` instead. A deployment that still binds with `HOSTNAME=0.0.0.0` and no `SOVRIUM_BIND_HOST` binds `localhost` after the upgrade, and the boot prints one line naming `SOVRIUM_BIND_HOST=0.0.0.0`. The official image already sets `SOVRIUM_BIND_HOST`.
- The engine the desktop app starts now listens on loopback only.
- A records list request over its documented limits (more than 100 filter conditions or 10 sort fields, a `q` past 500 characters, among others) now answers `400` naming the limit, where it was accepted before.
- A deployment behind a proxy (`TRUSTED_PROXY_HOPS` above 0) with no `BASE_URL` now behaves strictly: cookies are Secure and cross-site requests are refused. If your proxy serves plain HTTP to browsers, serve HTTPS or set `SOVRIUM_ALLOW_INSECURE=1`.

Behind a proxy, `X-Forwarded-Host` and `X-Forwarded-Proto` are now read by `TRUSTED_PROXY_HOPS`, from the right, like `X-Forwarded-For`. A proxy that sets either header to a single value changes nothing, at any count.

A list of entries changes in two cases. Set `BASE_URL` and neither applies:

- **Two proxies both append to `X-Forwarded-Host`** (Apache `mod_proxy` does) **and the count is `1`**: the host is now the inner proxy's entry, and browser sign-ins and signed-in writes can be refused `403` when that entry is not the public name. Set the count to `2`.
- **A list of two or more entries is shorter than the count**: it is ignored, and the instance uses the `Host` header over `http`; browser sign-ins and signed-in writes can be refused `403` when that `Host` is not the public name. Set the count to the number of proxies that append to these headers.

An origin is now compared by its scheme as well as its host. On an instance served over https, a request from a page on the http form of the same host is refused `403`, the sign-in included, unless `SOVRIUM_ALLOW_INSECURE=1` is set. List an extra origin in `SOVRIUM_CORS_ORIGINS` with the scheme its pages use.

A CDN in front of an instance with no `BASE_URL` stops caching its pages, hosted forms and feed: they are now sent `private`, because their links name the host each request came in on. Declare `BASE_URL` to let the CDN cache them again.

A bulk update or bulk delete now takes at most 100 records, where 0.50 took any number. A person who selects more than 100 rows in a page's table and runs a bulk action sees the rows return as they were and an error toast, "Maximum 100 records per batch", or the action's own `onError` toast when it has one. A client posting more than 100 ids to `bulk-update` or `bulk-delete` gets `400`. No record changes in either case: select or send 100 at a time.

## Upgrading from 0.50 to 0.51: templates, init and dev

- The tool templates are now named `<tool>-alternative`: `sovrium init my-app --template airtable-alternative`. Until a later release, `--template airtable` and the other former names, and their old `sovrium/<name>-template` addresses, still scaffold it, with a notice naming the new one. `sovrium templates` lists them.
- A new project made with `sovrium init` and no template now starts with email-and-password sign-in, with sign-up closed. The first `sovrium start` prints a one-time token in its startup banner (also in the container's logs) to create the first administrator within an hour; `sovrium admin create` makes one at any time, and `sovrium dev` prints a development account. Projects made before are unchanged.
- `sovrium dev` now refuses to serve an app people sign in to with the published development password wherever other machines can reach it: bound to an address other than `localhost`, `127.0.0.1` or `::1` (`SOVRIUM_BIND_HOST`), on a Unix socket (`SOVRIUM_LISTEN_UNIX`), behind a declared proxy (`TRUSTED_PROXY_HOPS` of 1 or more), or at a `BASE_URL` other machines use. It exits before creating anything and names the variable; set `SOVRIUM_DEV_PASSWORD` to a password of your own, or unset that variable.
- `--check`, `--dry-run`, `--help` and `--version` now count with any value. `sovrium migrate --check=true` used to apply the migration; now it only checks. A script that wrote `--dry-run=false` to act now gets a dry run: leave the flag out.

## Upgrading from 0.50 to 0.51: one-time sign-in values

0.51 stores the one-time values it mails or keeps for a sign-in hashed, so a copy of the database holds none that works. What a person notices once:

- A password-reset link, a sign-in link or an emailed code sent before the upgrade no longer works. She asks for a new one.
- A sign-in waiting for its second step starts again, and a device marked as trusted at the second step asks for the code once more.
- Invitations and account-deletion links sent before the upgrade keep working, and so do address-verification links.

An invitation's link, sent or resent, now opens on `BASE_URL`, or, when none is set, on the address the server is listening on. With no `BASE_URL`, invitations mailed by these instances now carry a link nobody else can open:

- **Behind a proxy.** The link names the server's own address, which people outside cannot reach.
- **Listening on every address** (`SOVRIUM_BIND_HOST=0.0.0.0`, the Docker image's setting). The link names `0.0.0.0`.
- **On a Unix socket** (`SOVRIUM_LISTEN_UNIX`). The link names `http://localhost`.

Set `BASE_URL` to the public address before you upgrade.

## Prove it live

After the restart, the boot line names the address the server listens on, and `curl -I https://<your domain>/` answers from it.
