use http::{Request, header, Response as HttpResponse, StatusCode};
use serde_json::Value;
use tracing::warn;
use crate::http::{Body, Response, filters};
use crate::json;
use crate::types::agent::{AnpPolicy, TrustedDidsPolicy};

/// Well-known discovery endpoints that must be reachable without credentials.
/// Kept in a single shared helper so every gateway auth policy (ANP DID
/// validation and request-level oidc/jwt/basic/api-key) exempts the same set of
/// public discovery paths, instead of hardcoding them per-module.
pub(crate) fn is_public_discovery_path(path: &str) -> bool {
    path.ends_with("/.well-known/agent-card.json")
        || path.ends_with("/.well-known/agent.json")
        || path.ends_with("/ad.json")
}

/// Check if a path should be exempt from authentication
fn is_exempt_path(path: &str) -> bool {
    // A2A/ANP public discovery endpoints must never require credentials.
    if is_public_discovery_path(path) {
        return true;
    }

    // Exact match
    if path == "/favicon.ico" || path == "/health" || path == "/docs" {
        return true;
    }

    // Wildcard: */ad.json (ends with /ad.json)
    if path.ends_with("/ad.json") {
        return true;
    }

    // Wildcard: /info/* (starts with /info/)
    if path.starts_with("/info/") {
        return true;
    }

    false
}

/// Validate request against global config.trustedDids whitelist
///
/// This function checks if the request should be authenticated against
/// the global config.trustedDids whitelist.
///
/// Logic:
/// 1. If config.trustedDids is NOT configured - zero trust, reject all (403)
/// 2. If config.trustedDids IS configured:
///    a. No Authorization header -> 401 Unauthorized
///    b. DIDWba format -> extract DID and check against whitelist
///       - Match: pass
///       - No match: 403 Forbidden
///    c. Bearer format -> reject (401). A Bearer API key is only trusted on an
///       ANP backend when the route's apiKey policy validated it; such requests
///       carry validated Claims and skip this check entirely (see the ANP
///       validation block in httpproxy.rs). A Bearer token reaching this
///       validator was never validated, i.e. the A2A client has not been
///       authorized to access the ANP agent.
///    d. Other formats -> 403 Forbidden
pub async fn validate_global_trusted_dids(
    path: &str,
    auth_header: Option<&str>,
) -> Result<(), Response> {
    // Read from global state (async lock)
    let global_state = crate::state_manager::GLOBAL_TRUSTED_DIDS.read().await;
    let global_trusted_dids = global_state.as_ref();

    // Step 1: Check exempt paths
    if is_exempt_path(path) {
        tracing::debug!("Path {} is exempt from authentication", path);
        return Ok(());
    }

    // Step 2: Check if config.trustedDids is configured
    let trusted_dids = match global_trusted_dids {
        Some(dids) => dids,
        None => {
            warn!("config.trustedDids not configured, applying zero-trust policy");
            let resp: Response = HttpResponse::builder()
                .status(StatusCode::FORBIDDEN)
                .body(Body::from("Authentication required but not configured"))
                .unwrap()
                .into();
            return Err(resp);
        }
    };

    // If configured but empty, also apply zero trust
    if trusted_dids.is_empty() {
        warn!("config.trustedDids is empty, applying zero-trust policy");
        let resp: Response = HttpResponse::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Body::from("Authentication required but whitelist is empty"))
            .unwrap()
            .into();
        return Err(resp);
    }

    // Step 3: Check Authorization header
    let auth_header = match auth_header {
        Some(header) => header,
        None => {
            warn!("ANP request missing Authorization header");
            let resp: Response = HttpResponse::builder()
                .status(StatusCode::UNAUTHORIZED)
                .body(Body::from("Missing Authorization header"))
                .unwrap()
                .into();
            return Err(resp);
        }
    };

    // Step 4: Check authentication format
    if auth_header.starts_with("DIDWba ") {
        // DIDWba format: extract and validate DID
        let did = extract_did_from_header(auth_header);
        match did {
            Some(did_value) => {
                if trusted_dids.contains(&did_value) {
                    tracing::debug!("DID {} passed global trusted DIDs validation", did_value);
                    Ok(())
                } else {
                    warn!("ANP request with untrusted DID: {}", did_value);
                    let resp: Response = HttpResponse::builder()
                        .status(StatusCode::FORBIDDEN)
                        .body(Body::from(format!("Untrusted DID: {}", did_value)))
                        .unwrap()
                        .into();
                    Err(resp)
                }
            },
            None => {
                warn!("Failed to extract DID from DIDWba Authorization header");
                let resp: Response = HttpResponse::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(Body::from("Invalid DIDWba format: missing did field"))
                    .unwrap()
                    .into();
                Err(resp)
            }
        }
    } else if auth_header.starts_with("Bearer ") {
        // Bearer format: the API key was not validated by any apiKey policy,
        // so the client is not authorized to access this ANP agent.
        warn!("ANP request with unvalidated Bearer token; A2A client not authorized for this ANP backend");
        let resp: Response = HttpResponse::builder()
            .status(StatusCode::UNAUTHORIZED)
            .body(Body::from("API key is not authorized to access this ANP agent; authorize the A2A client first"))
            .unwrap()
            .into();
        Err(resp)
    } else {
        // Other formats: reject
        warn!("ANP request with unsupported Authorization format");
        let resp: Response = HttpResponse::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Body::from("Unsupported authentication format"))
            .unwrap()
            .into();
        Err(resp)
    }
}

/// Extract DID value from Authorization header
/// Returns the complete DID string (e.g., "did:wba:didhost.cc:public")
fn extract_did_from_header(auth_header: &str) -> Option<String> {
    // Find did="..." pattern
    if let Some(did_start) = auth_header.find("did=\"") {
        let start = did_start + 5; // skip 'did="'
        if let Some(end) = auth_header[start..].find('"') {
            return Some(auth_header[start..start + end].to_string());
        }
    }
    None
}

/// Validate request against route-level policies.trustedDids whitelist
///
/// This function checks if the request should be authenticated against
/// the route-level policies.trustedDids whitelist.
///
/// Logic:
/// 1. If policies.trustedDids is NOT configured - pass through; the global
///    config.trustedDids validation already ran upstream and governs access.
/// 2. If policies.trustedDids IS configured:
///    a. No Authorization header -> 401 Unauthorized
///    b. DIDWba format -> extract DID and check against route whitelist
///       - Match: pass
///       - No match: 403 Forbidden
///    c. Bearer format -> reject (401). A Bearer API key is only trusted on an
///       ANP backend when the route's apiKey policy validated it; such requests
///       carry validated Claims and skip this check entirely (see the ANP
///       validation block in httpproxy.rs). A Bearer token reaching this
///       validator was never validated, i.e. the A2A client has not been
///       authorized to access the ANP agent.
///    d. Other formats -> 403 Forbidden
pub fn validate_route_trusted_dids(
    req: &Request<Body>,
    route_trusted_dids: Option<&TrustedDidsPolicy>,
) -> Result<(), Response> {

    // Step 0: Check exempt paths
    let path = req.uri().path();
    if is_exempt_path(path) {
        tracing::debug!("Path {} is exempt from authentication", path);
        return Ok(());
    }

    // Step 1: Check if policies.trustedDids is configured. When it is not,
    // defer to the global config.trustedDids validation that already ran
    // upstream instead of rejecting everything at the route level.
    let route_policy = match route_trusted_dids {
        Some(policy) => policy,
        None => {
            tracing::debug!("policies.trustedDids not configured; global validation already applied");
            return Ok(());
        }
    };

    // If configured but dids is empty, also apply zero trust
    if route_policy.dids.is_empty() {
        warn!("policies.trustedDids.dids is empty, applying zero-trust policy");
        let resp: Response = HttpResponse::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Body::from("Route policy whitelist is empty"))
            .unwrap()
            .into();
        return Err(resp);
    }

    // Step 2: Check Authorization header
    let auth_header = match req.headers().get(header::AUTHORIZATION) {
        Some(header) => header.to_str().ok(),
        None => {
            warn!("ANP request missing Authorization header at route level");
            let resp: Response = HttpResponse::builder()
                .status(StatusCode::UNAUTHORIZED)
                .body(Body::from("Missing Authorization header"))
                .unwrap()
                .into();
            return Err(resp);
        }
    };

    let auth_header = auth_header.unwrap_or("");

    // Step 3: Check authentication format
    if auth_header.starts_with("DIDWba ") {
        // DIDWba format: extract and validate DID against route whitelist
        let did = extract_did_from_header(auth_header);
        match did {
            Some(did_value) => {
                // Extract DID strings from route policy
                let route_dids: Vec<String> = route_policy.dids.iter()
                    .map(|entry| entry.did.clone())
                    .collect();

                if route_dids.contains(&did_value) {
                    tracing::debug!("DID {} passed route-level trusted DIDs validation", did_value);
                    Ok(())
                } else {
                    warn!("ANP request with untrusted DID at route level: {}", did_value);
                    let resp: Response = HttpResponse::builder()
                        .status(StatusCode::FORBIDDEN)
                        .body(Body::from(format!("DID not allowed by route policy: {}", did_value)))
                        .unwrap()
                        .into();
                    Err(resp)
                }
            },
            None => {
                warn!("Failed to extract DID from DIDWba Authorization header at route level");
                let resp: Response = HttpResponse::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(Body::from("Invalid DIDWba format: missing did field"))
                    .unwrap()
                    .into();
                Err(resp)
            }
        }
    } else if auth_header.starts_with("Bearer ") {
        // Bearer format: the API key was not validated by any apiKey policy,
        // so the client is not authorized to access this ANP agent.
        warn!("ANP request with unvalidated Bearer token at route level; A2A client not authorized for this ANP backend");
        let resp: Response = HttpResponse::builder()
            .status(StatusCode::UNAUTHORIZED)
            .body(Body::from("API key is not authorized to access this ANP agent; authorize the A2A client first"))
            .unwrap()
            .into();
        Err(resp)
    } else {
        // Other formats: reject
        warn!("ANP request with unsupported Authorization format at route level");
        let resp: Response = HttpResponse::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Body::from("Unsupported authentication format"))
            .unwrap()
            .into();
        Err(resp)
    }
}

pub async fn apply_to_request(_: &AnpPolicy, req: &mut Request<Body>) -> RequestType {
    classify_request(req).await
}

async fn classify_request(req: &mut Request<Body>) -> RequestType {
	let path = req.uri().path();
	match (req.method(), path) {
		(m, _) if m == http::Method::GET && path.ends_with(".json") => {
			let uri = req
				.extensions()
				.get::<filters::OriginalUrl>()
				.map(|u| u.0.clone())
				.unwrap_or_else(|| req.uri().clone());
			RequestType::AgentDiscovery(uri)
		},
		_ => RequestType::Unknown,
	}
}

#[derive(Debug, Clone, Default)]
pub enum RequestType {
	#[default]
	Unknown,
	AgentDiscovery(http::Uri),
}

pub async fn apply_to_response(
	pol: Option<&AnpPolicy>,
	anp_type: RequestType,
	resp: &mut Response,
	gateway_base_url: &str,
) -> anyhow::Result<()> {
	if pol.is_none() {
		return Ok(());
	};

	match anp_type {
		RequestType::AgentDiscovery(_) => {
			let buffer_limit = crate::http::response_buffer_limit(resp);
			let body = std::mem::replace(resp.body_mut(), Body::empty());
			let Ok(mut ad_doc) = json::from_body_with_limit::<Value>(body, buffer_limit).await else {
                warn!("ad.json invalid JSON");
                return Ok(());
            };

			replace_urls_recursively(&mut ad_doc, gateway_base_url);

			resp.headers_mut().remove(header::CONTENT_LENGTH);
			*resp.body_mut() = json::to_body(ad_doc)?;
			Ok(())
		},
		RequestType::Unknown => Ok(()),
	}
}

/// 递归遍历 JSON 树，替换所有 HTTP/HTTPS URL
/// 这是 ANP 与 A2A 的核心区别：A2A 只替换顶层 url 字段，ANP 替换所有 URL
fn replace_urls_recursively(value: &mut Value, gateway_base_url: &str) {
	match value {
		Value::String(s) => {
			if let Some(new_url) = replace_url_if_needed(s, gateway_base_url) {
				*s = new_url;
			}
		},
		Value::Object(map) => {
			for (_, v) in map.iter_mut() {
				replace_urls_recursively(v, gateway_base_url);
			}
		},
		Value::Array(list) => {
			for v in list.iter_mut() {
				replace_urls_recursively(v, gateway_base_url);
			}
		},
		_ => {},
	}
}

/// 检查并替换单个 URL 字符串
/// 返回 None 表示不需要替换（非 HTTP URL）
/// ANP 会替换所有 HTTP/HTTPS URL，包括 localhost 等内部地址
fn replace_url_if_needed(url: &str, gateway_base_url: &str) -> Option<String> {
	if !url.starts_with("http://") && !url.starts_with("https://") {
		return None;
	}

	// 手动解析 URL，避免引入 url crate 依赖
	let host_start = if url.starts_with("https://") { 8 } else { 7 };
	let after_protocol = &url[host_start..];
	let host_end = after_protocol.find('/').unwrap_or(after_protocol.len());

	// 提取路径和查询参数（保留原始路径）
	let path_and_query = &url[host_start + host_end..];

	Some(format!("{}{}", gateway_base_url, path_and_query))
}