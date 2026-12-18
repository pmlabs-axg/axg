use anyhow::Context;
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tracing::{debug, info, warn};

use crate::protocol_converter::trace_support::{clip, step as trace_step};

fn mcp_protocol_version() -> String {
    std::env::var("MCP_PROTOCOL_VERSION").unwrap_or_else(|_| "2025-06-18".to_string())
}

fn mcp_http_timeout_secs() -> u64 {
    std::env::var("MCP_HTTP_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(30)
}

fn mcp_sse_total_timeout_secs() -> u64 {
    std::env::var("MCP_SSE_TOTAL_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(30)
}

fn mcp_sse_first_chunk_timeout_secs() -> u64 {
    std::env::var("MCP_SSE_FIRST_CHUNK_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(20)
}

fn mcp_sse_chunk_timeout_secs() -> u64 {
    std::env::var("MCP_SSE_CHUNK_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3)
}

fn mcp_body_read_timeout_secs() -> u64 {
    std::env::var("MCP_BODY_READ_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(15)
}

fn mcp_notify_timeout_secs() -> u64 {
    std::env::var("MCP_NOTIFY_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(5)
}

fn mcp_session_ttl_secs() -> u64 {
    std::env::var("MCP_SESSION_TTL_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(24 * 60 * 60)
}

#[derive(Debug, Clone)]
struct SessionInfo {
    session_id: String,
    protocol_version: String,
    created_at: Instant,
}

#[derive(Clone)]
pub struct A2AToMCPConverter {
    http_client: reqwest::Client,
    sessions: Arc<RwLock<HashMap<String, SessionInfo>>>,
}

impl A2AToMCPConverter {
    pub fn new() -> Self {
        Self {
            http_client: reqwest::Client::builder()
                .timeout(Duration::from_secs(mcp_http_timeout_secs()))
                .build()
                .expect("Failed to create HTTP client"),
            sessions: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    async fn get_or_initialize_session(&self, target: &str) -> anyhow::Result<SessionInfo> {
        let sessions = self.sessions.read().await;
        if let Some(session_info) = sessions.get(target) {
            let ttl = Duration::from_secs(mcp_session_ttl_secs());
            if session_info.created_at.elapsed() < ttl {
                debug!("Reusing cached MCP session: {}", session_info.session_id);
                return Ok(session_info.clone());
            }
            debug!("MCP session for target {} expired, will reinitialize", target);
        }
        drop(sessions);

        info!("Creating new MCP session for target: {}", target);
        let session_info = self.do_initialize_session(target).await?;
        debug!(?session_info, "Initialized new MCP session");

        self.notify_initialized(target, &session_info).await?;
        debug!("Sent initialized notification");

        let mut sessions = self.sessions.write().await;
        sessions.insert(target.to_string(), session_info.clone());

        Ok(session_info)
    }

    fn invalidate_session(&self, target: &str) {
        // This is a synchronous helper; callers typically hold no session lock.
        // Spawn a tiny blocking task to avoid async lock in sync context.
        let target = target.to_string();
        let sessions = Arc::clone(&self.sessions);
        tokio::spawn(async move {
            let mut sessions = sessions.write().await;
            if sessions.remove(&target).is_some() {
                info!("Invalidated expired MCP session for target: {}", target);
            }
        });
    }

    async fn do_initialize_session(&self, target: &str) -> anyhow::Result<SessionInfo> {
        let client_name = std::env::var("MCP_CLIENT_NAME").unwrap_or_else(|_| "agent-gateway".to_string());
        let client_version = std::env::var("MCP_CLIENT_VERSION").unwrap_or_else(|_| env!("CARGO_PKG_VERSION").to_string());
        let protocol_version = mcp_protocol_version();
        let request = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": protocol_version,
                "capabilities": {},
                "clientInfo": {
                    "name": client_name,
                    "version": client_version
                }
            }
        });

        debug!("Sending initialize request to MCP server: {}", target);

        let response = self
            .http_client
            .post(target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .header("Mcp-Protocol-Version", mcp_protocol_version())
            .json(&request)
            .send()
            .await
            .context("Failed to send initialize request to MCP server")?;

        let session_id = response
            .headers()
            .get("mcp-session-id")
            .and_then(|val| val.to_str().ok())
            .map(String::from)
            .context("Missing mcp-session-id in response headers")?;

        let protocol_version = response
            .headers()
            .get("mcp-protocol-version")
            .and_then(|val| val.to_str().ok())
            .map(String::from)
            .unwrap_or_else(mcp_protocol_version);

        let response_text = self.read_response_body(response).await?;
        debug!("Raw initialize response: {}", response_text);

        let _response_json = self.parse_mcp_response(&response_text)?;

        Ok(SessionInfo {
            session_id,
            protocol_version,
            created_at: Instant::now(),
        })
    }

    async fn notify_initialized(&self, target: &str, session_info: &SessionInfo) -> anyhow::Result<()> {
        let request = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        });

        debug!("Sending initialized notification to MCP server");

        let result = self
            .http_client
            .post(target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .header("mcp-session-id", &session_info.session_id)
            .header("Mcp-Protocol-Version", &session_info.protocol_version)
            .json(&request)
            .timeout(Duration::from_secs(mcp_notify_timeout_secs()))
            .send()
            .await;

        match result {
            Ok(resp) => {
                let status = resp.status();
                debug!("Initialized notification response status: {}", status);
            }
            Err(e) => {
                if e.is_timeout() {
                    debug!("Initialized notification timed out (non-fatal)");
                } else {
                    warn!("Initialized notification failed (non-fatal): {}", e);
                }
            }
        }

        Ok(())
    }

    async fn list_tools(&self, target: &str, session_info: &SessionInfo) -> anyhow::Result<Value> {
        let request = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        });

        debug!("Sending tools/list request to MCP server");

        let response = self
            .http_client
            .post(target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .header("mcp-session-id", &session_info.session_id)
            .header("Mcp-Protocol-Version", &session_info.protocol_version)
            .json(&request)
            .send()
            .await
            .context("Failed to send tools/list request")?;

        let response_text = self.read_response_body(response).await?;
        debug!("Raw tools/list response: {}", response_text);

        let response = self.parse_mcp_response(&response_text)?;
        Ok(response)
    }

    async fn call_tool(
        &self,
        target: &str,
        session_info: &SessionInfo,
        mcp_request: Value,
        trace: &str,
    ) -> anyhow::Result<Value> {
        debug!("Sending tool call request to MCP server, request: {}", serde_json::to_string(&mcp_request).unwrap_or_default());

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(mcp_http_timeout_secs()))
            .pool_max_idle_per_host(0)
            .build()
            .context("Failed to create HTTP client for tool call")?;

        let send_start = std::time::Instant::now();
        trace_step(
            trace,
            "SEND",
            &format!(
                "forwarded_to_mcp_server endpoint={} session={}",
                target,
                clip(&session_info.session_id, 64)
            ),
        );

        let response = client
            .post(target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .header("mcp-session-id", &session_info.session_id)
            .header("Mcp-Protocol-Version", &session_info.protocol_version)
            .json(&mcp_request)
            .send()
            .await
            .context("Failed to send tool call request")?;

        let status = response.status();
        debug!("MCP server responded with status: {}", status);
        trace_step(
            trace,
            "RECV",
            &format!(
                "received_mcp_response status={} took={}ms",
                status,
                send_start.elapsed().as_millis()
            ),
        );

        let response_text = self.read_response_body(response).await?;

        if !status.is_success() {
            anyhow::bail!("MCP server returned error status {}: {}", status, response_text);
        }

        let debug_text = if response_text.len() > 500 {
            // Safely truncate at char boundary.
            let mut end = 500;
            while end > 0 && !response_text.is_char_boundary(end) {
                end -= 1;
            }
            &response_text[..end]
        } else {
            &response_text
        };
        debug!("Raw tool call response (first 500 chars): {}", debug_text);

        let response = self.parse_mcp_response(&response_text)?;
        trace_step(
            trace,
            "DECODE",
            &format!(
                "decoded_mcp_response result={}",
                clip(&response.to_string(), 300)
            ),
        );
        Ok(response)
    }

    async fn read_response_body(&self, response: reqwest::Response) -> anyhow::Result<String> {
        let is_sse = response.headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .contains("text/event-stream");

        let status = response.status();
        debug!("read_response_body: status={}, is_sse={}, content_type={:?}", 
            status, is_sse, 
            response.headers().get("content-type").and_then(|v| v.to_str().ok()));

        if !is_sse {
            let bytes = tokio::time::timeout(
                Duration::from_secs(mcp_body_read_timeout_secs()),
                response.bytes()
            ).await
            .context(format!("Timeout reading MCP response body ({}s)", mcp_body_read_timeout_secs()))?
            .context("Failed to read MCP response body")?;
            return Ok(String::from_utf8_lossy(&bytes).to_string());
        }

        // For SSE responses, use streaming read to avoid waiting for connection close.
        self.read_sse_response(response).await
    }

    async fn read_sse_response(&self, response: reqwest::Response) -> anyhow::Result<String> {
        let mut stream = response.bytes_stream();
        let mut buffer = String::new();
        let timeout_duration = Duration::from_secs(mcp_sse_total_timeout_secs());
        let start = std::time::Instant::now();
        let mut last_chunk_time = std::time::Instant::now();

        loop {
            let chunk_timeout = if buffer.is_empty() {
                Duration::from_secs(mcp_sse_first_chunk_timeout_secs())
            } else {
                Duration::from_secs(mcp_sse_chunk_timeout_secs())
            };

            match tokio::time::timeout(chunk_timeout, stream.next()).await {
                Ok(Some(chunk_result)) => {
                    match chunk_result {
                        Ok(chunk) => {
                            let text = String::from_utf8_lossy(&chunk);
                            buffer.push_str(&text);
                            last_chunk_time = std::time::Instant::now();
                            debug!("SSE chunk received ({} bytes), buffer len: {}", chunk.len(), buffer.len());

                            // Try to extract complete JSON data from accumulated buffer.
                            if let Some(data) = self.try_extract_complete_sse_data(&buffer) {
                                debug!("Extracted complete SSE data: {} chars", data.len());
                                return Ok(data);
                            }
                        }
                        Err(e) => {
                            warn!("Error reading SSE chunk: {}", e);
                            break;
                        }
                    }
                }
                Ok(None) => {
                    debug!("SSE stream ended");
                    break;
                }
                Err(_) => {
                    // Timeout waiting for chunk.
                    if !buffer.is_empty() {
                        // We have some data - check if it's complete.
                        debug!("SSE chunk timeout, checking buffer (len={})", buffer.len());
                        if let Some(data) = self.try_extract_complete_sse_data(&buffer) {
                            return Ok(data);
                        }
                        // If no complete data yet but we haven't exceeded total timeout, continue.
                        if last_chunk_time.elapsed() < Duration::from_secs(mcp_sse_chunk_timeout_secs()) {
                            debug!("Buffer incomplete but recent chunk received, continuing...");
                            continue;
                        }
                    }
                    warn!("SSE read timeout, buffer: {}", &buffer[..buffer.len().min(200)]);
                    break;
                }
            }

            if start.elapsed() > timeout_duration {
                warn!("SSE total timeout after 30s");
                break;
            }
        }

        // If we exit the loop without finding complete data, try final extraction.
        if let Some(data) = self.try_extract_complete_sse_data(&buffer) {
            return Ok(data);
        }

        // Return raw buffer as fallback.
        if buffer.trim().is_empty() {
            anyhow::bail!("Empty SSE response")
        }

        Ok(buffer)
    }

    fn try_extract_complete_sse_data(&self, text: &str) -> Option<String> {
        // Parse SSE format: event: xxx\ndata: {json}\n\n.
        let mut current_data = String::new();
        let mut found_json = false;

        for line in text.lines() {
            let line = line.trim();
            if line.starts_with("event:") {
                // New event starts - check if previous event had complete data.
                if found_json && !current_data.is_empty() {
                    if let Ok(v) = serde_json::from_str::<Value>(&current_data) {
                        if v.get("result").is_some() || v.get("error").is_some() || v.get("jsonrpc").is_some() {
                            return Some(current_data);
                        }
                    }
                }
                current_data.clear();
                found_json = false;
            } else if line.starts_with("data:") {
                let data = line.trim_start_matches("data:").trim();
                if data == "[DONE]" {
                    continue;
                }
                if !data.is_empty() {
                    current_data.push_str(data);
                    found_json = true;
                }
            } else if line.is_empty() {
                // Empty line marks end of event - check if we have complete JSON.
                if found_json && !current_data.is_empty() {
                    if let Ok(v) = serde_json::from_str::<Value>(&current_data) {
                        if v.get("result").is_some() || v.get("error").is_some() || v.get("jsonrpc").is_some() {
                            return Some(current_data);
                        }
                    }
                }
                // End of event, continue to next event.
            }
        }

        // Check remaining data at end of buffer (stream may not have ended yet).
        if found_json && !current_data.is_empty() {
            if let Ok(v) = serde_json::from_str::<Value>(&current_data) {
                if v.get("result").is_some() || v.get("error").is_some() || v.get("jsonrpc").is_some() {
                    return Some(current_data);
                }
            }
        }

        // Fallback: try to find any JSON object with result/error in the text.
        for line in text.lines() {
            let line = line.trim();
            if line.starts_with("data:") {
                let data = line.trim_start_matches("data:").trim();
                if data != "[DONE]" && !data.is_empty() {
                    if let Ok(v) = serde_json::from_str::<Value>(data) {
                        if v.get("result").is_some() || v.get("error").is_some() || v.get("jsonrpc").is_some() {
                            return Some(data.to_string());
                        }
                    }
                }
            }
        }

        // Last resort: if text is pure JSON.
        if !text.trim().starts_with("event:") && !text.trim().starts_with("data:") {
            if let Ok(v) = serde_json::from_str::<Value>(text.trim()) {
                if v.get("result").is_some() || v.get("error").is_some() || v.get("jsonrpc").is_some() {
                    return Some(text.trim().to_string());
                }
            }
        }

        None
    }

    pub async fn execute_mcp_flow(
        &self,
        mcp_host: &str,
        tool_name: &str,
        parameters: &Value,
        trace: &str,
    ) -> anyhow::Result<Value> {
        let session_info = self.get_or_initialize_session(mcp_host).await?;
        debug!(?session_info, "Using MCP session for tool: {}", tool_name);

        let mcp_request = json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": parameters
            }
        });

        trace_step(
            trace,
            "ENCODE",
            &format!(
                "mcp_jsonrpc_request method=tools/call tool={} target={} request={}",
                tool_name,
                mcp_host,
                clip(&mcp_request.to_string(), 300)
            ),
        );

        let tool_response = match self.call_tool(mcp_host, &session_info, mcp_request, trace).await {
            Ok(resp) => resp,
            Err(e) => {
                let err_str = e.to_string().to_lowercase();
                if err_str.contains("session") || err_str.contains("invalid session") || err_str.contains("session not found") {
                    warn!("MCP tool call failed with session error for target {}: {}, invalidating session", mcp_host, e);
                    self.invalidate_session(mcp_host);
                }
                return Err(e);
            }
        };
        debug!(?tool_response, "Received tool call response");

        Ok(tool_response)
    }

    pub async fn initialize_session(&self, target: &str) -> anyhow::Result<()> {
        let sessions = self.sessions.read().await;
        if sessions.contains_key(target) {
            debug!("Session already initialized for target: {}", target);
            return Ok(());
        }
        drop(sessions);

        info!("Initializing MCP session for target: {}", target);
        let session_info = self.do_initialize_session(target).await?;
        self.notify_initialized(target, &session_info).await?;

        let mut sessions = self.sessions.write().await;
        sessions.insert(target.to_string(), session_info);
        info!("Successfully initialized MCP session for target: {}", target);

        Ok(())
    }

    pub async fn fetch_tools_list(&self, mcp_host: &str) -> anyhow::Result<Value> {
        let session_info = self.get_or_initialize_session(mcp_host).await?;
        debug!(?session_info, "Using cached MCP session for tools list");

        let tools = self.list_tools(mcp_host, &session_info).await?;
        debug!(?tools, "Fetched tools list");

        Ok(tools)
    }

    fn parse_mcp_response(&self, response_text: &str) -> anyhow::Result<Value> {
        let trimmed = response_text.trim();

        if trimmed.starts_with("data:") || trimmed.starts_with("event:") {
            debug!("Received SSE response, parsing event data");
            for line in trimmed.lines() {
                let line = line.trim();
                if line.starts_with("data:") {
                    let json_str = line.trim_start_matches("data:").trim();
                    if !json_str.is_empty() && json_str != "[DONE]" {
                        match serde_json::from_str::<Value>(json_str) {
                            Ok(v) => {
                                if let Some(error) = v.get("error") {
                                    let error_msg = error.get("message")
                                        .and_then(Value::as_str)
                                        .unwrap_or("Unknown MCP error");
                                    let error_code = error.get("code")
                                        .and_then(Value::as_i64)
                                        .unwrap_or(-1);
                                    anyhow::bail!("MCP server error {}: {}", error_code, error_msg);
                                }
                                return Ok(v);
                            }
                            Err(e) => debug!("Failed to parse SSE data line: {}", e),
                        }
                    }
                }
            }
            anyhow::bail!("Failed to parse SSE response: no valid JSON found");
        }

        let parsed: Value = serde_json::from_str(trimmed)?;
        if let Some(error) = parsed.get("error") {
            let error_msg = error.get("message")
                .and_then(Value::as_str)
                .unwrap_or("Unknown MCP error");
            let error_code = error.get("code")
                .and_then(Value::as_i64)
                .unwrap_or(-1);
            anyhow::bail!("MCP server error {}: {}", error_code, error_msg);
        }

        Ok(parsed)
    }
}
