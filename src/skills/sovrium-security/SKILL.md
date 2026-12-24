---
name: sovrium-security
description: 'Use when a Sovrium app is about to be exposed to real people, or its access needs a review: a launch checklist, a security review, "is it safe to go live", "who can see this", hardening, privacy or GDPR. It checks the origin, sign-up and sign-in, page, form and bucket access, secrets, rate limits, AI and MCP exposure, erasure and retention, and dev mode against the running app, triaging each finding. Not for writing permission rules (`sovrium-data-model`), a vulnerability in Sovrium itself (`sovrium-report-issue`), or designing an agent (`sovrium-agents`).'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium security

Most findings are a default the author never set. A refused read answers 404: that is the design, never a bug.

## With only the edit operations

Who may see, add, change or delete a kind of thing or a detail: `set_access` (`sovrium-app`). It never creates a role. The rest (origin, sign-up, secrets, environment) has no operation: say so, and list what the person must check.

## In a terminal: the loop

1. Map the entry points: pages, forms, buckets, the API, agents, the MCP server, webhooks.
2. Map the callers: nobody, each role, an API key, agents.
3. Read the environment the deployment uses and every `⚠` line `sovrium start` prints.
4. Check the critical items first, as two roles and as nobody.
5. Triage each candidate. Fix with `set_access`, a config edit or an environment change. Run `sovrium validate`.
6. Repeat the request that showed it, as the same account: it must now answer what the rule says.

Manual, in a terminal: `sovrium docs operations/security-hardening`.

## Critical before launch

- `BASE_URL` is the public `https://` origin. A loopback one turns off the CSRF check and `Secure` cookies.
- `SOVRIUM_DEV_MODE` is unset: dev mode shows the admin password on the sign-in page.
- `allowSignUp` is `true` only for a public product: anyone then gets the default role.
- With open sign-up, `requireEmailVerification: true`; it needs SMTP.
- No secret in the config, a record or a commit: `$env.NAME`, declared in `env`, valued in `.env`.
- Every table has a `permissions` block. Protection lives on the table, never in a page's `access` or a filter.
- A bucket not open to everyone declares `download` and `upload`.
- An agent's `permissions.trigger` is written: an admin-role agent lends its reach to whoever starts it.
- `AI_CHAT_RATE_LIMIT` is chosen wherever signed-in people reach a chat.

## Triage before reporting

Keep a finding only if:

1. A real entry point reaches it.
2. You can name the lowest caller who triggers it.
3. You can say what it exposes.
4. That caller can do every step. A missing step makes it Needs verification, never High.

A request that shows it is Confirmed; a config line alone is Likely. Test only an app you run.

## Report

One block per finding, highest first: rule id, location, who, path, evidence, fix, confidence. Nothing survived? Say so in one line. End with `Decisions to record: <title — touches>`, or `Decisions to record: none`. A flaw in Sovrium itself goes to `sovrium-report-issue`, privately.

## References

- [references/review-checklist.md](references/review-checklist.md): all 25 rules, the report, what never to claim.
- [references/posture.md](references/posture.md): read first for any deployment.
- [references/auth-hardening.md](references/auth-hardening.md): sign-up and sign-in.
- [references/public-surfaces.md](references/public-surfaces.md): what an anonymous visitor reaches.
- [references/secrets-and-env.md](references/secrets-and-env.md): secrets and backups.
- [references/gdpr-and-retention.md](references/gdpr-and-retention.md): erasure, retention.
- [references/ai-and-mcp-access.md](references/ai-and-mcp-access.md): AI and MCP launch items.
- [references/launch-review.md](references/launch-review.md): the launch review template.
- [references/auth-options.generated.md](references/auth-options.generated.md): every access option.
- [references/sources.md](references/sources.md): sources.
