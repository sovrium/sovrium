# Action Templates as MCP Tools

> **Feature Area**: AI - MCP - Server (Actions)
> **Schema**: `src/domain/models/app/actions/action-template.ts`
> **E2E Spec**: `specs/ai/mcp/server-actions.spec.ts`

## US-AI-MCP-SERVER-ACTIONS: An action template is never an MCP tool

**As a** developer,
**I want to** keep action templates as building blocks that automations call, never something an AI client can run directly,
**so that** nothing an AI does over MCP reaches further than what its user may do through the API, and a template's email, HTTP and connection steps never run with the app's authority on behalf of anyone who asks (DEC-1741).

### How It Works

Action templates declared in `app.actions[]` are reusable, named, parameterized actions (e.g. `send-invoice`, `notify-slack`), invoked from automations through `$ref`.

**Why they are not tools.** Under the rule that an AI does exactly what its user can do, a tool must be bounded by a permission the user already has. A template has no permission of its own: no REST route runs one by name, and its non-record steps (email, HTTP, a connection) act with the app's credentials. A template offered as a tool would have nothing to decide who may run it. Tables and manual automations both have such a permission (table permissions, the trigger's `requiredRole`), so they are tools.

**To offer one to an AI**: call the template from a manual automation and set that automation's `requiredRole`. The automation is then a tool for exactly the accounts that may start it (`server-automations.md`).

**`aiAccess` is refused.** A config that declares it on an action template is refused at validation, the message naming the key as removed and pointing at the manual automation that replaces it.

### Configuration Example

```yaml
actions:
  - name: send-invoice
    variables:
      to: ''
      invoice_id: ''
    action:
      type: email
      operator: send
      props:
        to: $to
        subject: 'Invoice #$invoice_id'
        body: '<p>Your invoice is ready.</p>'

automations:
  - name: send-invoice
    description: Send an invoice email to one recipient.
    trigger:
      type: manual
      requiredRole: admin
    actions:
      - name: send
        $ref: send-invoice
        $vars:
          to: '{{trigger.data.to}}'
          invoice_id: '{{trigger.data.invoice_id}}'
```

An admin's AI is offered `crm_automation_send_invoice`; no `crm_action_send_invoice` exists for anyone.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                          | Status |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ACTIONS-001 | An action template is never an MCP tool: no `{app}_action_{name}` tool is in any caller's `tools/list`, an admin's included, and `tools/call` by that name answers `-32601` `Tool not found: <name>` and runs nothing              | ✅     |
| APP-AI-MCP-ACTIONS-017 | A manual automation that calls an action template is a tool for exactly the accounts its trigger admits: called by an admin's AI it runs the template once, and a member's AI is neither offered it nor able to call it (`-32601`) | ✅     |

### E2E Spec File

- `specs/ai/mcp/server-actions.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/actions/action-template.ts`
- **Decision**: DEC-022 (MCP server availability via env vars); DEC-1741 (action templates are not tools)
