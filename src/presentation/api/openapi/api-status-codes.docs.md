# API Status Codes

> Every status and `code` the REST API answers, what each means, and the codes whose repair differs from the nearest general one.

Use when the person asks: "what does a 409 mean here", "the API answers 503, should I retry", "AI_PROVIDER_NOT_CONFIGURED", "why is my batch refused with 413".

## Operation

No operation ships for this yet: read `code` in the error envelope (**REST API Overview**) and act on it as below.

```json
{
  "success": false,
  "message": "Too many requests. Please try again later.",
  "code": "RATE_LIMITED"
}
```

## The status map

- `400` `VALIDATION_ERROR`: validation failure; `errors[]` only when a field is named. Also a field whose JSON lists thousands of objects keyed by high numbers alone: send it in parts. `400` `BAD_REQUEST`: malformed request.
- `401` `UNAUTHORIZED`: no session, or an expired one. `403` `FORBIDDEN`: authenticated and denied; only on CSV export and the form bulk handlers.
- `404` `NOT_FOUND`: absent, or an access denial wearing the same answer. `405` `METHOD_NOT_ALLOWED`: the verb is not one this route accepts; `allowed` lists those that are.
- `409` `CONFLICT`: a unique collision with a record the caller may read, single or batch, or a stale optimistic write.
- `413` `PAYLOAD_TOO_LARGE`: the batch exceeds the hard 1000-id limit, the body is over `API_BODY_LIMIT_BYTES` (64 KB on an address that reads a sign-in token, a passkey answer or the answer to a connection request), or it lists thousands of objects keyed by high whole numbers alone. Send it in parts. `415` `UNSUPPORTED_MEDIA_TYPE`: the body is not declared `application/json`; send it with that `Content-Type`.
- `429` `RATE_LIMITED`: rate limit exceeded.
- `500` `INTERNAL_ERROR`: unexpected server error, details redacted; quote its `requestId`. `500` `DATABASE_ERROR`: declared but never sent; a failed query answers `INTERNAL_ERROR`.
- `502` `BAD_GATEWAY`: an upstream answered badly; retrying may work. `503` `SERVICE_UNAVAILABLE`: the instance is busy or briefly down, or the identical read yours waited on reached its deadline; wait for `Retry-After`, then retry once.
- `504` `GATEWAY_TIMEOUT`: the request's own work outlived `API_TIMEOUT_MS` or a statement timeout, or an upstream did not answer in time. `507` `QUOTA_EXCEEDED`: storing this would exceed the total-storage cap.
- A unique collision answers `409` in a single write and in a batch alike. Other constraint failures answer `400`. Exceeding a batch's per-operation maximum is a `400`.

## Codes with their own repair

- `STORAGE_ERROR` (`5xx`): the object store could not be reached. Retry. `TRANSFORM_ERROR` (`500`): an image transform failed; the store is fine, the transform parameters are not.
- `AI_PROVIDER_NOT_CONFIGURED` (`503`): no AI provider is configured. Retrying will never help: set the variable.
- `TOO_MANY_CONNECTIONS` (`429`): too many open realtime streams. Close one; sending more slowly frees nothing. `TOO_MANY_CODE_ATTEMPTS` (`429`): failed codes locked this address; even a right code waits for `Retry-After`.
- `NESTED_REPLY_REJECTED` (`422`): the comment replied to is itself a reply; target the top-level comment.
- `EMAIL_ALREADY_REGISTERED` (`422`): the invitee already has an account; sign them in rather than re-inviting. `INVALID_TOKEN` (`400`): the invitation token is not one this server issued. `TOKEN_EXPIRED` (`410`): ask for a fresh invitation.
- `IDEMPOTENCY_MISMATCH` (`422`): the idempotency key was already used with a different body; use a fresh key.
- `ACTION_DISABLED` (`409`): the record disables this action; change the record, retrying will not help. `RECORD_EVENT_DEPTH_LIMIT` (`409`): an automation's request to the app's own address would loop past four writes.
- `MEMBER_AI_LIMIT` (`429`): the member spent her allowance with this agent; wait for `resetsAt`. `AGENT_DAILY_BUDGET` (`429`): the agent spent its daily token budget; wait for `Retry-After`, midnight UTC.

## Prove it live

Send a JSON body with `Content-Type: text/plain` to `POST /api/tables/tasks/records`: it answers `415` `UNSUPPORTED_MEDIA_TYPE`.
