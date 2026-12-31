# Redirecting a Family of URLs

> Retire many old addresses with one rule: a `:name` segment in `from` captures one path segment that `to` writes back, in the path or the query string.

Use when the person asks: "every old /tables/... address must go to /records/...", "we moved all the user pages", "keep the record id when redirecting", "redirect a whole section of the site".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
redirects:
  - from: /tables/:table
    to: /records/:table
  - from: /tables/:table/access/:record
    to: /records/:table?record=:record&tab=access
  - from: /users/invitations # a literal rule wins over /users/:email
    to: /users?tab=invitations
  - from: /users/:email
    to: /users?user=:email
```

## Constraints

- A `:name` matches exactly one segment: `/tables/:table` matches neither `/tables` nor `/tables/contacts/export`.
- A literal rule wins over a rule with a capture at the same place.
- Captured values are re-encoded: `/users/ada%40example.com` becomes `/users?user=ada%40example.com`.
- Refused by `sovrium validate`: a `:name` in `to` that `from` never captures (`{ from: '/a', to: '/b/:id' }`), since every visitor would land on the same 404. Capture it in `from`, or drop it.
- Statuses, languages, precedence and the other refusals are those of **URL Redirects**.

## Prove it live

`curl -sI http://localhost:3000/tables/contacts` answers `301` with `Location: /records/contacts`.
