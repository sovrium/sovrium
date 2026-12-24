# Notifications

> Declare the kinds of notification your app sends; each person lists hers, marks them read and chooses, per kind, whether they reach her in the app, by email or in a digest.

Use when the person asks: "tell people when someone mentions them", "let each user choose email or in-app alerts", "an unread count in the app", "delete old notifications after three months".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
notifications:
  kinds:
    - name: mention
      label: Mentions
      channels: { inApp: true, email: true }
    - name: reply
      label: Replies
      channels: { inApp: true, digest: true }
  retention:
    days: 90
```

<!-- sovrium:options NotificationsSchema -->

An automation's `notification` step (`operator: create`, `kind: mention`) sends one. You declare no table or access rule.

## Constraints

- A kind's `channels` are the defaults until the recipient changes them. `inApp`: listed in her notifications (on unless turned off). `email`: sent to her account address through the app's email transport. `digest`: kept for a periodic summary.
- This version does not send the digest yet: a notification kept only for the digest is neither listed nor emailed, and is deleted `retention.days` after it was created.
- Refused when the config loads: a `notification` step naming a kind the config does not declare.
- Once a day, notifications read more than `retention.days` ago (90 by default) are deleted. An unread in-app notification is never deleted by this rule.
- Notifications and preferences appear in the person's account export and are deleted when her account is erased, together with the reminders her `created-by` field names.
- A notification stores which record it is about, not a copy, so opening the record applies her current permissions.
- A reminder a person sets for herself: **Personal Reminders**.

## Constraints on the routes

Every route needs a session and answers for the caller alone; another person's notification answers `404`. Listing marks nothing read.

- `GET /api/notifications`: her notifications, newest first, with `unreadCount`.
- `POST /api/notifications/:id/read`: marks the one she opened. `POST /api/notifications/read-all`: marks all of hers read.
- `GET /api/notifications/preferences`: her channels for each declared kind, the kind's defaults where unchanged. `PUT` changes the channels it names, per kind.

## Prove it live

Signed in, `curl -b cookies.txt http://localhost:3000/api/notifications` answers her list with `unreadCount`.
