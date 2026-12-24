//! Django's MCP server (`docs/agents/mcp.md`): the maintainer endpoint `/mcp/` and the
//! organizer endpoint `/mcp/organizer/`, stateless JSON-RPC over HTTP with Bearer tokens.

pub(crate) mod args;
pub(crate) mod json;
pub(crate) mod oauth;
pub(crate) mod protocol;
pub(crate) mod tokens;
pub(crate) mod tools;
pub(crate) mod upload;
