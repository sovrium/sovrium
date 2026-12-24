# Call the API from Your Own Front-End

> `sovrium client` writes one TypeScript file that calls your app's records API, typed from your own tables, fields and views, with nothing to install.

Use when the person asks: "connect my React site to the app", "my mobile app should read the tasks", "a script that adds records from outside", "keep the website's data code in sync with my tables".

## Operation

No operation ships for this: the person's AI runs, in the project folder, then copies the file into the React site, mobile app or script and imports it. It uses plain `fetch` and needs no package.

```console
$ sovrium client app.yaml
✓ sovrium-client.ts
$ sovrium client --audience admin --output admin/src/sovrium-client.ts   # a back office
$ sovrium client --audience all                                          # a public site
$ sovrium client --check                                                 # in CI
```

`Usage: sovrium client [config] [--output <file>] [--audience <role|all>] [--check]`

- `--output <file>`: write to this file instead of `sovrium-client.ts` in the current directory, creating its directory when missing.
- `--audience <role or all>`: write only what that role may read, or with `all`, what a visitor who is not signed in may read.
- `--check`: write nothing. Exit 0 when the file is current, 1 when it is missing or the config changed since it was written. Pass the same `--audience` to `--check`.
- How to call the file it writes is in **Typed Client Calls**.

## The audience

- A front-end's source is public, so the file names only what its audience may read.
- The default audience is a signed-in person with `auth.defaultRole` (`member` unless set), or a visitor on an app with no `auth`.

## Credentials

- In a browser, the client sends the session cookie and `url` defaults to the page's address.
- For a front-end on another origin, such as a Vite dev server on `http://localhost:5173`, set `SOVRIUM_CORS_ORIGINS` on the server to that origin.
- On a server, pass an API key. It travels in `x-api-key` and acts with its creator's role:

```ts
const sovrium = createClient({
  url: process.env.SOVRIUM_URL,
  apiKey: process.env.SOVRIUM_API_KEY,
})
```

## Constraints

- The config is checked as `sovrium validate` does; an invalid one writes nothing.
- The file is generated and replaced on every run. Run it again after changing a table, field or view, and run `sovrium client --check` in CI.
- A role the app does not declare for `--audience`: exit 1, names the declared roles, writes nothing. On an app with no `auth`, use `--audience all`.
- `createClient` throws when given an API key in a browser or React Native, before any request. Use the session cookie there.

## Prove it live

`sovrium client app.yaml` prints `✓ sovrium-client.ts`, and `sovrium client --check` then exits 0.
