# Console Pages for Content

> The console pages for files, agent conversations, signing requests, short links, template assets and analytics, and the declaration that makes each appear.

Use when the person asks: "where are the uploaded files in the admin", "show me what the assistant answered people", "who has signed the contract", "how many clicks did my short link get".

## Operation

No operation ships for this yet: edit the config below. Each page appears once the config declares what it shows.

## Config

```yaml
buckets:
  - name: invoices # adds Files, with an invoices bucket
analytics: true # Analytics shows figures, not a setup card
```

## Constraints

- A page whose declaration is missing answers `404` and leaves the sidebar; an empty list counts as undeclared.
- `/_admin/files` (with `buckets`): storage buckets, with usage over the period. `/_admin/files/system`: the built-in bucket, every file a record attaches. `/_admin/files/:bucket`: one bucket's files as a list or a grid, with **Upload files**; a refused file is named in a message.
- `/_admin/conversations` (with `agents`) opens on the first agent. `/_admin/conversations/system`: the built-in assistant's history. `/_admin/conversations/:agent`: one agent's conversations, the tools each answer ran, narrowed by person or period, exported as CSV.
- `/_admin/signatures` (with `signatures`): every signing request with its flow, record, status, each signer's state, and how long its evidence is kept. Read-only.
- `/_admin/signatures/:id`: the fingerprint, the evidence log and **Download the evidence**, which `sovrium signature verify` checks offline.
- `/_admin/links` (with `links`): every short link, and which ones you may change. `/_admin/links/:slug`: one link's traffic by target, and mint, re-point and kill.
- `/_admin/templates` (with a template in `assets`): kind, sample data, and the steps that read them. `/_admin/templates/:path*`: one template with its sample data, or its `sovrium render` command.
- `/_admin/analytics` is always shown: views, visitors, sessions, sources and the event log. Its figures need `analytics` and an admin-equivalent role; with analytics off, a card names the key to add.

## Prove it live

```bash
curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/buckets
```

It lists the `invoices` bucket, and `/_admin/files/:bucket`, opened on `invoices`, shows **Upload files**.
