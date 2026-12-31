# Security Hardening

> Every app gets hardened headers, CSRF checks, rate limits and `404` answers for what a caller may not see, in the server itself, with or without a proxy. What a new app opens by default.

Use when the person asks: "is my app secure to put online?", "what do I need to set before going public?", "can strangers sign up?", "can someone guess another client's link?".

## Operation

No operation ships for the variables: set them in a `.env` beside the config, or in the host's environment, then restart. Who may see or change a table is `set_access` (`{ entity: Clients, can: see, who: signed-in }`).

## Config

```bash
BASE_URL=https://crm.example.com   # the address people type: turns on CSRF checks and Secure cookies
TRUSTED_PROXY_HOPS=1               # one reverse proxy in front of the server
```

## Defaults for a new app

A config that says nothing about access opens nothing. Each default is one line to change:

- **Sign-up is closed.** People join by invitation or are created by an administrator, unless the config says `allowSignUp: true`. See **Registration Control**.
- **Password accounts confirm their address when the app also offers OAuth or SSO**, so nobody can hold an address a provider later signs into. `requireEmailVerification: false` on the strategy turns it off.
- **An app with no `auth` block serves only what a table opens with `all`**, one operation at a time, on every door: API, pages, search, AI chat, feeds, static export, MCP. Anything else answers `404`. There, an operation kept to `authenticated` or to roles is open to nobody, a field whose `read` is one of those is served to nobody, and a page names it only in a form or a button its author wrote to fill it in. A write-only field is never returned. The operator console mounted into such an app uses the host app's sign-in.
- **A public bucket takes uploads from administrators only**, unless it declares `permissions.upload`.

## 404, not 403

- A caller who may not see a record, an admin page or anything else protected gets `404 Not Found`, so they cannot tell it exists. Access is checked before anything else runs.
- Admin routes check the session before validating parameters, so an anonymous caller learns nothing about their shape.
- Record ids count up and can be guessed. A link such as `/rate?ticket=42` lets anyone try `43`, so protect what one person should see with a permission, never with an id in the URL.

## Content from records and requests

A value someone typed is shown as text, never run:

- Rich text is cleaned on every road that writes a record, and again on every read of the records API.
- `email` and `url` formats are checked on every write. A `url` field holds an absolute `http` or `https` address, and a record value placed in `href`, `src` or `action` is dropped when it is not a web address or a path on the app.
- Route and query values, invitation details and other records' values are shown as text inside HTML. Page values never go into a script or a style.

## Related pages

**Security Headers**, **CSRF and Local Servers**, **Cross-Origin Front-Ends**, **Account and API Key Safeguards**, **Upload and Mail Safeguards**, **Security Event Streaming**, **Secrets, Backups and Updates**, **Rate Limits**, **Outbound Requests**.

## Prove it live

Signed in as someone a permission excludes, a request for that record answers `404`, the same answer as for a record id that does not exist.
