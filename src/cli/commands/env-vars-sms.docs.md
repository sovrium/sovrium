# Environment Variables: Text Messages

> Connect the SMS gateway that text-message steps and phone sign-in send through, choose which countries may be texted, and cap sign-in texts per hour.

Use when the person asks: "send SMS reminders to clients", "connect Twilio", "let people sign in with their phone", "only text French numbers".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SMS_GATEWAY_URL=https://api.twilio.com/2010-04-01/Accounts/<account>/Messages.json
SMS_GATEWAY_FORMAT=twilio
SMS_GATEWAY_USER=<account>
SMS_GATEWAY_TOKEN=<token>
SMS_FROM=+33612345678
SMS_ALLOWED_COUNTRY_CODES=33,32
```

## Constraints

- The gateway is the operator's own service, reached only once set. A gateway on this machine needs its host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- `SMS_GATEWAY_URL`: the gateway's endpoint, `http` or `https`. Unset, a text message step fails naming it. An `http` gateway carrying a token or a user, or a user and password written in the URL, refuses to start unless it is on this host.
- `SMS_GATEWAY_FORMAT` (default `json`): `json` sends a POST of `{ to, from, body }`, with `Authorization: Bearer <token>` when a token is set. `twilio` sends a form POST of `To`, `From`, `Body` with HTTP Basic `<user>:<token>`, which Twilio and compatible APIs accept.
- `SMS_GATEWAY_TOKEN`: the gateway's token; never logged and never kept in a run. `SMS_GATEWAY_USER`: the account the `twilio` format authenticates as.
- `SMS_FROM`: the sender the messages come from. `twilio` needs it, with the user and the token.
- `SMS_ALLOWED_COUNTRY_CODES`: the calling codes a step may text, one to four digits each, never beginning with 0, comma separated (`33,32`), or `*` for every destination. A code allows every number that begins with it, so `1` allows the whole North American numbering plan and a short entry a whole zone. Unset, a step sends nothing and fails naming it; a malformed value refuses to start, naming the entry.

## Constraints on phone sign-in

- `SOVRIUM_AUTH_SMS_PER_HOUR` (default `200`): the most sign-in texts the instance sends in one clock hour, a whole number from 1 to 100000, or `unlimited` to remove the cap. Any other value refuses to start, naming the variable.
- When it is reached, sign-in by phone pauses for everyone until the hour turns; second-step codes still go out, the other ways in are unaffected, and the console's security events and the server's log show it.

## Prove it live

Run an automation with a text message step to a number of an allowed country: the phone receives it, and the run history shows the step succeeded.
