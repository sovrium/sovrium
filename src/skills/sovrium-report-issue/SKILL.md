---
name: sovrium-report-issue
description: Use when something in a Sovrium app goes wrong and the question is whether to report it (a failing `sovrium start` or `sovrium build`, an "Unexpected failure", a 500 with a request id, a "Report a problem" link, an MCP tool's internal error, behaviour that contradicts the manual), or when the user asks to file a bug, suggest a feature, or report a vulnerability in Sovrium itself. Rules out a configuration error, then prepares the issue with `sovrium report` for the user to submit; a vulnerability goes to the private advisory form.
license: BSL-1.1
compatibility: Needs the sovrium binary on PATH for `sovrium report`; without it, the person opens the issue form in their browser
metadata:
  author: sovrium
  version: '2.0.0'
---

# Reporting a problem with Sovrium

A report is a real Sovrium bug, small, free of secrets, not already filed, and submitted by the person.

## First, decide what this is

Stop at the first yes:

1. **Could someone read, change or break what they should not?** A vulnerability: see the last section.
2. **Does `sovrium validate` refuse the configuration?** A configuration error, not a bug: fix it with the person (with only the edit operations: `where_is`, then the operation that covers it).
3. **Does the manual say Sovrium does this?** In a terminal: `sovrium docs search <words>`. Not a bug; a wish for other behaviour is a feature.
4. **Did Sovrium itself fail?** "Sovrium failed to start", "Unexpected failure", a `500` with a request id, a tool's internal error: a bug.
5. **Does it contradict the manual, or behave differently between two runs?** A bug too.

A message that ends with how to fix it (a port in use, a variable not set) is a refusal, never a bug.

## Before filing

- Reproduce it on the latest release.
- Shrink the config: remove tables, pages and fields one at a time while the problem stays. Use neutral names.
- Remove passwords, keys, tokens and personal data from everything pasted.
- Search the issues first, closed ones too, by the signature (`[sig:3f9a1c07]`) when there is one. A match gets a comment, never a second issue.

## In a terminal: `sovrium report`

It prints the address of a prefilled form; it submits nothing.

- A bug: `sovrium report --config app.yaml` (or `sovrium report`, without the config).
- The failure Sovrium just printed: `sovrium report --last-error`.
- A `500` the person has a request id for: `sovrium report --request-id <id>`. If it prints a fix instead, apply it and report nothing.
- A feature: `sovrium report --feature config-option`, `--feature engine-primitive` or `--feature recipe`.
- Add `--open` to open the form in the browser.

Without a terminal, give the person `https://github.com/sovrium/sovrium/issues/new?template=bug.yml` to open.

## Fill the form with the person

- Domain: the part of Sovrium the report is about. Pick the closest.
- Kind of bug: `regression`, `crash-or-data-loss`, `wrong-behaviour`, `performance`, `ux-a11y` or `compat`.
- Numbered steps; expected and actual, one sentence each; the exact error text.
- The Agent brief: "Given …, when …, then …" criteria, the command that shows it fixed, what is out of scope, related issues.
- Tick "drafted with an AI assistant" when you wrote any of it.

Show the person the finished form. They submit it in the browser. Never `gh issue create`, the API, or an MCP issue tool.

## A vulnerability

Run `sovrium report --security`, or give the person `https://github.com/sovrium/sovrium/security/advisories/new`. Never a public issue, comment or commit. If a secret was exposed, tell the person to rotate it first. When unsure, treat it as a vulnerability.

## References

- [references/filing.md](references/filing.md): the whole procedure, each form field and flag, in detail.
- [references/redaction.md](references/redaction.md): read before pasting any config or log.
- [references/issue-address.md](references/issue-address.md): the address by hand, Domain values, form fields.
- [references/sources.md](references/sources.md): where these practices come from.
