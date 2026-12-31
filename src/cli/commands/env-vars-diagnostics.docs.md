# Environment Variables: Diagnostics and Test Switches

> Read the redacted failure reports a server keeps, make it fail on purpose in development, and answer outbound names and machine actions from a test suite.

Use when the person asks: "what went wrong at the last start?", "show me the error behind request 7f3a…", "make an automation fail so I can test the alert", "test my webhook against a fake host".

## Operation

No operation ships for this yet: edit the config below. Reading a report is a command: `sovrium report --last-error` or `sovrium report --request-id <id>`.

## Config

```bash
SOVRIUM_FAULT_INJECTION=action:invoice-reminder
SOVRIUM_FAULT_INJECTION_DETAIL="rehearsal of the failure alert"
```

## Failure reports

Failed starts, builds and commands, and the last 50 internal errors a server answered, are kept redacted in `<data dir>/reports/`. To produce one on purpose, in development only:

- `SOVRIUM_FAULT_INJECTION` (unset): `start` fails `sovrium start` inside its startup, `crash` fails any command before it runs, `action:<automation>` makes that automation's first action die, `page:<path>` makes the render of a request to that URL path fail with a `500`.
- `SOVRIUM_FAULT_INJECTION_DETAIL` (unset): text added to the end of that failure's message.

## Test switches

- `SOVRIUM_TEST_RESOLVE_HOST` (unset): `name=address`, comma-separated. The outbound address check resolves each listed name to the listed address instead of asking the machine's resolver.
- `SOVRIUM_TEST_COMPUTER_HOST` (unset): a directory, by absolute path. `computer/keepAwake` holds, `computer/print` jobs and `computer/status` reads are recorded there instead of asked of the system.

## Constraints

- `SOVRIUM_FAULT_INJECTION` is ignored when `NODE_ENV=production`, and refused at boot, naming the variable, when the public origin is not loopback.
- Outbound requests to a name resolving to a private address are refused; `SOVRIUM_TEST_RESOLVE_HOST` lets a test suite answer for a name without a DNS server.
- `SOVRIUM_TEST_RESOLVE_HOST` takes an IP address; an entry that is not one is ignored. It is ignored when `BASE_URL` or the bind host is not a loopback address.
- `SOVRIUM_TEST_COMPUTER_HOST` is ignored on a non-loopback bind.

## Prove it live

With `SOVRIUM_FAULT_INJECTION=page:/pricing`, opening `/pricing` answers `500`, and `sovrium report --last-error` prints the redacted report of that error.
