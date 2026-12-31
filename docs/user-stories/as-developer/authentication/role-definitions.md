# Role Definitions

> **Feature Area**: Authentication - Role Definitions
> **Schema**: `src/domain/models/app/auth/roles/`, `src/domain/models/app/auth/attributes.ts` (`auth.attributes`)
> **Decision**: DEC-1394 (values on the account), DEC-1412

---

## US-AUTH-ROLE-DEFINITIONS: Define custom roles and configure default role assignment

**As a** developer building a Sovrium app,
**I want to** define custom roles with hierarchy levels and configure which role new users receive by default,
**so that** I can use these roles consistently across table and field permissions while ensuring new users start with appropriate access.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: viewer
  roles:
    - name: editor
      description: 'Can edit content but not manage users'
      level: 30
    - name: moderator
      description: 'Can moderate comments and content'
      level: 20
```

### Built-in Roles

The following roles are always available without configuration:

| Role   | Level | Description                               |
| ------ | ----- | ----------------------------------------- |
| admin  | 80    | Can manage members and settings           |
| member | 40    | Standard access to organization resources |
| viewer | 10    | Read-only access                          |

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                 | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-ROLES-001                   | Built-in roles (admin=80, member=40, viewer=10) are always available                                                                                                                                                                                                                                      | ✅     |
| APP-AUTH-ROLES-002                   | Custom roles defined with `name`, optional `description`, optional `level`                                                                                                                                                                                                                                | ✅     |
| APP-AUTH-ROLES-003                   | Role names must be unique (no duplicates including built-in roles)                                                                                                                                                                                                                                        | ✅     |
| APP-AUTH-ROLES-004                   | Role names follow naming convention (lowercase, alphanumeric, hyphens)                                                                                                                                                                                                                                    | ✅     |
| APP-AUTH-ROLES-005                   | Hierarchy level determines role ordering (higher = more permissions)                                                                                                                                                                                                                                      | ✅     |
| APP-AUTH-ROLES-006                   | Roles used in table permissions are validated against defined roles                                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-ROLES-007                   | Schema validation error when table permission references undefined role                                                                                                                                                                                                                                   | ✅     |
| APP-AUTH-ROLES-008                   | Empty roles array is valid (only built-in roles available)                                                                                                                                                                                                                                                | ✅     |
| APP-AUTH-ROLES-009                   | `auth.defaultRole` accepts the built-in roles that do not administer the app (`member`, `viewer`)                                                                                                                                                                                                         | ✅     |
| APP-AUTH-ROLES-010                   | `auth.defaultRole` accepts custom role names (if defined in auth.roles)                                                                                                                                                                                                                                   | ✅     |
| APP-AUTH-ROLES-011                   | Default role defaults to `member` when not specified                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTH-ROLES-012                   | Schema validation error when defaultRole references undefined custom role                                                                                                                                                                                                                                 | ✅     |
| APP-AUTH-ROLES-013                   | A `defaultRole` that administers the app (`admin`, or a declared role as high) is refused at start, naming `auth.defaultRole`, the role, that every new account would administer the app, and to give new accounts a role such as `member`; with `member` the app starts and a newcomer joins as a member | ✅     |
| APP-AUTH-ACCOUNT-ATTRIBUTES-001      | A value an administrator sets on an account is read by a row rule and a page filter as `$currentUser.attributes.<name>`, and a changed value takes effect on the account's next request                                                                                                                   | ✅     |
| APP-AUTH-ACCOUNT-ATTRIBUTES-002      | An account with no value for an attribute reads no row under a rule comparing with it, whether the rule says equal, different or one of                                                                                                                                                                   | ✅     |
| APP-AUTH-ACCOUNT-ATTRIBUTES-003      | Only an administrator writes the values: the person's own sign-up and profile update keep none, any other caller is refused as at every administrator route, and a wrong type, an option the attribute lacks or an undeclared attribute is refused naming it and changes nothing                          | ✅     |
| APP-AUTH-ACCOUNT-ATTRIBUTES-004      | A rule or filter naming an undeclared attribute, an attribute declared twice and a single-select without options refuse to start and name it                                                                                                                                                              | ✅     |
| APP-AUTH-ACCOUNT-ATTRIBUTES-005      | An open realtime connection whose rows depend on an account's value is closed when an administrator changes that value, and carries no row the old value admitted after the change                                                                                                                        | ✅     |
| APP-AUTH-ACCOUNT-ATTRIBUTES-006      | A view filtered on `$currentUser.attributes.<name>` shows each account the rows its value admits and none to an account with no value, and a view filter naming an undeclared attribute refuses to start naming it                                                                                        | ✅     |
| APP-AUTH-ROLE-DEFINITIONS-REGRESSION | Role-definitions workflow completes successfully                                                                                                                                                                                                                                                          | ✅     |

### Values declared on the account (`auth.attributes`)

```yaml
auth:
  strategies:
    - type: emailAndPassword
  attributes:
    - name: region
      type: single-select
      options: [north, south]
    - name: cost_centre
      type: single-line-text
tables:
  - name: tickets
    fields:
      - name: title
        type: single-line-text
      - name: region
        type: single-select
        options: [north, south]
    permissions:
      read: authenticated
    rowLevelPermissions:
      read:
        when: { field: region, operator: eq, value: $currentUser.attributes.region }
```

- **Declared** with a `name` (a lowercase identifier), a `type` (`single-line-text`, `number`, `boolean`, or `single-select` with its `options`) and an optional `label`.
- **Written by an administrator only**, through `POST /api/auth/admin/set-user-attributes` with `{ userId, attributes }`; `null` clears a value. A wrong type, an option the attribute lacks or an undeclared attribute is refused with 400 naming it, and nothing changes. A signed-in caller who is not an administrator is answered 404, and a signed-out one as at every other administrator route. A sign-up or a profile update carrying `attributes` keeps none of it. Each change is an audit-log entry, `user.attributes.changed`.
- **Read** as `$currentUser.attributes.<name>` in a row rule and in a page data source's filter, and returned to the account itself under `user.attributes` in its session.
- **An unset value grants nothing**: a rule comparing with it admits no row, whatever the operator.
- **A change takes effect on the next request**, with no new sign-in.
- **The account's export carries the values, and its erasure removes them.**
- **Every reader resolves it (DEC-1412)**: every place that accepts `$currentUser.attributes.<name>` resolves it (a view's filters, the people a mention reaches, a form's option list), unset granting nothing, and the reference check covers a view's filters. A changed value closes the realtime connections whose rows it changes.

#### Unit-level contracts (covered by unit tests, not E2E)

- A value is changed only once its `user.attributes.changed` audit entry is stored; when the entry cannot be stored, the route answers an error and the account keeps its values.
- A single sign-on role mapping cannot write account values, whatever claim it reads: the sign-in input refuses the `attributes` field (a test pins it, so an upgrade of the authentication library that accepted it would fail).
- A mention's recipients and a form's option list resolved for a signed-in visitor read her values as a row rule does.

### Implementation References

- **Schema**: `src/domain/models/app/auth/roles/`
- **Schema**: `src/domain/models/app/auth/index.ts`
