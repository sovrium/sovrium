# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.x     | Yes       |

Only the latest release in the 0.x line receives security updates.

## Reporting a Vulnerability

Report a vulnerability **privately**, through a GitHub security advisory:
**[github.com/sovrium/sovrium/security/advisories/new](https://github.com/sovrium/sovrium/security/advisories/new)**.
The report is visible to the maintainers only, and lets you give the severity, the affected
versions and a reproduction in one place. If you cannot use GitHub, email
**security@sovrium.com** instead.

- We will acknowledge your report and give you an initial assessment **as soon as we can**.
- Never open a public issue, discussion or pull request for a vulnerability. The issue forms
  link to the advisory form for this reason.

We appreciate responsible disclosure and will credit reporters (with permission) in the release notes.

No third-party penetration test has been commissioned to date. The security work behind Sovrium is
internal: platform-wide standing rules, code review, and a specification suite that locks the
behavior. That is not the same as an independent audit and should not be read as one.

## Verifying the Safety Net

The specification suite (`specs/`), the CI workflows (`.github/workflows/`), the lint rules
(`eslint/`) and the repository's own checks (`scripts/`) are in this repository, for anyone to
read and run. [CONTRIBUTING.md](CONTRIBUTING.md#the-gates) says which gates run where, and
[SPEC-PROGRESS.md](SPEC-PROGRESS.md) holds the current figures.

## Continuity

The engine is free forever in self-hosted mode: no license keys, no feature gating, no kill
switch, and nothing about your app or its users leaves your server unless you configure it to. The
one outbound request a default install makes is an anonymous daily check of GitHub for a newer
release and for published security advisories: it carries no identity, and
`SOVRIUM_UPDATE_CHECK=off` turns it off. The desktop app makes its own check instead: it asks
sovrium.com, which redirects to GitHub, for a newer version once a day, and reads the published
advisories on GitHub when there is one or when you ask. The updates switch in its Settings turns
both off.

If this project ceases operations, every running instance keeps running, and the BSL 1.1
license converts to Apache 2.0 on the Change Date stated in [LICENSE.md](LICENSE.md), with no
action required from anyone.

**If the company ceases operations, nothing has to be released for Sovrium to be maintained.** The
specification suite, the CI workflows and the internal tooling that whoever continues to run Sovrium
would need are already in this repository, next to the code they check. The paragraph above does not
depend on the company: running instances keep running, and the license still converts.
