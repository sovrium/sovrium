# The Notification Bell

> The `notification-bell` component: the signed-in reader's unread count and latest notifications, each opening its record.

Use when the person asks: "add a bell with my notifications in the header", "show how many unread notifications I have", "open the ticket when I click its notification".

## Operation

No operation ships for this yet: edit the config below.

## Config

It reads the store the app's `notifications` key declares and updates without a reload.

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: notification-bell
        emptyLabel: You're all caught up
        limit: 20 # the latest notifications listed; 20 by default
        sourceHrefs: { tickets: '/tickets/{recordId}' } # where each table's records open
```

<!-- sovrium:options type:notification-bell -->

## Constraints

- A button with the reader's unread count, and a list of the latest (20 by default, `limit`).
- Clicking a notification marks it read and opens its record.
- A notification about a table missing from `sourceHrefs` opens nothing.
- Signed-out visitors get no bell.

## Prove it live

Sign in and open `/dashboard`: the bell shows your unread count. Click a ticket notification: `/tickets/<its id>` opens and the count drops by one.
