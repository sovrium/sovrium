# Outbound SSRF — Webhooks, AI Base URL, Image Transform

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/egress/validate-outbound-url.ts`, `src/application/use-cases/automations/action-handlers/webhook.ts`, `src/infrastructure/webhooks/dispatcher.ts`; for -007 to -012, `src/infrastructure/egress/guarded-fetch.ts` and every caller that sends a configured or caller-supplied URL through it (see DEC-283)
> **E2E Specs**: `specs/security/outbound-ssrf-surfaces.spec.ts`

---

## Overview

`validateOutboundUrl` judges the target of every outbound request a caller or a
configuration can steer: the `$ref` schema load
([remote-schema-ssrf](./remote-schema-ssrf.md)), the file-action source
([file-action-ssrf](./file-action-ssrf.md)), and the surfaces of this story,
starting with **webhooks**, the **AI base URL** and the **image transform**.

---

## US-SECURITY-OUTBOUND-SSRF-SURFACES: Caller-Supplied URLs Cannot Steer Server-Side Requests

**As a** developer whose automations template action props from trigger data,
**I want to** have every outbound-URL surface refuse a caller-supplied private,
loopback or link-local target — or refuse the property outright — with SSRF
protection always on unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` is set,
**so that** an automation whose destination is derived from user data cannot be
turned into an SSRF primitive against internal hosts or cloud metadata.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                           | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-OUTBOUND-SSRF-001          | A webhook action aimed at a link-local (cloud-metadata) URL is blocked, not sent                                                                                                                                                                    | ✅     |
| API-SECURITY-OUTBOUND-SSRF-002          | A webhook action aimed at an RFC1918 private host is blocked, not sent                                                                                                                                                                              | ✅     |
| API-SECURITY-OUTBOUND-SSRF-003          | A webhook to a loopback sink delivers nothing under enforcement, and delivers under the opt-out                                                                                                                                                     | ✅     |
| API-SECURITY-OUTBOUND-SSRF-004          | An AI action may not declare a `baseUrl`, so request data cannot steer the AI provider endpoint                                                                                                                                                     | ✅     |
| API-SECURITY-OUTBOUND-SSRF-005          | `file/transformImage` resolves its source through storage and never over the network                                                                                                                                                                | ✅     |
| API-SECURITY-OUTBOUND-SSRF-REGRESSION   | Every URL-accepting surface refuses a caller-supplied blocked host                                                                                                                                                                                  | ✅     |
| API-SECURITY-OUTBOUND-SSRF-006          | `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` set to anything but `1` or `true` (such as `0`, `false` or `yes`) refuses to start, naming the variable, the quoted value and the accepted values; `true` opens delivery to a loopback address exactly as `1` does | ✅     |
| API-SECURITY-OUTBOUND-SSRF-007          | An http action aimed at an IPv4-mapped IPv6 loopback literal is refused, not sent                                                                                                                                                                   | ✅     |
| API-SECURITY-OUTBOUND-SSRF-008          | An http action does not follow a redirect from a permitted host to a loopback address                                                                                                                                                               | ✅     |
| API-SECURITY-OUTBOUND-SSRF-009          | An outgoing table webhook does not follow a redirect to a loopback address                                                                                                                                                                          | ✅     |
| API-SECURITY-OUTBOUND-SSRF-010          | A connection operation does not follow a redirect to a loopback address, so its credentials go nowhere else                                                                                                                                         | ✅     |
| API-SECURITY-OUTBOUND-SSRF-011          | An http action aimed at a carrier-grade NAT address is refused, not sent                                                                                                                                                                            | ✅     |
| API-SECURITY-OUTBOUND-SSRF-012          | An http action stops reading a response body at the cap instead of waiting for the end of it                                                                                                                                                        | ✅     |
| API-SECURITY-OUTBOUND-SSRF-013          | An http action aimed at a name under `.localhost` is refused as loopback, as a first URL and as a redirect hop, in any case and with a trailing dot                                                                                                 | ✅     |
| API-SECURITY-OUTBOUND-SSRF-REGRESSION-2 | The private-outbound flag accepts only `1` or `true`                                                                                                                                                                                                | ✅     |
| API-SECURITY-OUTBOUND-SSRF-REGRESSION-3 | No spelling of an address, redirect or endless answer gets an outbound request past the guard                                                                                                                                                       | ✅     |
| API-SECURITY-OUTBOUND-SSRF-REGRESSION-4 | A `.localhost` name is loopback to the guard                                                                                                                                                                                                        | ✅     |
| API-SECURITY-OUTBOUND-SSRF-014          | `sovrium init --from-bundle` aimed at a loopback source is refused before any connection is opened and writes nothing, and the same source is reached under the opt-out                                                                             | ✅     |
| API-SECURITY-OUTBOUND-SSRF-015          | An http action aimed at a name that resolves to a loopback address is refused, not sent, and reaches it under the opt-out                                                                                                                           | ✅     |
| API-SECURITY-OUTBOUND-SSRF-016          | An http action does not follow a redirect to a name that resolves to a loopback address                                                                                                                                                             | ✅     |
| API-SECURITY-OUTBOUND-SSRF-017          | A webhook action aimed at a name that resolves to a loopback address delivers nothing                                                                                                                                                               | ✅     |
| API-SECURITY-OUTBOUND-SSRF-018          | An outgoing table webhook to a name that resolves to a loopback address is recorded as a refused delivery                                                                                                                                           | ✅     |
| API-SECURITY-OUTBOUND-SSRF-019          | A connection whose base URL or token endpoint is a name that resolves to a loopback address sends its credential nowhere                                                                                                                            | ✅     |
| API-SECURITY-OUTBOUND-SSRF-020          | The test resolver hint is ignored on a deployment whose public address is not loopback                                                                                                                                                              | ✅     |
| API-SECURITY-OUTBOUND-SSRF-021          | A refused outbound request of an automation is logged once at warning level with its reason, its host, the automation, the run and the step, and never its path or query string                                                                     | ✅     |
| API-SECURITY-OUTBOUND-SSRF-022          | A host listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` reaches the private address it resolves to, whatever the case it is listed in                                                                                                               | ✅     |
| API-SECURITY-OUTBOUND-SSRF-023          | A private host that is not listed is refused, as a first address and as the redirect of a listed host                                                                                                                                               | ✅     |
| API-SECURITY-OUTBOUND-SSRF-024          | A cloud metadata address stays refused when a listed name resolves to it, and a step aimed at the address itself is refused as link-local                                                                                                           | ✅     |
| API-SECURITY-OUTBOUND-SSRF-025          | A host listed with a port reaches that port only                                                                                                                                                                                                    | ✅     |
| API-SECURITY-OUTBOUND-SSRF-026          | An entry with a wildcard, a range or a port outside 1 to 65535 refuses to start, naming the entry                                                                                                                                                   | ✅     |
| API-SECURITY-OUTBOUND-SSRF-027          | An entry that is a link-local or cloud metadata address, in any spelling, refuses to start, naming the entry and saying it is never reachable                                                                                                       | ✅     |
| API-SECURITY-OUTBOUND-SSRF-028          | With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, an http step or a webhook step aimed at a host the list does not name sends nothing and its run says the host is not allowed, while a listed host is reached                                                 | ✅     |
| API-SECURITY-OUTBOUND-SSRF-029          | An entry written `*.` and a domain allows every subdomain of that domain in any letter case, never the domain itself nor a name that only ends with the same letters                                                                                | ✅     |
| API-SECURITY-OUTBOUND-SSRF-030          | A redirect from a listed host to a host the egress list does not name is not followed                                                                                                                                                               | ✅     |
| API-SECURITY-OUTBOUND-SSRF-031          | An egress entry wider than one host or one domain (`*`, `*.com`, a range, a scheme, a path, a port) refuses to start, naming the variable and the entry, and so does a value that lists no host                                                     | ✅     |
| API-SECURITY-OUTBOUND-SSRF-032          | With `SOVRIUM_EGRESS_PROXY` set, an outbound request leaves through that proxy                                                                                                                                                                      | ✅     |
| API-SECURITY-OUTBOUND-SSRF-033          | A declared egress proxy that cannot be reached fails the step and sends nothing, neither directly nor through `HTTP_PROXY`, and its password never appears in the server's output                                                                   | ✅     |
| API-SECURITY-OUTBOUND-SSRF-034          | A `SOVRIUM_EGRESS_PROXY` that is not an `http` or `https` address of a host refuses to start, naming the variable, with any password in the value hidden                                                                                            | ✅     |
| API-SECURITY-OUTBOUND-SSRF-035          | With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, an MCP server the operator declares on a host the list does not name receives nothing and the client reports it refused, while a server on a listed host connects                                            | ✅     |
| API-SECURITY-OUTBOUND-SSRF-036          | With `SOVRIUM_EGRESS_PROXY` set, the MCP client reaches a declared server through that proxy, and sends it nothing directly when the proxy refuses or cannot carry the request                                                                      | ✅     |
| API-SECURITY-OUTBOUND-SSRF-037          | An address is judged by the network it reaches, whatever its spelling: an http action aimed at a 6to4 address holding a loopback address, as a literal or through a name resolving to it, is refused and sends nothing                              | ✅     |
| API-SECURITY-OUTBOUND-SSRF-038          | A client id metadata address that resolves to a private network is never dialled, even with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` on, while the same address listed host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` is dialled                   | ✅     |
| API-SECURITY-OUTBOUND-SSRF-039          | With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, a client id metadata address on a host the list does not name is never dialled and the client is refused, while the same address on a listed host is dialled                                                 | ✅     |

### A fetch anyone can trigger: client metadata documents (-038, -039)

With MCP on, a client may name an `https` URL as its OAuth `client_id`, and the app fetches the document there before the person signs in. Anyone can name such a URL, so this is the one outbound fetch whose target an anonymous caller chooses. It therefore ignores the operator's blanket opt-out (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`, written for addresses the app's own author configures): a name resolving to a private or special-use address is refused before any connection, and only a host and port the operator lists in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` may be private. The oracle is the connection counter of -014: zero connections under the opt-out, at least one once the host is listed. The operator's egress allow-list (`SOVRIUM_EGRESS_ALLOW_HOSTS`) applies to it as to every outbound fetch: a host the list does not name is never dialled, even when it is the one listed private host (-039). The fetch also gives up after a timeout; that bound is held by the outbound guard's unit tests and the fetcher's row in the outbound-request census rather than by a spec, which would have to wait it out.

### An address is judged by the network it reaches (-037)

An IPv6 address can carry an IPv4 address that the packet is delivered to: IPv4-mapped, IPv4-compatible and IPv4-translated addresses, 6to4 (`2002::/16`), NAT64 (`64:ff9b::/96`, and the local-use `64:ff9b:1::/48`), Teredo (`2001::/32`, a server address and an inverted client address) and ISATAP (an interface identifier ending in `5efe` and an IPv4 address). Each is judged by the IPv4 address it carries as well as by its own range, and refused when either judgement refuses it. A form is never refused for itself: one whose IPv4 addresses are public, in a range that is not refused, is sent like any public address. IPv6 blocks that reach no public network are refused as their IPv4 counterparts are: site-local `fec0::/10`, discard-only `100::/64` and `100:0:0:1::/64`, the IETF protocol block `2001::/23` outside the blocks the IANA registry marks globally reachable (`2001:1::1` to `2001:1::3`, `2001:3::/32`, `2001:4:112::/48`, `2001:20::/28`, `2001:30::/28`) and Teredo, documentation `2001:db8::/32` and `3fff::/20`, segment routing `5f00::/16`. The judgement is the same for a literal in a URL, for every redirect hop, and for every address a name resolves to. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` lifts it wherever it lifts the IPv4 rule; `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lets a listed host reach such an address only when no judgement is `link-local` or cloud metadata. Decision: DEC-1457.

**-037's oracle.** No test machine routes a 6to4 address, so the step is sent through the mock server acting as `HTTP_PROXY`, as for -015: a request the guard lets through is delivered there and counted on the spec's path. The literal `[2002:7f00:1::]` reaches the proxy as written, and the name `relay-sidecar.test` resolves to it through the test resolver hint. The control is the same step on the same server aimed at `partner-hop.example`, which the guard permits and which the proxy delivers, so the absence on the refused path is the guard and not a proxy that delivers nothing.

**Unit contract.** The implementation's unit tests (`src/domain/kernel/url/outbound-host-class.test.ts` for the classes, `src/infrastructure/egress/validate-outbound-url.test.ts` for the literal, `src/infrastructure/egress/host-resolution.test.ts` for the resolved answer) hold this table, each row as a literal URL host and as a resolver answer, with the guard on and nothing listed.

| Form                                     | Address                                                                       | Expected                |
| ---------------------------------------- | ----------------------------------------------------------------------------- | ----------------------- |
| IPv4-mapped, dotted                      | `::ffff:127.0.0.1`                                                            | refused, `localhost`    |
| IPv4-mapped, hex, upper case             | `::FFFF:7F00:1`                                                               | refused, `localhost`    |
| IPv4-mapped, private                     | `::ffff:10.0.0.1`                                                             | refused, `private-host` |
| IPv4-mapped, metadata                    | `::ffff:169.254.169.254`                                                      | refused, `link-local`   |
| IPv4-mapped, public                      | `::ffff:8.8.8.8`                                                              | allowed                 |
| IPv4-compatible, loopback                | `::127.0.0.1`                                                                 | refused, `localhost`    |
| IPv4-compatible, public                  | `::8.8.8.8`                                                                   | allowed                 |
| IPv4-translated, loopback                | `::ffff:0:127.0.0.1`                                                          | refused, `localhost`    |
| 6to4, loopback                           | `2002:7f00:1::`                                                               | refused, `localhost`    |
| 6to4, private                            | `2002:a00:1::`                                                                | refused, `private-host` |
| 6to4, private                            | `2002:c0a8:101::`                                                             | refused, `private-host` |
| 6to4, link-local metadata                | `2002:a9fe:a9fe::`                                                            | refused, `link-local`   |
| 6to4, carrier-grade NAT metadata         | `2002:6464:64c8::`                                                            | refused, `private-host` |
| 6to4, public                             | `2002:808:808::`                                                              | allowed                 |
| NAT64, loopback                          | `64:ff9b::127.0.0.1`                                                          | refused, `localhost`    |
| NAT64, link-local                        | `64:ff9b::a9fe:a9fe`                                                          | refused, `link-local`   |
| NAT64, public                            | `64:ff9b::8.8.8.8`                                                            | allowed                 |
| NAT64 local-use, loopback                | `64:ff9b:1::7f00:1`                                                           | refused, `localhost`    |
| NAT64 local-use, public                  | `64:ff9b:1::808:808`                                                          | refused, `private-host` |
| Teredo, loopback server                  | `2001:0:7f00:1::f7f7:f7f7`                                                    | refused, `localhost`    |
| Teredo, client inverted to 127.0.0.1     | `2001:0:808:808::80ff:fffe`                                                   | refused, `localhost`    |
| Teredo, client inverted to 10.0.0.1      | `2001:0:808:808::f5ff:fffe`                                                   | refused, `private-host` |
| Teredo, server and client public         | `2001:0:808:808::fefe:fefe`                                                   | allowed                 |
| ISATAP, link-local prefix                | `fe80::5efe:127.0.0.1`                                                        | refused, `link-local`   |
| ISATAP, global prefix, loopback          | `2a00:1450::5efe:7f00:1`                                                      | refused, `localhost`    |
| ISATAP, global prefix, private           | `2a00:1450::200:5efe:a00:1`                                                   | refused, `private-host` |
| ISATAP, global prefix, public            | `2a00:1450::200:5efe:808:808`                                                 | allowed                 |
| Unique local                             | `fc00::1`, `fd12:3456::1`                                                     | refused, `private-host` |
| Cloud metadata, unique local             | `fd00:ec2::254`                                                               | refused, `private-host` |
| Link-local                               | `fe80::1`, `FE80::1`                                                          | refused, `link-local`   |
| Link-local with a zone (resolver answer) | `fe80::1%en0`                                                                 | refused, `link-local`   |
| Site-local                               | `fec0::1`                                                                     | refused, `private-host` |
| Multicast                                | `ff02::1`                                                                     | refused, `private-host` |
| Unspecified                              | `::`, `0:0:0:0:0:0:0:0`                                                       | refused, `localhost`    |
| Loopback, every spelling                 | `::1`, `0:0:0:0:0:0:0:1`, `0000:0000:0000:0000:0000:0000:0000:0001`, `::0001` | refused, `localhost`    |
| Documentation                            | `2001:db8::1`, `3fff::1`                                                      | refused, `private-host` |
| Discard-only and dummy prefix            | `100::1`, `100:0:0:1::1`                                                      | refused, `private-host` |
| Benchmarking                             | `2001:2::1`                                                                   | refused, `private-host` |
| Retired ORCHID                           | `2001:10::1`                                                                  | refused, `private-host` |
| Segment routing                          | `5f00::1`                                                                     | refused, `private-host` |
| IETF block, globally reachable           | `2001:1::1`, `2001:3::1`, `2001:4:112::1`, `2001:30::1`                       | allowed                 |
| ORCHIDv2                                 | `2001:20::1`                                                                  | allowed                 |
| Public                                   | `2a00:1450:4007::1`, `2606:4700::1111`                                        | allowed                 |
| IPv4, every spelling of loopback         | `127.0.0.1`, `2130706433`, `0x7f000001`, `0177.0.0.1`, `127.1`                | refused, `localhost`    |
| IPv4, short private, metadata, any       | `10.1`, `169.254.169.254`, `100.100.100.200`, `0.0.0.0`                       | refused                 |
| IPv4, public                             | `8.8.8.8`                                                                     | allowed                 |

A name whose answers mix a public address with any refused row is refused, whatever the order of the answers. A URL host written with a zone id (`[fe80::1%25eth0]`) is not a valid URL and stays refused as `invalid-url`. With `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` listing the host, a row whose expected class is `localhost` or `private-host` is allowed, unless one of its judgements is `link-local` or a metadata address (the 6to4 metadata rows stay refused); the boot-time reading of that list refuses an entry written as any of the `link-local` rows.

### The egress an operator declares (-028 to -036)

The guard above refuses addresses an app should never reach. Some deployments need the opposite as well: a short list of the only hosts the app may call, and one fixed address its calls leave from, so a partner can allow-list it. Both belong to the deployment, not to the app, so both are environment variables.

**`SOVRIUM_EGRESS_ALLOW_HOSTS`** lists the only hosts an app-steered request may reach: an http, webhook, file or calendar-import step, an outgoing table webhook, a connection and its token exchanges, a link preview, remote media, the PDF renderer's remote assets, GIF search, the SMS sender, the MCP servers the agents use (-035), and the SFTP, FTP, SSH and outside database hosts the config names (DEC-2254, `transfer.md`, `ssh.md`, `external-sources.md`). An entry is an exact host name or IP address, or `*.` followed by a domain of at least two labels (`*.partner.example`), which allows every subdomain and never the domain itself. Names match in any case and with or without a trailing dot; a listed host is reached on any port. Every hop is judged, so a listed host cannot redirect elsewhere. The list adds to the guard and never relaxes it: a listed host that resolves to a private address is still refused unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists it too. A refused request is logged like the others (-021), with the reason `not-allowed-host`. Unset, nothing is restricted; an entry wider than one host or one domain, or a value made of separators only, refuses to start.

**`SOVRIUM_EGRESS_PROXY`** names the `http://` or `https://` proxy every such request leaves through (the MCP client's included, -036), credentials allowed (`http://user:password@proxy.internal:3128`). It overrides `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` for those requests and is never bypassed: if it cannot be reached, the request fails, it is not sent directly. Hosts `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists are the operator's own network and are reached directly. A name the instance cannot resolve itself is handed to the proxy, whose own DNS then decides where it goes, so the proxy must itself refuse private ranges. The agents' MCP servers are the exception: the client resolves a declared server's name itself, and one it cannot resolve is reported `unavailable` and sent nothing. SFTP, FTP, SSH and outside database connections leave directly. The proxy's password is never printed, in a log line or in a refusal at start.

**Outside both**: the instance's own infrastructure endpoints (the AI provider, the mail server, the storage endpoint, the database). The operator wrote them, and the app cannot steer them. The MCP servers of `MCP_CLIENT_SERVERS` are written by the operator too, but they are third parties the agents send app data to and take instructions from, so both variables apply to them.

**Oracle.** -035 and -036 run against a real MCP server that records what it receives (`startFakeMcpServer`), and -036's proxy is a listener that records each request line and answers 502, so a request that reached the server around the proxy is counted there and one that went through the proxy is counted on the proxy. As for -015 onward, every name leaves through the mock server acting as `HTTP_PROXY`, so a request the list wrongly lets through is delivered and counted. -032 boots with no `HTTP_PROXY`: `partner-hop.example` resolves nowhere, so only the declared proxy can carry it. -033's control restarts without the declared proxy and the same step arrives through `HTTP_PROXY`.

### Refusals are logged, and named hosts may reach a private address (-021 to -027)

**-021.** Every request an automation run makes and the guard refuses is logged once, at warning level, with the reason (`private-host`, `insecure-scheme`, `blocked-host`), the host, the automation, the run and the step. The path and the query string are left out: either can carry a token.

**-022 to -026.** `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` lifts the private-address refusal for every request. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists the hosts that may reach a private or loopback address, by exact name (any case, internationalised names in punycode) or by IP address, each optionally with `:port`. Nothing else is lifted for them: scheme and redirect rules still apply, each hop is judged by its own host, and a link-local or cloud metadata address (`169.254.0.0/16`, `fe80::/10`, `100.100.100.200`, `fd00:ec2::254`) stays refused when a listed name resolves to it. An entry with a wildcard, a network range or an impossible port refuses to start.

**-027.** Listing such an address by value can never take effect, so the entry refuses to start, naming it and saying it is never reachable, as a malformed entry does: an entry never silently opens nothing. A name is not resolved at boot, so a listed name that resolves to such an address is accepted and refused at request time (-024).

The specs reuse the resolver hint and the proxy of -015: `ledger-sidecar.test` and `payroll-sidecar.test` resolve to RFC 1918 addresses and `metadata-mirror.test` to the metadata address, and every request for a name leaves through the mock server, so one the guard wrongly lets through is delivered and counted.

### A name is judged by the address it resolves to (-015 to -020)

A name that spells nothing private — `intranet.example.com` — may resolve to a
private address. Every guarded request resolves each hop's name, refuses it
when any address is private, loopback or link-local, and sends the hop to the
address it checked, so a second answer
cannot differ from the first. A caller that must skip resolution spells it
`resolveHost: null` with a written reason. The browser action and the
document renderer's remote assets follow the same rule
(`APP-AUTOMATION-ACTION-BROWSER-SAFETY-017`,
`APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-017`), and so do file sources
(`APP-AUTOMATION-ACTION-FILE-SSRF-006`) and calendar feeds
(`APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-012`).

**The resolver stub.** A spec cannot rely on public DNS or on a hosts file.
`SOVRIUM_TEST_RESOLVE_HOST=name=address[,name=address]` makes the engine's own
resolver answer the listed names with the listed addresses and ask the machine
for every other name. It is honoured only while the deployment's address is
loopback (no public `BASE_URL` or bind host); -020 holds that a public address
makes the engine ignore it. A hint cannot weaken the guard on the request it
pins: the request goes to the address that was judged.

**Oracle.** On its own a stubbed name would make a missing guard look like a
refusal: the machine's resolver does not know it, so the request fails without
leaving. These servers therefore also send names through the mock server as an
HTTP proxy, so a request the guard wrongly lets through is delivered and
counted.

### The opt-out is read by value (API-SECURITY-OUTBOUND-SSRF-006)

`SOVRIUM_ALLOW_PRIVATE_OUTBOUND` relaxes the guard only when it is `1` or
`true` (any letter case), and it does so on every outbound path — the URL
check, redirect following and `sovrium init --from-url`. Any other non-empty
value refuses to start the server.
The master `SOVRIUM_ALLOW_INSECURE` follows the
same rule (`secure-cookies.md`).

### Importing a bundle (API-SECURITY-OUTBOUND-SSRF-014)

`sovrium init --from-bundle <https URL>` (ADR-036 amendment A1) is an outbound fetch whose
address comes from a link: a person clicks it in an email, and the desktop shell hands it to
the engine. It fetches through `fetchFollowingRedirects`, the guard `--from-url` and
`APP_SCHEMA` already use, so every hop is re-checked for https and for a private, loopback or
link-local target, at most five hops are followed, and each has a deadline. On top of that it
streams at most 25 MiB, counted as the bytes arrive.

The spec pins the first hop, the one the clicked link names. Its oracle is a raw TCP listener
that counts CONNECTIONS, not requests: a guard that refuses before dialling leaves the count at
zero, while a guard that is missing dials and the count moves even though the TLS handshake
then fails. A message assertion alone would pass on a refusal that came after the socket
opened. The control is the same command under the opt-out, where the connection does arrive.
Hops after the first are the shared walker's, already pinned by `CLI-INIT-REMOTE-013` to `-016`.

The bundle-publisher test key override (`SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS`) is honoured only
when the bundle came from a loopback host under the opt-out (`init.md`), so the guard and the
override share one boundary: a link that can reach a laptop from outside never reaches the key
override.

### The first three surfaces (-001 to -005)

**Webhooks.** The webhook action and the table-webhook dispatcher run
`validateOutboundUrl` before they send.

**AI base URL.** The address of the AI provider is the operator's, never the
app's: AppSchema refuses `baseUrl` on the ai actions with
`Unknown property 'baseUrl'`, and -004 pins that refusal.

**Image transform.** `file/transformImage` reads its source from storage, so a
`source` written as a URL is a storage key that matches nothing. -005 pins that
the step never reaches the network.

### The guard itself (-007 to -012)

Every outbound request goes through one guarded fetch (DEC-283):

- **An address is compared by value.** The guard compares the parsed 128-bit
  value of an IPv6 host and reads an embedded IPv4 address as that address
  (-007).
- **Ranges that reach no public network are refused**: carrier-grade NAT
  `100.64.0.0/10` (-011), `198.18.0.0/15`, `192.0.0.0/24`, multicast
  `224.0.0.0/4` and the reserved `240.0.0.0/4`, which the unit table covers.
- **Every redirect hop is judged.** A redirect is followed when every hop is
  permitted, and refused at the first hop that is not: an http action (-008,
  with its control), an outgoing table webhook (-009) and a connection
  operation (-010).
- **A response body is read up to the cap** and the rest is abandoned (-012).

**Oracle.** As above, the sink is the in-process mock server and the
assertion is that it recorded nothing on the internal path. A redirect spec
needs a first hop the guard accepts that still lands on loopback; every
literal a test machine can reach is private, and a `.localhost` name is
refused since -013, so that hop is the name `partner-hop.example` (RFC 2606:
it resolves nowhere). The server under test is booted with `HTTP_PROXY`
pointing at the mock server, which answers a proxied request from its path,
and with `NO_PROXY` keeping every loopback address direct, so the redirect's
`Location: http://127.0.0.1:…` is judged by the guard as written. Nothing
depends on a hosts file or a DNS server. Each redirect spec asserts that first
hop WAS made, so the absence on the second path cannot come from a first hop
that never happened.

**-013 — a `.localhost` name is loopback (DEC-307).** RFC 6761 reserves the whole
`.localhost` zone for loopback, and the macOS resolver answers
`anything.localhost` with `127.0.0.1`. The guard refuses, with reason
`localhost`, every name equal to `localhost` or ending in `.localhost`, compared
without letter case and with one trailing dot dropped, on the first URL and on
every redirect hop. -013's control sends the same three spellings with the
opt-out on and sees each one reach the mock, so its refusals are refusals of a
name that really lands on loopback.

**The message oracle reads errors only.** Every automation in this file is named
`ssrf-…`, so the `runText` helper reads the run's and the steps' errors, never
the whole run, whose name would match the pattern whatever the step reported.

### The operator's `AI_BASE_URL`

The guard does not judge the `AI_BASE_URL` env var.
The sovereignty default is local-first Ollama on `http://localhost:11434/v1` —
loopback, a blocked address class — so running `validateOutboundUrl` over the
operator's env var would break the primary intended deployment. Operator env is
a trust boundary; request data is not. That asymmetry is the contract.

### Oracle design (why a message assertion is not enough)

An unguarded fetch at a bogus target **also** errors — later, and for a
different reason. A message-only assertion cannot distinguish "refused to
connect" from "connected and got nonsense", and that distinction is the entire
security property.

So -003, -004 and -005 aim at the in-process **mock server on loopback** (itself
a blocked class) and assert `mockServer.getApiRequests()` recorded nothing on a
per-spec unique path, each paired with a control that the sink DOES record when
it should — same URL, same automation, opposite env, opposite outcome.

### Harness note (the vacuity trap in this suite)

`specs/global-setup.ts:366` sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` so the
webhook/http/upload suites can reach loopback helpers. Every blocking spec here
spawns its server with that flag **explicitly blanked**
(`{ env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }`), applied after the inherited
parent env. Omitting it leaves enforcement relaxed and every assertion passes
without testing anything.

### Implementation References

- **Guard**: `src/infrastructure/egress/validate-outbound-url.ts` (`validateOutboundUrl`), `src/infrastructure/process/security-posture.ts` (`isSsrfRelaxed`)
- **Guarded call sites**: `action-handlers/webhook.ts:152`, `action-handlers/http.ts:226`, `action-handlers/file/support.ts:155`, `infrastructure/webhooks/dispatcher.ts:53`, `infrastructure/config/remote-loader.ts:37`
- **Storage-only transform**: `src/application/use-cases/automations/action-handlers/file/advanced.ts:216-247`
- **Egress allow-list and proxy (-028 to -034)**: `src/domain/models/process-env/egress-allow-hosts.ts`, `src/domain/models/process-env/egress-proxy.ts` (the readings); the guard and the client that carry them are the implementation's
- **Bundle import (-014)**: `src/cli/commands/init/from-bundle-source.ts`, through `fetchFollowingRedirects` (`src/infrastructure/egress/follow-redirects.ts`)
- **E2E Spec**: `specs/security/outbound-ssrf-surfaces.spec.ts`
- **Posture overview**: `docs/user-stories/as-developer/security/README.md`

---

## Coverage Summary

| User Story                         | Title                                                  | Spec Count               | Status   |
| ---------------------------------- | ------------------------------------------------------ | ------------------------ | -------- |
| US-SECURITY-OUTBOUND-SSRF-SURFACES | Caller-supplied URLs cannot steer server-side requests | 40 @spec + 1 @regression | Complete |
