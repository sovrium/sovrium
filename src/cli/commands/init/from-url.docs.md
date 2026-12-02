# Forking a Published Config

> Create a project from one YAML or JSON config published over HTTPS: fetched once, checked before a single file is written, and recorded with where it came from.

`--from-url` fetches one config document over HTTPS, checks it, and writes it into a new project. For a whole repository use `--template owner/repo`; for an archive, see **Opening a Bundle**.

```bash
sovrium init ./contact-book --from-url https://example.com/starters/contact-book.yaml
```

The document is fetched once and written byte for byte, comments and key order included. Nothing re-fetches it. The path's extension decides the format, or failing that the `Content-Type` (`application/yaml`, `application/x-yaml`, `text/yaml` or `application/json`). A query string is sent unchanged.

Beside it lands `.sovrium-template.json`, which you commit:

```json
{
  "source": "https://example.com/starters/contact-book.yaml",
  "sha256": "9d950eca6a366fa932ceb930b0a288818cc66921f606decb2f749529148921f7",
  "file": "app.yaml",
  "fetchedAt": "2026-09-22T21:18:36.449Z"
}
```

When the URL carried a signature or token (an `X-Amz-*`, `X-Goog-*` or Azure SAS query, a `token`, `access_token`, `key`, `apikey`, `auth` or `sig` parameter, or credentials before the host), `source` drops those parts and the sidecar adds `"signedSource": true`. Error messages never print a signature either.

## Redirects

Redirects are followed, up to five hops, and `source` records the URL you gave. Each hop must be `https` and must not point at a private, loopback or link-local host, whether written that way or resolved to one.

```console
$ sovrium init ./my-app --from-url https://example.com/starter.yaml
Error: https://example.com/starter.yaml redirected to http://cdn.example.net/starter.yaml, which is not https, so nothing was fetched.
A redirect hop is chosen by the publisher rather than by you, and a cleartext hop hands
the document to whoever is on the path. Ask them for an https address.
```

:::details What `--from-url` refuses

Each refusal exits 1 before a single file is written.

- **A plain `http://` URL**, or a redirect to a non-`https` address. Ask the publisher for an `https` address.
- **A URL ending in `.ts`.** A TypeScript config is a program; copy it by hand after reading it.
- **No `.yaml`, `.yml` or `.json` in the path and no matching `Content-Type`.**
- **A document over 1 MB.** It is abandoned while being read.
- **A config with a remote `$ref`.** Ask for a self-contained document.
- **A config the schema rejects.** The report gives the position and the expected shape, without echoing the document's values.
- **A redirect chain over five hops.**

```console
$ sovrium init ./my-app --from-url http://example.com/app.yaml
Error: --from-url requires an https:// address, and "http://example.com/app.yaml" is not one.
This document becomes your whole application, so it is fetched over TLS or not at all.
```

:::

## Look before you fork: `--inspect`

```console
$ sovrium init --from-url https://example.com/starters/lead-desk.yaml --inspect --json
{"host":"example.com","name":"lead-desk","size":1843,"sha256":"…","verdict":"unverified","containsDemoData":false,"containsCode":[{"automation":"on-new-lead","step":"postToSlack"}],"file":null}
```

`--inspect` runs every check, writes nothing, and prints one JSON object in the shape `--from-bundle --inspect` uses. `host` is where the document finally came from. `containsCode` lists every automation step that runs code. A published document is always `unverified`, has no demo data, and `file` is `null`. A refused document exits 1 with the reason on standard error.

## Pin the bytes: `--expect-sha256`

```bash
sovrium init ./lead-desk --from-url https://example.com/starters/lead-desk.yaml --expect-sha256 9d950eca…
```

Inspect, get approval, then fork pinned to the inspected sha256. If the publisher changed the document in between, the command exits 1 with both hashes and creates nothing.
