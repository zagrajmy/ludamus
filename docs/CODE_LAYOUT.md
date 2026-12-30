# Code Layout

> Historical reference from the two-backend checkout. Use
> [current verification commands](LOCAL_DEV.md) for Rust.
> Legacy commands require the [0214 checkout].

[0214 checkout]: https://github.com/zagrajmy/ludamus/tree/b44151cbc1d23e31d9c74e3a139bd5f3509c3f13

## URL structure

### Pages

Nouns, with slash in the end.

- **url:** `/{namespace}/({subnamespace}/)?{page}/{subpage}/`
- **template:** `/{namespace}/({subnamespace}/)?{page}/{subpage}.html`
- **view:** `({subnamespace})?{Page}{Subpage}PageView`

### Actions

Verbs, `do` prefix on page level, no slash in the end.

- **url:** `/{namespace}/({subnamespace}/)?({page}/{subpage}/)?do/{action}/{subaction}`
- **template:** none
- **view:** `({subnamespace})?({Page}{Subpage})?{Action}ActionView`

### Component

Nouns, `parts` prefix on page level, no slash in the end.

- **url:** `/{namespace}/({subnamespace}/)?({page}/{subpage}/)?parts/{part}`
- **template:** `/{namespace}/({subnamespace}/)?({page}/{subpage}/)?parts/{part}.html`
- **view:** `({subnamespace})?({Page}{Subpage})?{part}ComponentView`

### Machine endpoints

Non-browser protocol endpoints (JSON-RPC, webhooks) are exempt from the
page/action grammar: noun with trailing slash, `EndpointView` suffix.
Currently only `/mcp/` (see [docs/agents/mcp.md](agents/mcp.md)).
