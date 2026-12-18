use crate::protocol_converter::llm_client::{ToolDefinition, ToolProtocol};
use anyhow::Context;
use base64::{engine::general_purpose, Engine as _};
use k256::ecdsa::signature::Signer;
use k256::ecdsa::{Signature as K256Signature, SigningKey as Secp256k1SigningKey};
use k256::pkcs8::DecodePrivateKey;
use sec1::DecodeEcPrivateKey;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;
use tracing::{debug, info, warn};
use url::Url; // Required for URL parsing

use crate::protocol_converter::trace_support::{clip, step as trace_step};

/// Timeout for fetching ANP discovery / interface documents.
fn anp_http_timeout_secs() -> u64 {
    std::env::var("ANP_HTTP_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(60) // Increased from 15s to 60s for external API calls
}

/// Auth header value forwarded to the ANP agent (e.g. "Bearer <token>" or a
/// pre-built DID WBA Authorization header). Empty means no auth header set.
/// Only used as a fallback when DID WBA client credentials are not configured.
fn anp_auth_header() -> String {
    std::env::var("ANP_AUTH_HEADER").unwrap_or_default()
}

/// DID WBA client credentials used to sign every outbound ANP request.
///
/// The hosted DID document (https://69df9f7b.did-multi-1.pages.dev/did.json)
/// declares an `EcdsaSecp256k1VerificationKey2019` verification method, so the
/// private key must be the matching secp256k1 key.
///
/// Configuration (all via environment):
///   ANP_DID                     - client DID
///                                 (default "did:wba:did-multi-2.pages.dev:agentgateway",
///                                  the DID hosted for this gateway)
///   ANP_DID_VERIFICATION_METHOD - verification method id (default "key-1",
///                                 matching the `#key-1` method in the DID doc)
///   ANP_DID_PRIVATE_KEY_BASE64  - base64 (std/url-safe, padded or not) of the
///                                 secp256k1 key as a 32-byte scalar, PKCS#8 DER
///                                 or SEC1 DER
///   ANP_DID_PRIVATE_KEY_PATH    - alternative: path to a PEM ("PRIVATE KEY" /
///                                 "EC PRIVATE KEY") or DER key file
const DEFAULT_ANP_DID: &str = "did:wba:did-multi-2.pages.dev:agentgateway";

/// DID WBA private key embedded at compile time from the `key-1_private.pem`
/// colocated with this module, so a drop-in binary replacement runs without
/// mounted key files or env vars. `ANP_DID_PRIVATE_KEY_BASE64`,
/// `ANP_DID_PRIVATE_KEY_PATH` and on-disk default files still take precedence,
/// so the key can be rotated without a rebuild. NOTE: anyone holding the
/// binary can extract the key -- distribute it only to trusted environments.
static EMBEDDED_DID_PRIVATE_KEY: &[u8] = include_bytes!("key-1_private.pem");

struct DidWbaCredentials {
    did: String,
    verification_method: String,
    signing_key: Secp256k1SigningKey,
}

static DID_WBA_CREDS: std::sync::OnceLock<Option<DidWbaCredentials>> = std::sync::OnceLock::new();

/// Return the gateway's own ANP client DID.
///
/// This is the DID used to sign outbound ANP requests, regardless of whether
/// a private key is actually loaded.
pub fn gateway_anp_did() -> String {
    std::env::var("ANP_DID")
        .ok()
        .map(|d| d.trim().to_string())
        .filter(|d| !d.is_empty())
        .unwrap_or_else(|| DEFAULT_ANP_DID.to_string())
}

fn did_wba_credentials() -> Option<&'static DidWbaCredentials> {
    DID_WBA_CREDS
        .get_or_init(|| {
            let did = gateway_anp_did();
            let verification_method = std::env::var("ANP_DID_VERIFICATION_METHOD")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "key-1".to_string());
            let key_bytes = match load_did_private_key() {
                Ok(b) => b,
                Err(e) => {
                    warn!("ANP DID private key could not be loaded: {e}");
                    return None;
                },
            };
            // Accept a raw 32-byte secp256k1 scalar directly; otherwise try
            // PKCS#8 DER first, then SEC1 ("EC PRIVATE KEY") DER. The three
            // decoders return different error types (signature::Error /
            // pkcs8::Error / sec1::Error), so errors are stringified to unify
            // the branch types.
            let signing_key = if key_bytes.len() == 32 {
                Secp256k1SigningKey::from_slice(&key_bytes).map_err(|e| e.to_string())
            } else {
                Secp256k1SigningKey::from_pkcs8_der(&key_bytes)
                    .map_err(|e| e.to_string())
                    .or_else(|_| {
                        Secp256k1SigningKey::from_sec1_der(&key_bytes).map_err(|e| e.to_string())
                    })
            };
            let signing_key = match signing_key {
                Ok(k) => k,
                Err(e) => {
                    warn!("Failed to parse ANP DID private key (expected a 32-byte secp256k1 scalar, PKCS#8 or SEC1 DER): {e}");
                    return None;
                },
            };
            info!(
                "ANP DID WBA client authentication enabled for DID {} (secp256k1, verification method {})",
                did, verification_method
            );
            Some(DidWbaCredentials {
                did,
                verification_method,
                signing_key,
            })
        })
        .as_ref()
}

fn load_did_private_key() -> anyhow::Result<Vec<u8>> {
    if let Ok(b64) = std::env::var("ANP_DID_PRIVATE_KEY_BASE64") {
        let v = b64.trim();
        for engine in [
            &general_purpose::URL_SAFE_NO_PAD,
            &general_purpose::URL_SAFE,
            &general_purpose::STANDARD_NO_PAD,
            &general_purpose::STANDARD,
        ] {
            if let Ok(bytes) = engine.decode(v) {
                return Ok(bytes);
            }
        }
        anyhow::bail!("ANP_DID_PRIVATE_KEY_BASE64 is not valid base64");
    }
    if let Ok(path) = std::env::var("ANP_DID_PRIVATE_KEY_PATH") {
        let raw = std::fs::read(&path)
            .with_context(|| format!("Failed to read ANP_DID_PRIVATE_KEY_PATH: {path}"))?;
        if raw.starts_with(b"-----BEGIN") {
            let parsed = pem::parse(&raw)
                .with_context(|| format!("Failed to parse PEM key file: {path}"))?;
            return Ok(parsed.contents().to_vec());
        }
        return Ok(raw);
    }
    // Fallback: default key file colocated with the converter module. Tried
    // relative to the working directory first, then via the source-tree path
    // baked in at compile time (works when running on the build host).
    for candidate in [
        "key-1_private.pem".to_string(),
        "protocol_converter/key-1_private.pem".to_string(),
        format!("{}/src/protocol_converter/key-1_private.pem", env!("CARGO_MANIFEST_DIR")),
    ] {
        let Ok(raw) = std::fs::read(&candidate) else {
            continue;
        };
        info!("Loaded ANP DID private key from default location: {candidate}");
        if raw.starts_with(b"-----BEGIN") {
            let parsed = pem::parse(&raw)
                .with_context(|| format!("Failed to parse PEM key file: {candidate}"))?;
            return Ok(parsed.contents().to_vec());
        }
        return Ok(raw);
    }
    // Final fallback: the key embedded into the binary at compile time, so a
    // drop-in binary replacement works with no extra files or env vars.
    let raw = EMBEDDED_DID_PRIVATE_KEY;
    info!("Loaded ANP DID private key embedded in the binary");
    if raw.starts_with(b"-----BEGIN") {
        let parsed = pem::parse(raw).context("Failed to parse embedded PEM key")?;
        return Ok(parsed.contents().to_vec());
    }
    Ok(raw.to_vec())
}

/// Build a per-request DID WBA Authorization header following the official ANP
/// legacy DID-WBA scheme. The verifier rebuilds the signed payload from only
/// the `did`/`nonce`/`timestamp` header fields plus the server's own
/// `service_domain` (the request Host with the port stripped), so the payload
/// is exactly four JCS-canonical fields: `{aud, did, nonce, timestamp}`. The
/// HTTP method, URL and body are NOT part of the signed payload.
fn build_did_wba_header(creds: &DidWbaCredentials, _method: &str, url: &str, _body: &[u8]) -> String {
    // 64 hex chars of randomness from two v4 UUIDs (avoids a direct rand dep).
    let nonce = format!(
        "{}{}",
        hex::encode(uuid::Uuid::new_v4().as_bytes()),
        hex::encode(uuid::Uuid::new_v4().as_bytes())
    );
    let timestamp = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    // Backticks sometimes leak into target URLs from config; strip them before
    // deriving the service domain.
    let url_clean = url.trim().trim_matches('`');
    // service_domain is the bare host WITHOUT the port (the server middleware
    // takes Host.split(":")[0]). Url::host_str() already excludes the port.
    let service_domain = Url::parse(url_clean)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_string()))
        .unwrap_or_else(|| url_clean.to_string());
    // JCS canonical (RFC 8785): keys sorted lexicographically, compact, no
    // whitespace. Insertion order below is already sorted
    // (aud < did < nonce < timestamp); serde_json preserves it under
    // preserve_order and re-sorts otherwise, so the output is canonical either
    // way. All values are ASCII (DID/IP/hex/RFC3339) needing no extra escaping.
    let payload = json!({
        "aud": service_domain,
        "did": creds.did.as_str(),
        "nonce": nonce,
        "timestamp": timestamp,
    })
    .to_string();
    debug!("DID WBA canonical payload to sign: {}", payload);

    // The SDK signs ECDSA over SHA-256 of the canonical payload, i.e. the
    // message being ECDSA-signed is SHA-256(canonical). k256's `sign` hashes
    // its input with SHA-256 before ECDSA, so feeding the content hash yields
    // ECDSA(SHA-256(SHA-256(canonical))) — matching the Python/Rust verifier.
    // The signature is the raw 64-byte r||s form, base64url (no pad).
    let content_hash = Sha256::digest(payload.as_bytes());
    let signature: K256Signature = creds.signing_key.sign(&content_hash);
    let signature_b64 = general_purpose::URL_SAFE_NO_PAD.encode(signature.to_bytes());
    format!(
        "DIDWba v=\"1.1\", did=\"{}\", nonce=\"{}\", timestamp=\"{}\", verification_method=\"{}\", signature=\"{}\"",
        creds.did, nonce, timestamp, creds.verification_method, signature_b64
    )
}

/// Resolve the Authorization header for one outbound ANP request. Per-request
/// DID WBA signing takes precedence; the static ANP_AUTH_HEADER is only a
/// fallback for legacy/development setups.
fn resolve_auth_header(method: &str, url: &str, body: &[u8]) -> Option<String> {
    if let Some(creds) = did_wba_credentials() {
        return Some(build_did_wba_header(creds, method, url, body));
    }
    let static_header = anp_auth_header();
    if static_header.is_empty() {
        None
    } else {
        Some(static_header)
    }
}

/// Only http(s) URLs may be contacted; anything else is rejected up-front to
/// avoid SSRF via non-HTTP schemes (file:, gopher:, ...).
fn validate_http_url(url: &str) -> anyhow::Result<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        anyhow::bail!("ANP URL must use the http(s) scheme: {}", url);
    }
    Ok(())
}

/// The JSON-RPC endpoint path under the agent base URL.
fn anp_rpc_path() -> String {
    std::env::var("ANP_RPC_PATH").unwrap_or_else(|_| "/agent/rpc".to_string())
}

/// Resolved endpoints for one ANP agent, keyed by its discover (ad.json) URL.
#[derive(Debug, Clone)]
struct AnpEndpoints {
    rpc_url: String,
}

/// Outbound ANP client: wraps the LLM-parsed structured call into the ANP
/// protocol. Mirrors `A2AToMCPConverter`, but for the ANP agent network:
///   - discovery doc   GET  <base>/agent/ad.json
///   - method call     POST <base>/agent/rpc              (JSON-RPC 2.0)
#[derive(Clone)]
pub struct A2AToANPConverter {
    http_client: reqwest::Client,
    endpoints: Arc<RwLock<HashMap<String, AnpEndpoints>>>,
    /// Cache of resolved tool schemas per ad_url, keyed by raw method name.
    /// Used to validate and normalise LLM-generated parameters before
    /// dispatching the ANP RPC call.
    tool_schemas: Arc<RwLock<HashMap<String, HashMap<String, Value>>>>,
}

impl A2AToANPConverter {
    pub fn new() -> Self {
        // Startup marker: proves whether the running binary contains the
        // servers[0].url auto-discovery build, and whether ANP_RPC_PATH is
        // visible to this process.
        info!(
            "A2AToANPConverter init: build={}@{}, auto-discovery=servers[0].url, ANP_RPC_PATH env={:?}, effective fallback path={}",
            option_env!("AGENTGATEWAY_BUILD_buildVersion").unwrap_or("unknown"),
            option_env!("AGENTGATEWAY_BUILD_buildGitRevision").unwrap_or("unknown"),
            std::env::var("ANP_RPC_PATH"),
            anp_rpc_path(),
        );
        Self {
            http_client: reqwest::Client::builder()
                .timeout(Duration::from_secs(anp_http_timeout_secs()))
                .build()
                .expect("Failed to create HTTP client for ANP"),
            endpoints: Arc::new(RwLock::new(HashMap::new())),
            tool_schemas: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Return the resolved endpoints for `ad_url`, discovering them on first use.
    /// Discovery fetches ad.json to read the interfaces' `servers` field.
    async fn get_or_discover_endpoints(&self, ad_url: &str) -> anyhow::Result<AnpEndpoints> {
        validate_http_url(ad_url)?;
        {
            let endpoints = self.endpoints.read().await;
            if let Some(ep) = endpoints.get(ad_url) {
                debug!("[ANP-CALL] endpoint cache hit for {}: rpc_url={}", ad_url, ep.rpc_url);
                return Ok(ep.clone());
            }
        }
        debug!("[ANP-CALL] endpoint cache miss for {}, running discovery", ad_url);

        // Box the discovery future: it now performs HTTP, and boxing keeps the
        // outer request-handler future within its compile-time size budget.
        let endpoints = Box::pin(self.discover(ad_url)).await?;
        let mut cache = self.endpoints.write().await;
        cache.insert(ad_url.to_string(), endpoints.clone());
        Ok(endpoints)
    }

    /// Drop the cached endpoints for `ad_url` so the next call re-discovers
    /// them. Used after transport/HTTP failures that may indicate the agent
    /// moved its endpoints.
    async fn evict_endpoints(&self, ad_url: &str) {
        let mut cache = self.endpoints.write().await;
        cache.remove(ad_url);
    }

    /// Resolve an ad.json URL into its RPC endpoint. Auto-discovers the endpoint
    /// from the interfaces' OpenRPC `servers[0].url`; falls back to the
    /// configured/default `ANP_RPC_PATH` when no interface declares one.
    async fn discover(&self, ad_url: &str) -> anyhow::Result<AnpEndpoints> {
        match self.discover_rpc_url(ad_url).await {
            Ok(Some(rpc_url)) => {
                info!("Discovered ANP RPC endpoint for {}: {} (from servers)", ad_url, rpc_url);
                return Ok(AnpEndpoints { rpc_url });
            },
            Ok(None) => {
                info!("ANP auto-discovery for {}: no interface declared servers[0].url", ad_url);
            },
            Err(e) => warn!("ANP RPC auto-discovery failed for {}: {}", ad_url, e),
        }
        let rpc_url = format!("{}{}", Self::base_url(ad_url), anp_rpc_path());
        info!(
            "Discovered ANP RPC endpoint for {}: {} (fallback, ANP_RPC_PATH env={:?})",
            ad_url,
            rpc_url,
            std::env::var("ANP_RPC_PATH")
        );
        Ok(AnpEndpoints { rpc_url })
    }

    /// Fetch ad.json and extract the RPC endpoint from the first interface's
    /// OpenRPC `servers[0].url`. Returns None when no interface declares one.
    async fn discover_rpc_url(&self, ad_url: &str) -> anyhow::Result<Option<String>> {
        let ad_doc = self.get_json(ad_url).await?;
        if let Some(interfaces) = ad_doc.get("interfaces").and_then(Value::as_array) {
            info!(
                "ANP discovery for {}: ad.json has {} interface(s)",
                ad_url,
                interfaces.len()
            );
            for interface in interfaces {
                if let Some(doc) = self.interface_openrpc_doc(interface, ad_url).await? {
                    if let Some(rpc_url) = Self::rpc_url_from_doc(&doc, ad_url) {
                        return Ok(Some(rpc_url));
                    }
                    info!("ANP discovery: interface doc has no usable servers[0].url");
                }
            }
        } else {
            info!("ANP discovery for {}: ad.json has no interfaces array", ad_url);
        }
        Ok(None)
    }

    /// Convert an ad.json URL into its origin (`scheme://host[:port]`).
    fn base_url(url: &str) -> String {
        let full = Self::normalize_anp_url(url);
        let after_proto = full
            .strip_prefix("https://")
            .or_else(|| full.strip_prefix("http://"))
            .unwrap_or(full.as_str());
        let end = after_proto.find('/').unwrap_or(after_proto.len());
        let scheme = if full.starts_with("https://") {
            "https://"
        } else {
            "http://"
        };
        format!("{}{}", scheme, &after_proto[..end])
    }

    async fn get_json(&self, url: &str) -> anyhow::Result<Value> {
        let url = Self::normalize_anp_url(url);
        debug!("[ANP-CALL] GET {url}");
        let mut req = self.http_client.get(&url);
        if let Some(auth) = resolve_auth_header("GET", &url, &[]) {
            req = req.header("Authorization", auth);
        }
        let response = req
            .send()
            .await
            .context(format!("Failed to GET {}", url))?;
        let status = response.status();
        debug!("[ANP-CALL] GET {url} -> {status}");
        if !status.is_success() {
            // Keep the upstream body in debug logs only; never propagate it to
            // the A2A client (it may contain internal network details).
            let body = response.text().await.unwrap_or_default();
            debug!("ANP GET {url} failed with {status}, upstream body: {body}");
            anyhow::bail!("ANP GET {} returned upstream status {}", url, status.as_u16());
        }
        let body = response
            .json::<Value>()
            .await
            .context(format!("Failed to parse JSON from {}", url))?;
        debug!("[ANP-CALL] GET {url} -> OK({} bytes)", body.to_string().len());
        Ok(body)
    }

    /// Fetch the plan of a single ANP agent into a list of `ToolDefinition`s,
    /// ready to be handed to the LLM intent recogniser. `prefix` (the ANP target
    /// name) is prepended to each method so tools from different ANP agents (and
    /// from MCP) cannot collide.
    ///
    /// This implementation reads the ad.json directly, extracting methods from
    /// the `interfaces` array (embedded `content` or external `url` references).
    pub async fn fetch_tools(&self, ad_url: &str, prefix: &str) -> anyhow::Result<Vec<ToolDefinition>> {
        // 1. Fetch ad.json
        let ad_doc = self.get_json(ad_url).await?;
        info!("Fetched ad.json from {}, parsing interfaces", ad_url);

        // 1a. Extract global schemas from ad.json (some ANP docs declare
        //     components.schemas at the top level rather than inside each
        //     interface doc).
        let global_schemas = ad_doc.get("components").and_then(|c| c.get("schemas")).cloned();
        if global_schemas.is_some() {
            info!("Found global components.schemas in ad.json");
        }

        // 2. Walk each interface doc once, extracting both the OpenRPC methods
        //    (for tools) and the `servers[0].url` (for the RPC endpoint).
        let mut tools = Vec::new();
        let mut rpc_url: Option<String> = None;
        let mut schema_map: HashMap<String, Value> = HashMap::new();
        if let Some(interfaces) = ad_doc.get("interfaces").and_then(Value::as_array) {
            for interface in interfaces {
                match self.interface_openrpc_doc(interface, ad_url).await {
                    Ok(Some(doc)) => {
                        if let Some(methods) = doc.get("methods").and_then(Value::as_array) {
                            for method in methods {
                                if let Ok(tool) =
                                    self.tool_from_method(method, ad_url.to_string(), prefix, &doc, global_schemas.as_ref())
                                {
                                    // Cache the resolved input_schema keyed by raw method name
                                    // so execute_rpc can normalise parameters later.
                                    if let Some(raw_name) = method.get("name").and_then(Value::as_str) {
                                        schema_map.insert(raw_name.to_string(), tool.input_schema.clone());
                                    }
                                    tools.push(tool);
                                }
                            }
                        }
                        if rpc_url.is_none() {
                            rpc_url = Self::rpc_url_from_doc(&doc, ad_url);
                        }
                    },
                    Ok(None) => {},
                    Err(e) => {
                        warn!("Failed to load an interface doc: {}", e);
                    },
                }
            }
        }

        // 2a. Cache the tool schemas for this ad_url
        {
            let mut schemas = self.tool_schemas.write().await;
            schemas.insert(ad_url.to_string(), schema_map);
        }

        // 3. Cache the discovered RPC endpoint (from `servers[0].url`), falling
        //    back to the configured/default path when no interface declares one.
        let (rpc_url, source) = match rpc_url {
            Some(u) => (u, "servers[0].url"),
            None => (
                format!("{}{}", Self::base_url(ad_url), anp_rpc_path()),
                "fallback ANP_RPC_PATH",
            ),
        };
        info!(
            "Resolved ANP RPC endpoint for {}: {} (source: {}, ANP_RPC_PATH env={:?})",
            ad_url,
            rpc_url,
            source,
            std::env::var("ANP_RPC_PATH")
        );
        {
            let mut cache = self.endpoints.write().await;
            cache.insert(ad_url.to_string(), AnpEndpoints { rpc_url });
        }

        info!("Loaded {} tools from ANP ad.json {}", tools.len(), ad_url);
        Ok(tools)
    }

    /// Return the full OpenRPC document for one ad.json `interfaces` entry,
    /// resolving embedded `content`, directly-embedded `methods`, or an external
    /// `interface`/`url` reference. Returns None when the entry has no usable doc.
    async fn interface_openrpc_doc(
        &self,
        interface: &Value,
        base_url: &str,
    ) -> anyhow::Result<Option<Value>> {
        // 1. Embedded content (inline OpenRPC document)
        if let Some(content) = interface.get("content") {
            if content.get("methods").is_some() || content.get("servers").is_some() {
                return Ok(Some(content.clone()));
            }
        }

        // 2. Methods/servers embedded directly on the interface object
        if interface.get("methods").is_some() || interface.get("servers").is_some() {
            return Ok(Some(interface.clone()));
        }

        // 3. External interface document URL. Standard ANP ad.json names this
        //    field `interface`; legacy documents may use `url`.
        for field in &["interface", "url"] {
            if let Some(url_str) = interface.get(*field).and_then(Value::as_str) {
                let full_url = Self::resolve_url(url_str, base_url)?;
                debug!("Fetching external interface {} from {}", field, full_url);
                let doc = self.get_json(&full_url).await?;
                debug!(
                    "Fetched interface doc from {}: components.schemas keys = {:?}",
                    full_url,
                    doc.get("components")
                        .and_then(|c| c.get("schemas"))
                        .and_then(|s| s.as_object())
                        .map(|s| s.keys().collect::<Vec<_>>())
                );
                return Ok(Some(doc));
            }
        }

        Ok(None)
    }

    /// Extract the JSON-RPC endpoint from an OpenRPC document's `servers[0].url`,
    /// resolved against the ad.json URL (so `localhost` refs point at the real
    /// ANP host). Returns None when the document declares no servers.
    fn rpc_url_from_doc(doc: &Value, ad_url: &str) -> Option<String> {
        let url = doc
            .get("servers")?
            .as_array()?
            .first()?
            .get("url")?
            .as_str()?;
        let resolved = Self::resolve_url(url, ad_url).ok();
        info!(
            "ANP servers[0].url={} resolved against {} -> {:?}",
            url, ad_url, resolved
        );
        resolved
    }

    /// Normalize URLs sourced from config/ANP docs: strip surrounding whitespace,
    /// backticks and trailing commas that leak into serialized target strings.
    fn normalize_anp_url(raw: &str) -> String {
        raw.trim().trim_matches('`').trim_end_matches(',').trim().to_string()
    }

    /// Resolve a possibly relative URL against the base ANP ad.json URL.
    /// If the URL is absolute but points to localhost/127.0.0.1/0.0.0.0, replace
    /// the host and port with those from the base URL, so that external interface
    /// documents are fetched from the actual ANP service address.
    fn resolve_url(url: &str, base: &str) -> anyhow::Result<String> {
        let url = Self::normalize_anp_url(url);
        let base = Self::normalize_anp_url(base);
        if url.starts_with("http://") || url.starts_with("https://") {
            // Parse base and target as Url
            let base_url = Url::parse(&base)
                .with_context(|| format!("Invalid base URL: {}", base))?;
            let mut target_url = Url::parse(&url)
                .with_context(|| format!("Invalid target URL: {}", url))?;

            // 0.0.0.0 in ANP docs means "all interfaces", treat like localhost
            let target_host = target_url.host_str().unwrap_or("");
            if target_host == "localhost" || target_host == "127.0.0.1" || target_host == "0.0.0.0" {
                if let Some(base_host) = base_url.host_str() {
                    // Replace host
                    target_url
                        .set_host(Some(base_host))
                        .map_err(|_| anyhow::anyhow!("Failed to set host"))?;
                    // Replace port if base has one
                    if let Some(port) = base_url.port() {
                        target_url
                            .set_port(Some(port))
                            .map_err(|_| anyhow::anyhow!("Failed to set port"))?;
                    } else {
                        // Remove port if base has none
                        let _ = target_url.set_port(None);
                    }
                    info!("Resolved URL from {} to {}", url, target_url);
                }
            }
            return Ok(target_url.to_string());
        }

        // Relative path handling
        let base_trimmed = base.trim_end_matches('/');
        let base_dir = if base_trimmed.ends_with(".json") {
            if let Some(last_slash) = base_trimmed.rfind('/') {
                &base_trimmed[..=last_slash]
            } else {
                base_trimmed
            }
        } else {
            base_trimmed
        };
        let relative = url.trim_start_matches('/');
        Ok(format!("{}/{}", base_dir, relative))
    }

    /// Inline a param schema's local `$ref: #/components/schemas/Name` using the
    /// OpenRPC document's components.schemas, so the LLM sees the concrete
    /// object shape instead of an opaque pointer. Falls back to a
    /// case-insensitive name match: some ANP docs declare `RoomQuery` but
    /// reference `#/components/schemas/query`.
    ///
    /// This version recursively resolves nested `$ref`s.  When a `$ref` cannot
    /// be resolved from the local interface doc, it also tries the global
    /// `components.schemas` from the top-level ad.json.  If both fail it falls
    /// back to a generic `object` schema inferred from the `$ref` name so the
    /// LLM still knows the parameter is an object.
    fn resolve_schema_refs_with_global(
        schema: Value,
        doc: &Value,
        global_doc: Option<&Value>,
    ) -> Value {
        Self::resolve_schema_refs_recursive_with_global(schema, doc, global_doc, 0)
    }

    fn resolve_schema_refs_recursive_with_global(
        schema: Value,
        doc: &Value,
        global_doc: Option<&Value>,
        depth: usize,
    ) -> Value {
        // Prevent infinite recursion on circular references
        if depth > 10 {
            return schema;
        }

        let Some(ref_str) = schema.get("$ref").and_then(Value::as_str) else {
            // No $ref at this level; recurse into object properties if present
            return Self::resolve_nested_schema_refs_with_global(schema, doc, global_doc, depth);
        };

        let Some(name) = ref_str.strip_prefix("#/components/schemas/") else {
            return schema;
        };

        // Try local doc first, then global doc, then infer.
        debug!(
            "Attempting to resolve $ref '{}' in local doc (components.schemas keys: {:?}) and global doc",
            ref_str,
            doc.get("components")
                .and_then(|c| c.get("schemas"))
                .and_then(|s| s.as_object())
                .map(|s| s.keys().collect::<Vec<_>>())
        );
        let resolved = Self::lookup_schema_in_doc(name, doc)
            .or_else(|| {
                debug!("Local lookup failed for '{}', trying global doc", name);
                global_doc.and_then(|g| {
                    debug!(
                        "Global doc components.schemas keys: {:?}",
                        g.get("components")
                            .and_then(|c| c.get("schemas"))
                            .and_then(|s| s.as_object())
                            .map(|s| s.keys().collect::<Vec<_>>())
                    );
                    Self::lookup_schema_in_doc(name, g)
                })
            });

        match resolved {
            Some(mut target) => {
                // Preserve a description written at the $ref site.
                if target.get("description").is_none() {
                    if let Some(d) = schema.get("description").cloned() {
                        target["description"] = d;
                    }
                }
                debug!("Resolved schema $ref {} to a concrete object schema: {}", ref_str, target);
                // Recursively resolve any nested $refs inside the resolved schema
                Self::resolve_schema_refs_recursive_with_global(target, doc, global_doc, depth + 1)
            },
            None => {
                // Cannot resolve from either doc; infer a reasonable schema
                warn!(
                    "Unresolved schema $ref {}; inferring object schema from ref name",
                    ref_str
                );
                Self::infer_schema_from_ref_name(name, &schema)
            },
        }
    }

    /// Look up a schema name in a single document's `components.schemas`.
    fn lookup_schema_in_doc(name: &str, doc: &Value) -> Option<Value> {
        debug!("lookup_schema_in_doc: name='{}'", name);
        debug!("lookup_schema_in_doc: doc.components = {:?}", doc.get("components"));

        let components = doc.get("components")?;
        debug!("lookup_schema_in_doc: components = {:?}", components);

        let schemas_value = components.get("schemas")?;
        debug!("lookup_schema_in_doc: schemas value = {:?}", schemas_value);

        let schemas = schemas_value.as_object()?;
        debug!(
            "Looking up schema '{}' in doc; available keys: {:?}",
            name,
            schemas.keys().collect::<Vec<_>>()
        );

        // Try exact match first
        if let Some(v) = schemas.get(name) {
            info!("Found schema '{}' by exact match", name);
            return Some(v.clone());
        }

        // Try case-insensitive match (only useful when lengths match)
        let found = schemas
            .iter()
            .find(|(k, _)| {
                let matches = k.eq_ignore_ascii_case(name);
                debug!("Comparing '{}' with '{}': matches={}", k, name, matches);
                matches
            });
        if let Some((k, v)) = found {
            info!("Found schema '{}' by case-insensitive match for '{}'", k, name);
            return Some(v.clone());
        }

        // Try substring match: some ANP docs reference `#/components/schemas/query`
        // but define `RoomQuery`.  A case-insensitive substring match handles
        // this common documentation inconsistency without hard-coding names.
        let name_lower = name.to_lowercase();
        let found = schemas
            .iter()
            .find(|(k, _)| {
                let k_lower = k.to_lowercase();
                let matches = k_lower.contains(&name_lower) || name_lower.contains(&k_lower);
                debug!("Substring comparing '{}' with '{}': matches={}", k, name, matches);
                matches
            });
        if let Some((k, v)) = found {
            info!(
                "Found schema '{}' by substring match for '{}'",
                k, name
            );
            return Some(v.clone());
        }

        None
    }

    /// Recursively resolve `$ref`s inside object properties and array items.
    fn resolve_nested_schema_refs_with_global(
        mut schema: Value,
        doc: &Value,
        global_doc: Option<&Value>,
        depth: usize,
    ) -> Value {
        // Resolve nested $refs inside "properties"
        if let Some(props) = schema.get_mut("properties").and_then(Value::as_object_mut) {
            for (_, v) in props.iter_mut() {
                let resolved = Self::resolve_schema_refs_recursive_with_global(
                    v.clone(), doc, global_doc, depth + 1,
                );
                *v = resolved;
            }
        }
        // Resolve nested $refs inside "items" (array schemas)
        if let Some(items) = schema.get_mut("items") {
            let resolved = Self::resolve_schema_refs_recursive_with_global(
                items.clone(), doc, global_doc, depth + 1,
            );
            *items = resolved;
        }
        // Resolve nested $refs inside "allOf" / "anyOf" / "oneOf"
        for key in ["allOf", "anyOf", "oneOf"] {
            if let Some(arr) = schema.get_mut(key).and_then(Value::as_array_mut) {
                for v in arr.iter_mut() {
                    let resolved = Self::resolve_schema_refs_recursive_with_global(
                        v.clone(), doc, global_doc, depth + 1,
                    );
                    *v = resolved;
                }
            }
        }
        schema
    }

    /// Infer a reasonable JSON schema from a `$ref` name when the actual
    /// definition is missing. This prevents the LLM from seeing an opaque
    /// `$ref` pointer and generating a wrong-type parameter. The inference is
    /// deliberately generic (a free-form object): no business-specific shapes
    /// are hard-coded here, so it stays correct for any ANP agent.
    fn infer_schema_from_ref_name(ref_name: &str, original: &Value) -> Value {
        let mut inferred = json!({
            "type": "object",
            "properties": {},
            "additionalProperties": true
        });

        // Preserve description from the original $ref site
        if let Some(d) = original.get("description").cloned() {
            inferred["description"] = d;
        }
        debug!(
            "Inferred generic object schema for unresolved $ref: #/components/schemas/{}",
            ref_name
        );
        inferred
    }

    /// Convert an OpenRPC method object into a ToolDefinition.
    fn tool_from_method(
        &self,
        method: &Value,
        ad_url: String,
        prefix: &str,
        doc: &Value,
        global_schemas: Option<&Value>,
    ) -> anyhow::Result<ToolDefinition> {
        let raw_name = method
            .get("name")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("ANP method missing name"))?;

        // Namespace the tool name with the ANP target name, e.g. `anp-demo_hello`,
        // so that MCP tools and tools from other ANP agents cannot collide.
        let name = if prefix.trim().is_empty() {
            raw_name.to_string()
        } else {
            format!("{}_{}", prefix.trim(), raw_name)
        };

        let description = method
            .get("description")
            .and_then(Value::as_str)
            .map(|s| s.to_string())
            .unwrap_or_default();

        // Build a JSON-Schema object from the OpenRPC `params` array.
        let mut properties = serde_json::Map::new();
        let mut required = Vec::new();
        if let Some(params) = method.get("params").and_then(Value::as_array) {
            for p in params {
                if let Some(pname) = p.get("name").and_then(Value::as_str) {
                    let raw_schema = p
                        .get("schema")
                        .cloned()
                        .unwrap_or_else(|| json!({ "type": "string" }));
                    debug!(
                        "Resolving schema for param '{}': raw={}",
                        pname, raw_schema
                    );
                    let mut schema = Self::resolve_schema_refs_with_global(raw_schema, doc, global_schemas);
                    debug!(
                        "Resolved schema for param '{}': {}",
                        pname, schema
                    );
                    if schema.get("description").is_none() {
                        if let Some(pd) = p.get("description").and_then(Value::as_str) {
                            schema["description"] = json!(pd);
                        }
                    }
                    properties.insert(pname.to_string(), schema);
                    if p.get("required").and_then(Value::as_bool).unwrap_or(false) {
                        required.push(json!(pname.to_string()));
                    }
                }
            }
        }

        let input_schema = json!({
            "type": "object",
            "properties": properties,
            "required": required
        });

        // For ANP tools the stored target is the ad_url (used to re-resolve the
        // rpc endpoint at call time); `protocol_method` is the raw method name.
        Ok(ToolDefinition {
            name,
            description,
            input_schema,
            target: ad_url,
            protocol: ToolProtocol::Anp,
            protocol_method: raw_name.to_string(),
        })
    }

    /// Invoke a structured method on the ANP agent via JSON-RPC 2.0.
    pub async fn execute_rpc(
        &self,
        ad_url: &str,
        method_name: &str,
        parameters: &Value,
        trace: &str,
    ) -> anyhow::Result<Value> {
        let endpoints = self.get_or_discover_endpoints(ad_url).await?;
        info!(
            "[ANP-CALL] method={} target={} rpc_url={}",
            method_name, ad_url, endpoints.rpc_url
        );
        debug!("[ANP-CALL] raw params={}", parameters);

        // Normalise LLM-generated parameters against the cached tool schema.
        let params = self.normalize_parameters(ad_url, method_name, parameters).await;
        debug!("[ANP-CALL] normalized params={}", params);

        // 使用 json! 宏构建请求体，保持键顺序为 jsonrpc, id, method, params
        let request = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": method_name,
            "params": params
        });

        let body_bytes = serde_json::to_vec(&request).unwrap_or_default();
        debug!(
            "ANP RPC request body: {}",
            String::from_utf8_lossy(&body_bytes)
        );

        let mut req = self
            .http_client
            .post(&endpoints.rpc_url)
            .header("Content-Type", "application/json")
            .body(body_bytes.clone());

        // 官方 ANP 方案从完整 rpc_url 提取 host（去端口）作为 service_domain
        let auth_header = resolve_auth_header("POST", &endpoints.rpc_url, &body_bytes);
        if let Some(auth) = &auth_header {
            req = req.header("Authorization", auth.clone());
        }

        trace_step(
            trace,
            "SEND",
            &format!(
                "forwarded_to_anp_agent rpc_url={} did_wba_signed={}",
                endpoints.rpc_url,
                auth_header.is_some()
            ),
        );

        let result = self.send_rpc(req, &endpoints.rpc_url, trace).await;
        if result.is_err() {
            self.evict_endpoints(ad_url).await;
        }
        result
    }

    /// Normalise LLM-generated parameters against the tool's input_schema.
    /// Ensures required fields exist, adds missing defaults, and coerces
    /// types where safe (e.g. string -> object when the schema demands an
    /// object but the LLM produced a string).
    ///
    /// The logic is fully schema-driven: it reads the resolved `input_schema`
    /// (which already contains the concrete `RoomQuery` definition after
    /// `$ref` resolution) and uses its `properties` / `required` fields to
    /// validate and fix the LLM-generated parameters.
    async fn normalize_parameters(&self, ad_url: &str, method_name: &str, params: &Value) -> Value {
        let schemas = self.tool_schemas.read().await;
        let Some(agent_schemas) = schemas.get(ad_url) else {
            debug!("No cached schemas for {}; passing params through", ad_url);
            return params.clone();
        };
        let Some(schema) = agent_schemas.get(method_name) else {
            debug!("No cached schema for method {} on {}; passing params through", method_name, ad_url);
            return params.clone();
        };

        let mut normalized = params.clone();

        // ---- schema-driven validation / coercion ----
        let Some(props) = schema.get("properties").and_then(Value::as_object) else {
            return normalized;
        };
        let required: Vec<&str> = schema
            .get("required")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();

        let Some(params_obj) = normalized.as_object_mut() else {
            return normalized;
        };

        // Process each top-level parameter (e.g. "query")
        for (pname, pschema) in props {
            let ptype = pschema.get("type").and_then(Value::as_str).unwrap_or("string");
            let current = params_obj.get(pname);

            // Fill in missing required fields with sensible defaults
            if current.is_none() && required.contains(&pname.as_str()) {
                let default = Self::default_value_for_type(ptype, pschema);
                debug!(
                    "[ANP-CALL] auto-filled missing required param '{}' with default: {}",
                    pname, default
                );
                params_obj.insert(pname.clone(), default);
                continue;
            }

            // Coerce mismatched types where safe
            if let Some(val) = current {
                let coerced = Self::coerce_type(val, ptype, pname);
                if coerced != *val {
                    let actual_type = match val {
                        Value::String(_) => "string",
                        Value::Number(_) => "number",
                        Value::Bool(_) => "boolean",
                        Value::Object(_) => "object",
                        Value::Array(_) => "array",
                        Value::Null => "null",
                    };
                    debug!(
                        "[ANP-CALL] coerced param '{}' from {} to {}: {} -> {}",
                        pname, actual_type, ptype, val, coerced
                    );
                    params_obj.insert(pname.clone(), coerced);
                }
            }

            // If this parameter is itself an object (e.g. RoomQuery), recurse
            // into its properties to fix nested fields.
            if ptype == "object" {
                if let Some(obj) = params_obj.get_mut(pname).and_then(Value::as_object_mut) {
                    Self::normalize_object_fields(obj, pschema);
                }
            }
        }

        normalized
    }

    /// Recursively normalise fields inside a JSON object based on its schema.
    /// Handles missing required fields, type coercion, and default values.
    fn normalize_object_fields(obj: &mut serde_json::Map<String, Value>, schema: &Value) {
        let Some(props) = schema.get("properties").and_then(Value::as_object) else {
            return;
        };
        let required: Vec<&str> = schema
            .get("required")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();

        for (fname, fschema) in props {
            let ftype = fschema.get("type").and_then(Value::as_str).unwrap_or("string");
            let current = obj.get(fname);

            // Fill missing required fields with schema-driven defaults
            if current.is_none() && required.contains(&fname.as_str()) {
                let default = Self::default_value_for_type(ftype, fschema);
                debug!(
                    "[ANP-CALL] auto-filled missing required field '{}' with default: {}",
                    fname, default
                );
                obj.insert(fname.clone(), default);
                continue;
            }

            // Coerce existing fields to the correct type
            if let Some(val) = current {
                let coerced = Self::coerce_type(val, ftype, fname);
                if coerced != *val {
                    let actual_type = match val {
                        Value::String(_) => "string",
                        Value::Number(_) => "number",
                        Value::Bool(_) => "boolean",
                        Value::Object(_) => "object",
                        Value::Array(_) => "array",
                        Value::Null => "null",
                    };
                    debug!(
                        "[ANP-CALL] coerced field '{}' from {} to {}: {} -> {}",
                        fname, actual_type, ftype, val, coerced
                    );
                    obj.insert(fname.clone(), coerced);
                }
            }

            // Recurse into nested objects
            if ftype == "object" {
                if let Some(nested) = obj.get_mut(fname).and_then(Value::as_object_mut) {
                    Self::normalize_object_fields(nested, fschema);
                }
            }
        }
    }

    /// Produce a default value for a given JSON Schema type.
    /// If the schema declares a `default`, use it.  Otherwise fall back to a
    /// neutral type-appropriate placeholder; no business-specific values are
    /// fabricated here (a wrong guessed value is worse than a neutral one).
    fn default_value_for_type(ptype: &str, pschema: &Value) -> Value {
        // 1. Schema-declared default wins
        if let Some(d) = pschema.get("default") {
            return d.clone();
        }

        // 2. Neutral type-driven defaults
        match ptype {
            "string" => json!(""),
            "integer" => json!(0),
            "number" => json!(0.0),
            "boolean" => json!(false),
            "array" => json!([]),
            "object" => json!({}),
            _ => json!(null),
        }
    }

    /// Coerce a JSON value to the expected schema type.
    fn coerce_type(val: &Value, expected_type: &str, _pname: &str) -> Value {
        match (expected_type, val) {
            ("string", Value::String(_)) => val.clone(),
            ("string", Value::Number(n)) => json!(n.to_string()),
            ("string", Value::Bool(b)) => json!(b.to_string()),
            ("string", Value::Object(_)) | ("string", Value::Array(_)) => json!(val.to_string()),
            ("integer", Value::Number(n)) if n.is_i64() => val.clone(),
            ("integer", Value::Number(n)) if n.is_f64() => json!(n.as_f64().unwrap_or(0.0) as i64),
            ("integer", Value::String(s)) => json!(s.parse::<i64>().unwrap_or(0)),
            ("number", Value::Number(_n)) => val.clone(),
            ("number", Value::String(s)) => json!(s.parse::<f64>().unwrap_or(0.0)),
            ("boolean", Value::Bool(_)) => val.clone(),
            ("boolean", Value::String(s)) => json!(s == "true" || s == "1"),
            ("object", Value::Object(_)) => val.clone(),
            ("object", Value::String(s)) => {
                // LLM sometimes wraps the object in a JSON string
                serde_json::from_str(s).unwrap_or_else(|_| json!({ "raw": s }))
            },
            ("array", Value::Array(_)) => val.clone(),
            ("array", Value::String(s)) => {
                serde_json::from_str(s).unwrap_or_else(|_| json!([s]))
            },
            _ => val.clone(),
        }
    }

    async fn send_rpc(
        &self,
        req: reqwest::RequestBuilder,
        rpc_url: &str,
        trace: &str,
    ) -> anyhow::Result<Value> {
        let send_start = std::time::Instant::now();
        let response = req
            .send()
            .await
            .context("Failed to send ANP RPC request")?;

        let status = response.status();
        info!("[ANP-CALL] POST {} -> {}", rpc_url, status);
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            debug!("ANP RPC {rpc_url} failed with {status}, upstream body: {body}");
            anyhow::bail!(
                "ANP RPC {} returned upstream status {}",
                rpc_url,
                status.as_u16()
            );
        }

        trace_step(
            trace,
            "RECV",
            &format!(
                "received_anp_response status={} took={}ms",
                status.as_u16(),
                send_start.elapsed().as_millis()
            ),
        );

        let parsed: Value = response
            .json()
            .await
            .context("Failed to parse ANP RPC response")?;

        if let Some(error) = parsed.get("error") {
            let error_msg = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Unknown ANP error");
            let error_code = error.get("code").and_then(Value::as_i64).unwrap_or(-1);
            // Truncate upstream error text so it cannot be used to smuggle
            // large or sensitive payloads back to the A2A client.
            let safe_msg: String = error_msg.chars().take(200).collect();
            anyhow::bail!("ANP RPC error {}: {}", error_code, safe_msg);
        }

        trace_step(
            trace,
            "DECODE",
            &format!(
                "decoded_anp_response result={}",
                clip(&parsed.to_string(), 300)
            ),
        );
        debug!("ANP RPC succeeded");
        Ok(parsed)
    }
}

impl Default for A2AToANPConverter {
    fn default() -> Self {
        Self::new()
    }
}
