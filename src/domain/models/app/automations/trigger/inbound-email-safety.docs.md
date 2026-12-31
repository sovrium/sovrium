# Inbound Email Safety

> A relayed sender is a claim until your mail server verifies it, an agent acting on mail waits for a person, and a message never picks where the app sends.

Use when the person asks: "only act on mail really from our clients", "can someone email the app to delete everything?", "let the agent create tickets from emails without asking", "reply to whoever wrote".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: INBOUND_MAIL_TOKEN }]
automations:
  - name: client-requests
    trigger:
      type: email
      source: { type: relay, token: $env.INBOUND_MAIL_TOKEN }
      authservId: mx.riverside.example # your server's name in Authentication-Results
      agentAllow: [record.create, record.update] # these writes skip approval
    actions:
      - name: onlyVerified
        type: filter
        operator: continue
        props:
          condition:
            conditions:
              [{ field: '{{trigger.data.sender.verified}}', operator: equals, value: true }]
```

## Constraints on the sender

- `from` is what the message says. `sender.verified` is `true` only when the trigger declares `authservId` and the topmost `Authentication-Results` under that name reports `dmarc=pass`. Test it before a step that trusts the sender.
- Your mail server must strip incoming `Authentication-Results` headers under its own name (RFC 8601), or a sender can forge a pass. A header under any other name verifies nothing.

## Constraints on agents

- In a run mail started, and every run it starts, each `ai/agent` call that writes or leaves the app waits for a person's approval, whatever `approval.mode` says. Reads run.
- Held: record and state writes, `http.request`, `email.send`, `auth.*`, `file.upload`, `file.delete`, `code.runTypescript`, `browser.use` and every MCP tool. Run: `record.read`, `record.list`, `state.get`, `state.list`, the file reads, `manual.*` and `ai.*`.
- `agentAllow: [record.create, record.update]` lets those two writes run at once; no other entry is accepted. The run history marks such runs `origin: { kind: 'mail', rootRunId }`.
- Approving runs that one call; a held call expires after the agent's approval `timeout`. Nothing continues the agent's turn: a person does the rest, or the next message starts a new run.

## Constraints on destinations

- A step never sends to a destination read from the message: `email/send` recipients, `auth/inviteUser`, `notification/sms` numbers, or the host of an `http` or `webhook` URL. Write it in the step, use `$env`, or read it from a record the app already held.
- Refused at validation: an `email/send` whose `to`, `cc`, `bcc` or `replyTo` reads `trigger.data`, including through a `$ref` template.
- At run time the step sends nothing and fails with `MESSAGE_DERIVED_DESTINATION`, then follows its `onError`.
- In a `code` step, these `context.actions` calls send nothing, whatever the destination, and reject with `message-derived-destination`: `email.*`, `http.*`, `webhook.*`, a connection's, `auth.inviteUser`, `signature.send`, `notification.sms`, `notification.create`, `ssh.command`, `transfer.*`, `browser.run`, `browser.agent`, `calendar.importIcs` and `computer.open`. So does a file read at a web address: a `file` call whose `source` is one, a `document` or `pdf` call given `{ url }`, or a `document` call with `allowRemoteAssets: true`. A file the app holds reads as usual. The rule covers a call inside a loop or a branch the code builds, and a named action. Declare the call as a later step.
- A `signature/send` signer read from a record the run created or updated is refused before any invitation.
- Every message such a run sends carries `Auto-Submitted: auto-generated`.

## Prove it live

Relay a message with a forged sender: the run stops at `onlyVerified`. `sovrium validate` refuses an `email/send` with `to: '{{trigger.data.from.address}}'`.
