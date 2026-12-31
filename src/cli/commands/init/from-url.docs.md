# Forking a Published Config

> Create a project from one YAML or JSON config published over HTTPS: fetched once, checked before a single file is written, and recorded with where it came from.

Use when the person asks: "start my app from this link someone shared", "copy the contact-book starter from their website", "is this published config safe to use?".

## Operation

```bash
sovrium init ./contact-book --from-url https://example.com/starters/contact-book.yaml
```

For a whole repository use `--template owner/repo`; for an archive, see **Opening a Bundle**.

- The document is fetched once and written byte for byte, comments and key order included. Nothing re-fetches it.
- The path's extension decides the format, or failing that the `Content-Type` (`application/yaml`, `application/x-yaml`, `text/yaml` or `application/json`). A query string is sent unchanged.
- Beside it lands `.sovrium-template.json`, which you commit:

```json
{
  "source": "https://example.com/starters/contact-book.yaml",
  "sha256": "9d950eca6a366fa932ceb930b0a288818cc66921f606decb2f749529148921f7",
  "file": "app.yaml",
  "fetchedAt": "2026-09-22T21:18:36.449Z"
}
```

- When the URL carried a signature or token (an `X-Amz-*`, `X-Goog-*` or Azure SAS query, a `token`, `access_token`, `key`, `apikey`, `auth` or `sig` parameter, or credentials before the host), `source` drops those parts and the sidecar adds `"signedSource": true`. Error messages never print a signature either.
- Redirects are followed, up to five hops, and `source` records the URL you gave. Each hop must be `https` and must not point at a private, loopback or link-local host, whether written that way or resolved to one.

- A config someone else wrote is their work: read it before you start it (**Project Commands**).

## Look first, then pin the bytes

```bash
sovrium init --from-url https://example.com/starters/lead-desk.yaml --inspect --json
sovrium init ./lead-desk --from-url https://example.com/starters/lead-desk.yaml --expect-sha256 9d950eca…
```

- `--inspect` runs every check, writes nothing, and prints one JSON object in the shape `--from-bundle --inspect` uses: `host` (where the document finally came from), `name`, `size`, `sha256`, `verdict`, `containsDemoData`, `containsCode` (every automation step that runs code, as `{"automation":"on-new-lead","step":"postToSlack"}`) and `file`. A published document is always `unverified`, has no demo data, and `file` is `null`. A refused document exits `1` with the reason on standard error.
- Inspect, get approval, then fork with `--expect-sha256` set to the inspected sha256. If the publisher changed the document in between, the command exits `1` with both hashes and creates nothing.

## Constraints

Each refusal exits `1` before a single file is written.

- A plain `http://` URL: `Error: --from-url requires an https:// address, and "http://example.com/app.yaml" is not one.` Ask the publisher for an `https` address.
- `--from-url` or `--expect-sha256` with no value: `Error: --from-url was given no address, so nothing was written.` Give the value: a variable was often not set.
- A redirect to a non-`https` address: `Error: https://example.com/starter.yaml redirected to http://cdn.example.net/starter.yaml, which is not https, so nothing was fetched.`
- A redirect chain over five hops.
- A URL ending in `.ts`: a TypeScript config is a program; copy it by hand after reading it.
- No `.yaml`, `.yml` or `.json` in the path and no matching `Content-Type`.
- A document over 1 MB: it is abandoned while being read.
- A config with a remote `$ref`: ask for a self-contained document.
- A config the schema rejects: the report gives the position and the expected shape, without echoing the document's values.

## Prove it live

`./contact-book/app.yaml` and `.sovrium-template.json` exist, the sidecar's `sha256` matches the inspected one, and `sovrium validate` in that folder passes.
