# Privacy by Default

> What a Sovrium app stores about visitors and signed-in users before you change anything: cookie-free analytics, no cookie for opening a page or a form, the cookies set when a person signs in, sends a form or uses certain features, and no timed purge of soft-deleted rows.

Use when the person asks: "do I need a cookie banner", "what cookies does my app set", "what does the analytics tracker record", "are deleted rows purged automatically".

## Operation

No operation ships for this yet: edit the config below to change the analytics profile.

## The analytics profile

```yaml
analytics:
  profile: audience-only # the default
```

## Constraints on analytics

- The tracker sets no cookie, stores nothing in the browser, and respects Do Not Track and Global Privacy Control.
- `audience-only` (the default) records paths without query strings, the referring host, device, browser, system, language and a visitor id rotated daily.
- `full` adds page titles, full referrers, UTM values, screen size and per-visitor ids. Whether you need visitor consent is yours to assess: see **Set up analytics and visitor consent**.

## Constraints on cookies

- A signed-in user carries two strictly necessary cookies, so neither needs consent. A visitor who never signs in carries neither.
- The session cookie is `HttpOnly` and lasts as long as the session (see **Sessions**).
- The session mark, `sovrium-session-mark` (`__Host-sovrium-session-mark` over HTTPS), holds a one-way digest of the session so a cached page is never shown to the wrong session. It names nobody and is cleared with the session.
- Opening a public page or a form sets no cookie. Sending one of the app's forms while signed out does, and so does pressing a button that runs an automation: `sovrium_visitor_key`, a random id the server makes, so that a retry from the same browser counts once. It is `HttpOnly`, sent only to `/api`, and ends with the browser session.

## Constraints on feature cookies

An app that uses these features sets more, each when a person uses the feature:

- Forms: `sovrium_form_draft` (a form in steps, 30 minutes), `sovrium_answered_<form>` (`oneResponsePer: browser`, a year), `sovrium_form_flash` (a message for the next page, a minute).
- Access: `sovrium_unlock_…` (a shared password, seven days), `sovrium_signing` (opening a signing link), `__Host-sovrium-preview` (opening a preview link).
- Display: `sovrium_language` (a language choice, a year), `sidebar_state` (a folded sidebar, a week), `sovrium_low_data` (leaving the low-data page, six months).
- Chat: `sovrium_chat_visitor`, with an agent in an app without sign-in, until the browser closes.
- Sign-in: short-lived cookies whose name holds `better-auth` while a provider, passkey or second-step sign-in is under way, and one for 30 days on a device the person trusts.

This is not every cookie: a busy server, read replicas, a connection link and any script or embed you add can set others. To list your app's, use each feature in a private window and read both the `Set-Cookie` headers in the browser's network panel and its storage panel: page scripts set the language and sidebar ones.

## Constraints on stored data

- Soft-deleted rows are not purged on a timer; when they go is your decision.
- All personal data stays on your server.

## Prove it live

Open a public page in a private window, and only open it: the browser's storage panel shows no cookie and no local storage for the app. Then send a form: in the network panel, its answer carries `Set-Cookie: sovrium_visitor_key`.

## Next

- **Analytics**: what the tracker stores.
- **GDPR & Privacy**: export and erasure.
- **Table Permissions**: per-table and field-level access.
