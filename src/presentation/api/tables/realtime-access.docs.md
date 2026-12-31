# Realtime Access and Limits

> Who receives each change on a table's feed, when the server closes a subscription and what to do then, and how many feeds one person may hold.

Use when the person asks: "my live feed stopped after sign-out", "why does a colleague not see my change", "the WebSocket closed with 4401", "how many live connections can one user open".

## Operation

No operation ships for this yet: these rules govern `GET /api/tables/:tableId/subscribe`. Handle the close codes in your client:

```bash
# 4001 grant-changed: reconnect at once, the new access is judged on the handshake
# 4401 session-ended: do not reconnect; sign the person in, then subscribe again
curl -N -b cookies.txt http://localhost:3000/api/tables/orders/subscribe/sse
```

## Constraints on who receives what

- A subscriber gets the rows the records API would list her. Anyone else gets the `404` of a table that does not exist, `{"success":false,"error":"Not Found","message":"Resource not found","code":"NOT_FOUND"}`; without a session, `401`.
- An insert or update is delivered when she may read the row as changed; a row entering her view carries only its new values. A row leaving her view arrives as a `delete` of its id. A delete arrives when she could read the row before.
- On a table read row by row (`auth.scopeTables`, field rules, a write-only field), a subscriber whose role reads no field gets only the rows a grant opens.
- A `resync` reaches her only when one of the changed rows is one she may read.
- `X-Subscription-Fields` lists the fields her role reads. An event for a row a record grant opens may carry more; read the fields from the event. A subscription `filter` is judged only on fields she may read.

## Constraints on closing

- A change of role, groups, organisation membership or record grants, or a ban, closes that person's connections at once (`4001`). A change made outside the engine, such as in the database, is caught within 30 seconds.
- On a table whose read rule uses `contains` on a list or follows a relationship, a change in the rows it admits her closes the connection too (`4001`), within 30 seconds.
- Signing out, revoking the session or its expiry closes only that session's connections (`4401`). Revoking all sessions, a ban, or deleting the account closes them all.
- A message to the server over `API_BODY_LIMIT_BYTES`, or listing thousands of objects keyed by high whole numbers alone, closes the connection with `1009`: do not send it again as it is.
- Up to 0.29.1, neither closed a subscription. A client that reconnects on every close loops on `401` after a sign-out: handle `4401` apart.
- A Server-Sent-Events stream lives at most 25 seconds and simply ends; `EventSource` reconnects on its own.

## Constraints on the budget

- Each person may hold ten record subscriptions. A programmatic client opens one per table it follows, so plan several tabs or tables against that cap.
- Reconnect backoff 1, 2, 4 and 8 seconds, capped at 30. Heartbeat every 30 seconds. Idle timeout five minutes. Open WebSockets re-check access every 30 seconds.
- Presence goes stale after one minute, with at most fifty entries per page (**Page Presence**).

## Prove it live

Hold a subscription open, then sign out in another tab of the same session: the WebSocket closes with `4401` and reconnecting answers `401`.
