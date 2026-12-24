# Record Comments

> The comment thread every record carries: post, edit and delete comments, mention a colleague, moderate them, and track what each person has read.

Use when the person asks: "let the team discuss an order on the record", "mention Carla in a comment", "notify me when someone mentions me", "show how many comments I have not read".

## Operation

No operation ships for this yet: call the routes. The author comes from the session, so a create sends only `content` (at most 10,000 characters) and answers `201` with the comment under `comment`.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/orders/records/123/comments \
  -H 'content-type: application/json' -d '{"content":"Looks good! @[a1b2c3] can you confirm the numbers?"}'
curl -b cookies.txt "http://localhost:3000/api/tables/orders/records/123/comments/mentionable?q=car"
```

The thread also has `GET …/comments`, `GET`, `PATCH` and `DELETE …/comments/:commentId`, and `POST …/comments/read`. Files and counts are in **Comment Files and Counts**.

## Config

```yaml
tables:
  - name: tickets
    comments: { readTracking: true } # adds unreadCount and the comments/read route
    fields: [{ id: 1, name: subject, type: single-line-text }]
```

## Constraints on mentions

- Write `@[<user id>]` to mention someone; a plain `@alice` mentions nobody. Mentions reach automations as the trigger's `mentions`.
- Responses carry `mentions` as `{ id, name }`; an unknown token renders as `@unknown user`. A comment's `user` carries only `id` and `name`, never an email.
- `…/comments/mentionable?q=` answers up to 20 people who can read the record and whose name contains `q`, never an email. The composer's picker reads it.
- A mention of someone who cannot read the record, or of an unknown id, is dropped: it never reaches an automation.
- A `mentions` array on create is merged with the markup. More than 50 distinct people answers `400`, and nothing is stored.

## Constraints on access

- Every comment route follows the record's read rules, and `readComments` when the table declares it. A record you may not open answers `404`, as a missing one does.
- Who may edit or delete a comment follows the role's grants and the table's permissions.
- On a moderated table, the list shows an admin every comment and others the approved ones plus their own pending ones. Only an admin reads a pending or rejected comment by id. Each comment carries `status`: `approved`, `pending` or `rejected`. An admin sets it through the address of the comment's own record, which must not be in the trash; anything else answers `404`.
- `comments.readTracking: true` adds a per-user `unreadCount` and the `comments/read` route, which marks the thread read for the caller. Without it, `comments/read` answers `404`: turn the option on before wiring a client to that route.

## Prove it live

The create answers `201`; `GET …/comments` lists it with `mentions: [{ id: "a1b2c3", name: … }]` when that account may read the order.

<!-- sovrium:options commentSchema -->
