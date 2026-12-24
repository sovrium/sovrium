# Point a Supabase Front-End at Sovrium

> After a Supabase import, generate a typed client for your own front-end, replace the Supabase calls with it, and allow the front-end's origin on the Sovrium server.

Use when the person asks: "my React app still calls Supabase", "replace supabase-js after the migration", "my front-end gets a CORS error from the new app", "a typed client for my own website".

## Operation

No operation ships for this yet: run `sovrium client` in your front-end project. It writes one typed file that needs no package:

```bash
sovrium client app.yaml --output src/lib/sovrium-client.ts
```

## Replace the Supabase calls

```ts
import { createClient } from './lib/sovrium-client'

const sovrium = createClient({ url: 'https://notes.example.com' })

await sovrium.auth.signIn({ email, password })

const { data, error } = await sovrium.from('notes').list({ sort: 'created_at:desc', limit: 20 })
```

Every call answers `{ data, error }` and never throws on a refused request. **Call the API from Your Own Front-End** covers every call.

## Allow your front-end's origin

When the front-end runs on another origin, name it on the Sovrium server:

```bash
SOVRIUM_CORS_ORIGINS=https://notes.example.com,http://localhost:5173
```

The variable is read at start. **Environment Variables: Other Origins and Retired Hosts** and **Security Hardening** cover it.

## Constraints

- `createClient` refuses an API key wherever `window` exists; the browser signs in with a session cookie. Keep API keys for scripts and server code.
- A record the person may not read answers `404`, like one that does not exist. **Security Model** says why.
- Origins are exact. A wildcard, `*` or a path in `SOVRIUM_CORS_ORIGINS` stops the start, naming the entry.

## Prove it live

Run `sovrium client --check` in CI: it fails when the client is behind the config. In the browser, the front-end signs in and lists its notes with no CORS error in the console.
