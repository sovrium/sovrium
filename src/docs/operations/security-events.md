# Security Event Streaming

> Send sign-ins, failed sign-ins, key changes and every audit entry to your SIEM, apart from ordinary logs, by syslog, OTLP or both.

Use when the person asks: "send the security logs to our SIEM", "alert us on failed sign-ins", "forward the audit log to Splunk over syslog", "our security team wants every API key creation".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart.

## Config

```bash
SOVRIUM_SECURITY_EVENTS_SYSLOG=tls://siem.example.com:6514
SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT=https://otel.example.com/v1/logs
SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS='authorization=Bearer abc123'
```

## What is sent

- Every audit-log entry, plus `auth.sign_in.succeeded`, `auth.sign_in.failed`, `auth.sign_out`, `auth.password.reset`, `auth.two_factor.enabled`, `auth.two_factor.disabled`, `auth.api_key.created`, `auth.api_key.revoked` and `auth.network.refused`.
- Each carries its outcome, time, account id, email and role, client address, user agent, surface and request id.
- It never carries a password, code, token, cookie, key, session id, request body or record value.
- `auth.two_factor.enabled` is sent when the first code confirms enrolment. For a failed sign-in, the email is the typed address, cut at 320 characters.
- Events reaching your SIEM stay there: erasing an account later does not remove them.

## Constraints on delivery

- Syslog accepts `udp://`, `tcp://` or `tls://` with a host and port. Each event is one RFC 5424 message, facility `authpriv`, app name `sovrium`, severity `notice` on success and `warning` on failure. TLS verifies the certificate.
- Sending never holds a request. Up to 1,000 events wait in memory, and each send gives up after five seconds.
- When the destination does not answer, the oldest events are dropped and each failed send is logged with the count dropped. On shutdown, waiting events get three seconds.
- An unreadable value (unknown scheme, missing port, a header with no name) stops the start, without printing a header value or password.

## Prove it live

A failed sign-in reaches the SIEM as one `auth.sign_in.failed` event carrying the typed address and the client address.
