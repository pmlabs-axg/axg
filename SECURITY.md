# Security Policy

## Supported Versions

Security fixes are applied to the latest released version (see `VERSION`) and the
current main branch.

## Reporting a Vulnerability

Please do not open public GitHub issues for security vulnerabilities.

Report vulnerabilities privately through GitHub Security Advisories
("Report a vulnerability" on the repository Security tab), or contact the
repository maintainers through the private channel listed for this project.
Include the affected version, a description of the issue, and steps to reproduce
(or a proof of concept) when possible. We will acknowledge the report and coordinate
a fix and disclosure timeline with you.

## Deployment Assumptions and Known Limitations

The gateway is designed for a single-node deployment behind a trusted network or a
reverse proxy. The following are known limitations in the current release; plan your
deployment around them:

- **Management API is unauthenticated.** The Python control plane exposes
  `/register/*`, `/guard/*`, and `/topology/*` (and related endpoints) on port
  `50001` without built-in authentication. Do not expose port `50001` directly to
  untrusted networks. The bundled nginx on port `10001` proxies `/agent-api/` (to
  `50001 /`) and `/guard/` (to `50001 /guard/`), so port `10001` must equally be
  restricted to a trusted network or protected by an authenticating reverse proxy.
- **Management API listens on all interfaces by default.** The server starts with
  `host="::"` on port `50001`, binding both IPv4 and IPv6 interfaces. Rely on host
  firewalls, container network policies, or an authenticating reverse proxy to
  restrict access.
- **Wildcard CORS.** The management API (`Access-Control-Allow-Origin: *`) and the
  generated MCP route CORS policies use `allowOrigins: "*"`. CORS is a browser
  cross-origin convenience only and is not an access control boundary.
- **No built-in TLS.** Traffic between clients, the reverse proxy, and the gateway
  is plaintext unless terminated by an external TLS proxy.
- **Guard webhook bindings.** The PII mask webhook (`50010`) and LLM safety check
  webhook (`50011`) default to `127.0.0.1`; overriding `FLASK_HOST` to a non-loopback
  address exposes them without authentication.
- **Local secret storage.** `/opt/agentgw/src/init/.env` (mounted at
  `/app/src/init/.env`) contains `DB_PASSWORD` in plaintext. Keep the file `600` and
  never commit it to the repository.
- **Public default DID WBA signing key.** The binary embeds a default secp256k1
  private key (`src-agentgateway/crates/agentgateway/src/protocol_converter/key-1_private.pem`)
  that the A2A ¡ú ANP converter uses as a fallback when `ANP_DID_PRIVATE_KEY_BASE64`
  and `ANP_DID_PRIVATE_KEY_PATH` are unset, along with a default `ANP_DID`. This key
  is shipped in the public source tree and must be treated as publicly known. Before
  using A2A/ANP conversion in production, configure a deployment-specific key
  (`ANP_DID_PRIVATE_KEY_BASE64` or `ANP_DID_PRIVATE_KEY_PATH`), `ANP_DID`, and
  `ANP_DID_VERIFICATION_METHOD`; do not use the built-in fallback identity for
  production traffic.

## Planned Hardening

The following items are deliberate deferrals in the current release and are tracked
for a future revision. They are documented here so deployments do not rely on
behavior that is expected to change:

- Built-in authentication for the management API (`/register/*`, `/guard/*`,
  `/topology/*` and related endpoints).
- A narrower default listen address for the management API instead of `host="::"`.
- Configurable, non-wildcard CORS origins for the management API and generated MCP
  routes.
- Explicit per-deployment review of the default A2A/ANP DID constant, which must be
  kept in sync with the Rust-side constant in
  `src-agentgateway/crates/agentgateway/src/protocol_converter/a2a_to_anp.rs`.
