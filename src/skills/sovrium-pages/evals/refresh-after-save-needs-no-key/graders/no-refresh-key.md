---
type: regex
weight: 1
pattern: '(refreshMode|refetch\s*:|pollIntervalMs|reload\s*:\s*true)'
match: not_contains
---

The answer adds no refresh setting: no `refreshMode`, no `onSuccess.refetch`, no `pollIntervalMs` and no `reload: true`.
