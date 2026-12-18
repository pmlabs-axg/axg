use crate::a2a::RequestType;
use crate::http::{Body, Request, Response};
use crate::json;
use crate::protocol_converter::a2a_to_anp::A2AToANPConverter;
use crate::protocol_converter::a2a_to_mcp::A2AToMCPConverter;
use crate::protocol_converter::llm_client::{LlmClient, ToolDefinition, ToolProtocol};
use crate::protocol_converter::mcp_to_a2a::MCPToA2AConverter;
use crate::protocol_converter::trace_support::{clip, step as trace_support_step, TraceCtx};
use anyhow::Context;
use http::header;
use serde_json::{json, Value};
use std::env;
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};
use tracing::{debug, error, info, warn};

/// Per-step debugging for the A2A<->(MCP|ANP) conversion chain. Set `A2A_TRACE=1`
/// (or `true`) to enable the verbose step logs; they default to off because
/// they print request parameters and results. Every step is emitted under the
/// `a2a_trace` target so it can be filtered independently. See `trace_support`
/// in mod.rs for the stage list and line format.
///
/// `trace` is the per-request correlation id (`tr-xxxxxxxx`) created in
/// `handle_request`, so concurrent conversions can be told apart and the
/// whole pipeline of one request can be reconstructed from the log.
fn trace_step(trace: &str, step: &str, fields: &str) {
    trace_support_step(trace, step, fields);
}

/// A2A / JSON-RPC error codes used by the converter (A2A spec + JSON-RPC 2.0).
mod a2a_err {
    pub const INVALID_PARAMS: i64 = -32602;
    pub const INTERNAL: i64 = -32603;
    pub const METHOD_NOT_FOUND: i64 = -32601;
    pub const TASK_NOT_FOUND: i64 = -32001;
    pub const TASK_NOT_CANCELABLE: i64 = -32002;
    pub const UNSUPPORTED_OPERATION: i64 = -32004;
    pub const INVALID_AGENT_RESPONSE: i64 = -32006;
}

/// Maximum number of stored tasks (`A2A_TASK_STORE_MAX`, default 1000).
fn task_store_max() -> usize {
    std::env::var("A2A_TASK_STORE_MAX")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1000)
}

/// Comma-separated, case-insensitive substring patterns used to limit which
/// tools may be exposed to the LLM and invoked. Mitigates prompt-injection:
/// a malicious or crafted query can only ever reach the policy-approved tools.
fn tool_policy_lists() -> (Vec<String>, Vec<String>) {
    let parse = |var: &str| -> Vec<String> {
        std::env::var(var)
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty())
            .collect()
    };
    (parse("A2A_TOOL_ALLOWLIST"), parse("A2A_TOOL_DENYLIST"))
}

/// A tool is invocable when it matches the allowlist (if one is configured)
/// and does not match the denylist.
fn tool_allowed(name: &str) -> bool {
    let (allow, deny) = tool_policy_lists();
    let n = name.to_lowercase();
    if !allow.is_empty() && !allow.iter().any(|p| n.contains(p)) {
        return false;
    }
    if deny.iter().any(|p| n.contains(p)) {
        return false;
    }
    true
}

/// Scope the tool list to the resolved route target so a request sent to one
/// agent's endpoint can never dispatch a tool belonging to a different agent.
/// An empty target (e.g. legacy single-target setups where the route name
/// could not be resolved to a URL) keeps the full list; a resolved target with
/// no matching tools yields an empty list on purpose — falling back to the
/// global list here would re-open cross-agent dispatch.
fn scope_tools_to_target(tools: &[ToolDefinition], target: &str) -> Vec<ToolDefinition> {
    let target = target.trim();
    if target.is_empty() {
        return tools.to_vec();
    }
    tools
        .iter()
        .filter(|t| t.target == target)
        .cloned()
        .collect()
}

/// CORS origin for converter responses (`A2A_CORS_ALLOW_ORIGIN`, default `*`).
/// Restrict it in production to the origins that may call the gateway.
fn cors_origin() -> ::http::HeaderValue {
    std::env::var("A2A_CORS_ALLOW_ORIGIN")
        .ok()
        .and_then(|v| ::http::HeaderValue::from_str(&v).ok())
        .unwrap_or_else(|| ::http::HeaderValue::from_static("*"))
}

pub struct ProtocolConverterRouterInner {
    a2a_to_mcp_converter: A2AToMCPConverter,
    a2a_to_anp_converter: A2AToANPConverter,
    mcp_to_a2a_converter: MCPToA2AConverter,
    llm_client: LlmClient,
    tools: Vec<ToolDefinition>,
    mcp_targets: Vec<(String, String)>,
    anp_targets: Vec<(String, String)>,
    initialized: bool,
    /// Completed/failed tasks keyed by task id, backing `tasks/get` and
    /// `tasks/cancel`. Bounded by `A2A_TASK_STORE_MAX` (default 1000).
    tasks: std::collections::HashMap<String, Value>,
}

pub struct ProtocolConverterRouter {
    inner: Arc<RwLock<ProtocolConverterRouterInner>>,
    init_lock: Arc<Mutex<()>>,
    /// Serializes on-demand ANP tool loading (double-checked) so concurrent
    /// first requests for the same target do not fetch ad.json twice.
    anp_tools_load_lock: Arc<Mutex<()>>,
}

impl ProtocolConverterRouter {
    pub fn new() -> Self {
        let mcp_targets = Self::load_mcp_targets();
        let anp_targets = Self::load_anp_targets();

        let inner = Arc::new(RwLock::new(ProtocolConverterRouterInner {
            a2a_to_mcp_converter: A2AToMCPConverter::new(),
            a2a_to_anp_converter: A2AToANPConverter::new(),
            mcp_to_a2a_converter: MCPToA2AConverter::new(),
            llm_client: LlmClient::new(),
            tools: Vec::new(),
            mcp_targets,
            anp_targets,
            initialized: false,
            tasks: std::collections::HashMap::new(),
        }));

        Self {
            inner,
            init_lock: Arc::new(Mutex::new(())),
            anp_tools_load_lock: Arc::new(Mutex::new(())),
        }
    }

    fn load_mcp_targets() -> Vec<(String, String)> {
        if let Ok(targets_env) = env::var("MCP_TARGETS") {
            let mut targets = Vec::new();
            for target_str in targets_env.split(',') {
                let parts: Vec<&str> = target_str.split('|').collect();
                if parts.len() == 2 {
                    let name = parts[0].trim().to_string();
                    let url = parts[1].trim().to_string();
                    if !name.is_empty() && !url.is_empty() {
                        targets.push((name, url));
                    }
                }
            }
            if !targets.is_empty() {
                info!("Loaded {} MCP targets from MCP_TARGETS environment variable", targets.len());
                return targets;
            }
        }

        if let (Ok(names_env), Ok(urls_env)) = (env::var("MCP_TARGET_NAMES"), env::var("MCP_TARGET_URLS")) {
            let names: Vec<&str> = names_env.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
            let urls: Vec<&str> = urls_env.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
            if names.len() == urls.len() && !names.is_empty() {
                let targets: Vec<(String, String)> = names.into_iter()
                    .zip(urls.into_iter())
                    .map(|(name, url)| (name.to_string(), url.to_string()))
                    .collect();
                info!("Loaded {} MCP targets from MCP_TARGET_NAMES/MCP_TARGET_URLS environment variables", targets.len());
                return targets;
            }
        }

        info!("No MCP targets configured via environment variables, waiting for dynamic configuration");
        Vec::new()
    }

    fn load_anp_targets() -> Vec<(String, String)> {
        if let Ok(targets_env) = env::var("ANP_TARGETS") {
            let mut targets = Vec::new();
            for target_str in targets_env.split(',') {
                let parts: Vec<&str> = target_str.split('|').collect();
                if parts.len() == 2 {
                    let name = parts[0].trim().to_string();
                    let url = parts[1].trim().to_string();
                    if !name.is_empty() && !url.is_empty() {
                        targets.push((name, url));
                    }
                }
            }
            if !targets.is_empty() {
                info!("Loaded {} ANP targets from ANP_TARGETS environment variable", targets.len());
                return targets;
            }
        }

        if let (Ok(names_env), Ok(urls_env)) = (env::var("ANP_TARGET_NAMES"), env::var("ANP_TARGET_URLS")) {
            let names: Vec<&str> = names_env.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
            let urls: Vec<&str> = urls_env.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
            if names.len() == urls.len() && !names.is_empty() {
                let targets: Vec<(String, String)> = names.into_iter()
                    .zip(urls.into_iter())
                    .map(|(name, url)| (name.to_string(), url.to_string()))
                    .collect();
                info!("Loaded {} ANP targets from ANP_TARGET_NAMES/ANP_TARGET_URLS environment variables", targets.len());
                return targets;
            }
        }

        info!("No ANP targets configured via environment variables, waiting for dynamic configuration");
        Vec::new()
    }

    pub fn get_mcp_targets(&self) -> Vec<(String, String)> {
        // Return the targets loaded in new().
        // Since new() is synchronous, targets are already loaded at creation time.
        Self::load_mcp_targets()
    }

    pub fn get_anp_targets(&self) -> Vec<(String, String)> {
        // Return the targets loaded in new().
        // Since new() is synchronous, targets are already loaded at creation time.
        Self::load_anp_targets()
    }

    pub async fn has_anp_targets(&self) -> bool {
        let inner = self.inner.read().await;
        !inner.anp_targets.is_empty()
    }

    pub async fn update_mcp_targets(&self, targets: Vec<(String, String)>) {
        let needs_reinit;
        {
            let mut inner = self.inner.write().await;
            let old_count = inner.mcp_targets.len();
            // Only re-initialize when the target list itself changed; the Vec
            // comparison already covers count changes.
            needs_reinit = inner.mcp_targets != targets;
            inner.mcp_targets = targets.clone();
            if needs_reinit {
                inner.initialized = false;
                inner.tools.clear();
            }
            info!("Updated MCP targets: {} -> {} targets", old_count, inner.mcp_targets.len());
        }

        if needs_reinit {
            Self::initialize_static(Arc::clone(&self.inner), Arc::clone(&self.init_lock)).await;
        }
    }

    pub async fn update_anp_targets(&self, targets: Vec<(String, String)>) {
        let needs_reinit;
        {
            let mut inner = self.inner.write().await;
            let old_count = inner.anp_targets.len();
            // Only re-initialize when the target list itself changed; the Vec
            // comparison already covers count changes.
            needs_reinit = inner.anp_targets != targets;
            inner.anp_targets = targets.clone();
            if needs_reinit {
                inner.initialized = false;
                inner.tools.clear();
            }
            info!("Updated ANP targets: {} -> {} targets", old_count, inner.anp_targets.len());
        }

        if needs_reinit {
            Self::initialize_static(Arc::clone(&self.inner), Arc::clone(&self.init_lock)).await;
        }
    }

    async fn initialize_static(
        inner: Arc<RwLock<ProtocolConverterRouterInner>>,
        init_lock: Arc<Mutex<()>>,
    ) {
        // Use init_lock to ensure only one task runs the initialization.
        let _guard = init_lock.lock().await;

        // Re-check in case another task already completed initialization.
        {
            let inner_guard = inner.read().await;
            if inner_guard.initialized || (inner_guard.mcp_targets.is_empty() && inner_guard.anp_targets.is_empty()) {
                return;
            }
        }

        let (mcp_converter, mcp_targets, anp_converter, anp_targets) = {
            let inner_guard = inner.read().await;
            (
                inner_guard.a2a_to_mcp_converter.clone(),
                inner_guard.mcp_targets.clone(),
                inner_guard.a2a_to_anp_converter.clone(),
                inner_guard.anp_targets.clone(),
            )
        };

        info!(
            "Pre-initializing protocol converter, fetching tools from {} MCP and {} ANP targets...",
            mcp_targets.len(),
            anp_targets.len()
        );
        let mut all_tools = Vec::new();
        all_tools.extend(Self::load_mcp_tools(&mcp_converter, &mcp_targets).await);
        all_tools.extend(Self::load_anp_tools(&anp_converter, &anp_targets).await);
        // Apply the tool invocation policy (allowlist/denylist) so restricted
        // tools never reach the LLM prompt, the agent card, or dispatch.
        let before_policy = all_tools.len();
        all_tools.retain(|t| tool_allowed(&t.name));
        if all_tools.len() != before_policy {
            info!(
                "Tool policy filtered {} tool(s); {} remain",
                before_policy - all_tools.len(),
                all_tools.len()
            );
        }

        // Set the initialized flag and release the lock so other requests can proceed.
        {
            let mut inner_guard = inner.write().await;
            if inner_guard.initialized {
                info!("Protocol converter already initialized by another request, skipping");
                return;
            }
            inner_guard.tools = all_tools.clone();
            inner_guard.initialized = true;
            info!("Protocol converter pre-initialized with {} tools", inner_guard.tools.len());
        }
    }

    async fn ensure_initialized(&self) {
        // Fast path: check whether already initialized (tool list loaded).
        {
            let inner = self.inner.read().await;
            let ready = inner.initialized;
            debug!("ensure_initialized check: initialized={}, ready={}",
                inner.initialized, ready);
            if ready {
                return;
            }
        }

        // If there is no tool list yet and no MCP/ANP targets are configured,
        // initialization is not needed.
        {
            let inner = self.inner.read().await;
            if !inner.tools.is_empty() || (inner.mcp_targets.is_empty() && inner.anp_targets.is_empty()) {
                return;
            }
        }

        // Use init_lock to ensure only one task runs the initialization.
        let _guard = self.init_lock.lock().await;

        // Re-check.
        {
            let inner = self.inner.read().await;
            if inner.initialized {
                return;
            }
        }

        let (mcp_converter, mcp_targets, anp_converter, anp_targets) = {
            let inner = self.inner.read().await;
            (
                inner.a2a_to_mcp_converter.clone(),
                inner.mcp_targets.clone(),
                inner.a2a_to_anp_converter.clone(),
                inner.anp_targets.clone(),
            )
        };

        info!(
            "Initializing protocol converter, fetching tools from {} MCP and {} ANP targets...",
            mcp_targets.len(),
            anp_targets.len()
        );
        let mut all_tools = Vec::new();
        all_tools.extend(Self::load_mcp_tools(&mcp_converter, &mcp_targets).await);
        all_tools.extend(Self::load_anp_tools(&anp_converter, &anp_targets).await);
        // Apply the tool invocation policy (allowlist/denylist) so restricted
        // tools never reach the LLM prompt, the agent card, or dispatch.
        let before_policy = all_tools.len();
        all_tools.retain(|t| tool_allowed(&t.name));
        if all_tools.len() != before_policy {
            info!(
                "Tool policy filtered {} tool(s); {} remain",
                before_policy - all_tools.len(),
                all_tools.len()
            );
        }

        let mut inner = self.inner.write().await;
        if inner.initialized {
            info!("Protocol converter already initialized by another request, skipping");
            return;
        }
        inner.tools = all_tools.clone();
        inner.initialized = true;
        info!("Protocol converter initialized with {} tools", inner.tools.len());
    }

    async fn load_mcp_tools(
        converter: &A2AToMCPConverter,
        targets: &[(String, String)],
    ) -> Vec<ToolDefinition> {
        let mut all = Vec::new();
        for (name, host) in targets {
            if let Err(e) = converter.initialize_session(host).await {
                warn!("Failed to initialize session for MCP target '{}' ({}): {}", name, host, e);
                continue;
            }

            match converter.fetch_tools_list(host).await {
                Ok(tools_response) => {
                    if let Some(result) = tools_response.get("result") {
                        if let Some(tools) = result.get("tools").and_then(Value::as_array) {
                            for tool in tools {
                                let tool_name = tool.get("name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("unknown")
                                    .to_string();
                                let description = tool.get("description")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string();
                                let input_schema = tool.get("inputSchema")
                                    .cloned()
                                    .unwrap_or(json!({}));

                                all.push(ToolDefinition {
                                    name: tool_name.clone(),
                                    description,
                                    input_schema,
                                    target: host.clone(),
                                    protocol: ToolProtocol::Mcp,
                                    protocol_method: tool_name.clone(),
                                });

                                info!("Pre-loaded tool '{}' from MCP target '{}'", tool_name, name);
                            }
                        }
                    }
                }
                Err(e) => {
                    warn!("Failed to fetch tools from MCP target '{}' ({}): {}", name, host, e);
                }
            }
        }
        all
    }

    async fn load_anp_tools(
        converter: &A2AToANPConverter,
        targets: &[(String, String)],
    ) -> Vec<ToolDefinition> {
        let mut all = Vec::new();
        for (name, url) in targets {
            // Use the ANP target name as a namespace prefix to avoid tool name
            // collisions between different ANP agents and MCP tools.
            match converter.fetch_tools(url, name).await {
                Ok(mut tools) => {
                    all.append(&mut tools);
                }
                Err(e) => {
                    warn!("Failed to fetch tools from ANP target '{}' ({}): {}", name, url, e);
                }
            }
        }
        all
    }

    /// Derive a short namespace prefix for an ANP target discovered at runtime.
    /// Uses the last path segment of the URL when available, otherwise a generic
    /// "anp" prefix. The prefix is only used to prevent tool name collisions.
    fn anp_target_prefix(target_url: &str) -> String {
        target_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty() && !s.starts_with("http"))
            .map(|s| {
                s.strip_suffix(".json")
                    .unwrap_or(s)
                    .to_string()
            })
            .unwrap_or_else(|| "anp".to_string())
    }

    /// Ensure ANP tools for `target_url` are loaded. If the target is an http(s)
    /// URL and no ANP tools have been loaded for it yet, fetch its interface.json
    /// on demand and add them to the shared tool list. This allows A2A-to-ANP
    /// conversion to work for backends discovered dynamically from route/backend
    /// policies without requiring `ANP_TARGETS` to be pre-configured.
    async fn ensure_anp_tools_loaded(&self, target_url: &str) {
        // Only attempt ANP discovery for URLs that look like an ad.json/agent.json
        // document. MCP streamable-HTTP endpoints are left to the MCP path.
        if (!target_url.starts_with("http://") && !target_url.starts_with("https://"))
            || !target_url.ends_with(".json")
        {
            return;
        }
        let needs_load = {
            let inner = self.inner.read().await;
            !inner
                .tools
                .iter()
                .any(|t| t.protocol == ToolProtocol::Anp && t.target == target_url)
        };
        if !needs_load {
            return;
        }
        // Serialize on-demand loads so concurrent first requests for the same
        // target do not fetch ad.json (and re-insert its tools) twice.
        let _load_guard = self.anp_tools_load_lock.lock().await;
        // Double-check: another request may have loaded this target's tools
        // while we were waiting on the lock.
        let needs_load = {
            let inner = self.inner.read().await;
            !inner
                .tools
                .iter()
                .any(|t| t.protocol == ToolProtocol::Anp && t.target == target_url)
        };
        if !needs_load {
            return;
        }
        let anp_converter = {
            let inner = self.inner.read().await;
            inner.a2a_to_anp_converter.clone()
        };
        let prefix = Self::anp_target_prefix(target_url);
        match anp_converter.fetch_tools(target_url, &prefix).await {
            Ok(mut tools) => {
                let mut inner = self.inner.write().await;
                for t in &tools {
                    inner.tools.retain(|existing| {
                        !(existing.protocol == ToolProtocol::Anp
                            && existing.target == t.target
                            && existing.protocol_method == t.protocol_method)
                    });
                }
                info!(
                    "On-demand loaded {} ANP tool(s) for target {}",
                    tools.len(),
                    target_url
                );
                inner.tools.append(&mut tools);
            },
            Err(e) => {
                warn!(
                    "Failed to on-demand load ANP tools for target {}: {}",
                    target_url, e
                );
            },
        }
    }

    pub async fn handle_request(
        &self,
        req: &mut Request,
        request_type: RequestType,
        target: &str,
        mcp_targets_from_config: Vec<(String, String)>,
    ) -> anyhow::Result<Response> {
        let tr = TraceCtx::new();
        trace_step(
            &tr.id,
            "INGRESS",
            &format!(
                "received_a2a_client_request request_type={:?} target={} uri={} method={}",
                request_type,
                target,
                req.uri(),
                req.method()
            ),
        );
        {
            let inner = self.inner.read().await;
            // Prefer MCP targets from config.yaml, overriding environment variable configuration.
            let should_update = if !mcp_targets_from_config.is_empty() {
                // config.yaml has configuration; check whether an update is needed (first time or config changed).
                inner.mcp_targets.is_empty() || inner.mcp_targets != mcp_targets_from_config
            } else {
                // config.yaml has no configuration; use environment variables (if already loaded).
                false
            };
            if should_update {
                drop(inner);
                self.update_mcp_targets(mcp_targets_from_config).await;
            }
        }

        // Agent-card and task-query requests are served without waiting for the
        // tool-list initialization performed for message handling: agent-card
        // loads the tool list itself (but never touches the LLM), and
        // tasks/get|tasks/cancel only need the local task store.
        match &request_type {
            RequestType::AgentCard(uri) => {
                info!("Handling A2A agent-card request for target: {}", target);
                return self.handle_agent_card(req, uri.clone(), target, &tr).await;
            }
            RequestType::Call(method) if method.as_str() == "tasks/get" => {
                info!("Handling A2A tasks/get request for target: {}", target);
                return self.handle_tasks_get(req).await;
            }
            RequestType::Call(method) if method.as_str() == "tasks/cancel" => {
                info!("Handling A2A tasks/cancel request for target: {}", target);
                return self.handle_tasks_cancel(req).await;
            }
            _ => {
                // Other requests need to ensure full initialization.
                self.ensure_initialized().await;
            }
        }

        match request_type {
            RequestType::Call(method) if method.as_str() == "tasks/send" => {
                info!("Handling A2A tasks/send request for target: {}", target);
                self.handle_a2a_request(req, target, &tr).await
            }
            RequestType::Call(method) if method.as_str() == "message/send" => {
                info!("Handling A2A message/send request for target: {}", target);
                self.handle_a2a_request(req, target, &tr).await
            }
            RequestType::Call(method) if method.as_str() == "message/stream" => {
                info!("Handling A2A message/stream request for target: {}", target);
                self.handle_a2a_request_stream(req, target, &tr).await
            }
            RequestType::AgentCard(_) => {
                // Already handled in the match above; this branch is unreachable.
                anyhow::bail!("AgentCard should have been handled above")
            }
            _ => {
                debug!("Request type not supported for protocol conversion: {:?}", request_type);
                let id = self
                    .parse_a2a_request(req)
                    .await
                    .ok()
                    .and_then(|v| v.get("id").cloned())
                    .unwrap_or(json!(null));
                self.build_error_response(
                    &id,
                    a2a_err::METHOD_NOT_FOUND,
                    "Method not supported by the protocol converter",
                )
            }
        }
    }

    async fn handle_a2a_request_stream(
        &self,
        req: &mut Request,
        target: &str,
        tr: &TraceCtx,
    ) -> anyhow::Result<Response> {
        let a2a_request = self.parse_a2a_request(req).await?;
        let request_id = a2a_request.get("id").cloned().unwrap_or(json!(null));
        debug!("A2A streaming request parsed: {:?}", a2a_request);
        let jsonrpc_id = a2a_request.get("id").map(|v| v.to_string()).unwrap_or_default();
        let jsonrpc_method = a2a_request
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        trace_step(
            &tr.id,
            "PARSE",
            &format!(
                "[stream] a2a_request_parsed took={}ms target={} id={} method={}",
                tr.elapsed_ms(),
                target,
                jsonrpc_id,
                jsonrpc_method
            ),
        );

        let query = self.extract_natural_language(&a2a_request);

        if query.is_none() {
            warn!("No natural language query found in A2A streaming request");
            return self.build_sse_error_response(&request_id, a2a_err::INVALID_PARAMS, "Missing natural language query");
        }

        let query = query.unwrap();
        info!("Extracted natural language query for streaming (len={})", query.len());
        debug!("Streaming query: {}", query);
        trace_step(&tr.id, "QUERY", &format!("[stream] query_extracted took={}ms target={} query_len={} query={}", tr.elapsed_ms(), target, query.len(), clip(&query, 200)));

        // For dynamically discovered ANP backends, load tools on demand before
        // the LLM selects a method.
        self.ensure_anp_tools_loaded(target).await;

        // Scope the tool list to the resolved target so a message sent to one
        // agent's endpoint can never dispatch another agent's tool.
        let (llm_client, tools_snapshot) = {
            let inner = self.inner.read().await;
            (
                inner.llm_client.clone(),
                scope_tools_to_target(&inner.tools, target),
            )
        };

        if !llm_client.is_configured().await {
            warn!("protocolHub.llm.model not configured for streaming");
            return self.build_sse_error_response(&request_id, a2a_err::INTERNAL, "Intent recognition not available");
        }

        let llm_start = std::time::Instant::now();
        let tool_call = match llm_client.recognize_and_generate_tool_call(&query, &tools_snapshot).await {
            Ok(call) => call,
            Err(e) => {
                warn!("Failed to call registered model for streaming: {}", e);
                return self.build_sse_error_response(&request_id, a2a_err::INTERNAL, "Intent recognition failed");
            }
        };

        if tool_call.tool_name.is_empty() || tool_call.intent == "unknown" {
            warn!("No suitable tool found for streaming query");
            return self.build_sse_error_response(&request_id, a2a_err::UNSUPPORTED_OPERATION, "No suitable tool found");
        }

        info!("Streaming - Intent: {}, Tool: {}", tool_call.intent, tool_call.tool_name);
        trace_step(
            &tr.id,
            "INTENT",
            &format!(
                "[stream] llm_semantic_recognition intent={} tool={} params={} took={}ms",
                tool_call.intent,
                tool_call.tool_name,
                tool_call.parameters,
                llm_start.elapsed().as_millis()
            ),
        );

        let clean_tool_name = tool_call.tool_name.split('(').next().unwrap_or(&tool_call.tool_name).trim();
        // Look the tool up in the *scoped* snapshot (see above).
        let tool = tools_snapshot.iter().find(|t| t.name == clean_tool_name).cloned();
        let Some(tool) = tool else {
            warn!("No target found for tool: {}", tool_call.tool_name);
            return self.build_sse_error_response(&request_id, a2a_err::UNSUPPORTED_OPERATION, "Target not found");
        };

        // Mirror the non-streaming path: reject missing required parameters
        // instead of dispatching them silently.
        let missing = llm_client.check_required_params(&tool_call.parameters, &tool.input_schema);
        if !missing.is_empty() {
            warn!("Missing required parameters for tool '{}': {:?}", clean_tool_name, missing);
            return self.build_sse_error_response(
                &request_id,
                a2a_err::INVALID_PARAMS,
                &format!("Missing required parameters: {}. Please provide: {}",
                    missing.join(", "),
                    missing.join(", "))
            );
        }

        let (a2a_to_mcp, a2a_to_anp, mcp_to_a2a) = {
            let inner = self.inner.read().await;
            (
                inner.a2a_to_mcp_converter.clone(),
                inner.a2a_to_anp_converter.clone(),
                inner.mcp_to_a2a_converter.clone(),
            )
        };

        let protocol_label = match tool.protocol {
            ToolProtocol::Mcp => "MCP",
            ToolProtocol::Anp => "ANP",
        };
        info!(
            "A2A->{} (stream) dispatch tool='{}' protocol_method='{}' target='{}'",
            protocol_label,
            tool.name,
            tool.protocol_method,
            tool.target
        );
        trace_step(
            &tr.id,
            "ENCODE",
            &format!(
                "[stream] assembled_{}_request protocol={} tool={} method={} target={} params={} took={}ms",
                protocol_label.to_lowercase(),
                protocol_label,
                tool.name,
                tool.protocol_method,
                tool.target,
                tool_call.parameters,
                tr.elapsed_ms()
            ),
        );

        let protocol_response = match tool.protocol {
            ToolProtocol::Mcp => a2a_to_mcp
                .execute_mcp_flow(&tool.target, &tool.protocol_method, &tool_call.parameters, &tr.id)
                .await,
            ToolProtocol::Anp => a2a_to_anp
                .execute_rpc(&tool.target, &tool.protocol_method, &tool_call.parameters, &tr.id)
                .await,
        };

        match protocol_response {
            Ok(response) => {
                info!("A2A->{} (stream) success tool='{}'", protocol_label, tool.name);
                trace_step(&tr.id, "DONE", &format!("[stream] protocol_response ok=true protocol={} tool={} result={} total={}ms", protocol_label, tool.name, clip(&response.to_string(), 300), tr.elapsed_ms()));
                let a2a_response = mcp_to_a2a.convert(response, a2a_request, protocol_label.to_lowercase().as_str(), &tr.id);
                self.store_task(&a2a_response).await;
                // Emit the full A2A task lifecycle instead of a bare final result:
                //   1. Task (state=submitted)
                //   2. TaskStatusUpdateEvent (state=working, final=false)
                //   3. TaskArtifactUpdateEvent per artifact (if any)
                //   4. TaskStatusUpdateEvent (final state, final=true)
                let events = Self::build_lifecycle_events(&a2a_response);
                self.build_sse_events_response(events)
            }
            Err(e) => {
                self.mark_stale_if_method_not_found(&e).await;
                error!("A2A->{} (stream) execution FAILED tool='{}': {}", protocol_label, tool.name, e);
                trace_step(&tr.id, "ERROR", &format!("[stream] protocol_response ok=false protocol={} tool={} total={}ms error={}", protocol_label, tool.name, tr.elapsed_ms(), e));
                self.build_sse_error_response(&request_id, a2a_err::INVALID_AGENT_RESPONSE, &format!("Protocol execution failed: {}", e))
            }
        }
    }

    fn build_sse_response(&self, data: Value) -> anyhow::Result<Response> {
        let sse_data = format!("data: {}\n\n", serde_json::to_string(&data).unwrap_or_default());
        let mut response = Response::new(Body::from(sse_data));
        *response.status_mut() = http::StatusCode::OK;
        response.headers_mut().insert(::http::header::CONTENT_TYPE, ::http::HeaderValue::from_static("text/event-stream"));
        response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, cors_origin());
        response.headers_mut().insert(header::CACHE_CONTROL, ::http::HeaderValue::from_static("no-cache"));
        response.headers_mut().insert(header::CONNECTION, ::http::HeaderValue::from_static("keep-alive"));
        Ok(response)
    }

    async fn handle_a2a_request(
        &self,
        req: &mut Request,
        target: &str,
        tr: &TraceCtx,
    ) -> anyhow::Result<Response> {
        let a2a_request = self.parse_a2a_request(req).await?;
        let request_id = a2a_request.get("id").cloned().unwrap_or(json!(null));
        debug!("A2A request parsed: {:?}", a2a_request);
        let jsonrpc_id = a2a_request.get("id").map(|v| v.to_string()).unwrap_or_default();
        let jsonrpc_method = a2a_request
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        trace_step(
            &tr.id,
            "PARSE",
            &format!(
                "a2a_request_parsed took={}ms target={} id={} method={}",
                tr.elapsed_ms(),
                target,
                jsonrpc_id,
                jsonrpc_method
            ),
        );

        let query = self.extract_natural_language(&a2a_request);

        if query.is_none() {
            warn!("No natural language query found in A2A request");
            return self.build_error_response(&request_id, a2a_err::INVALID_PARAMS, "Missing natural language query");
        }

        let query = query.unwrap();
        info!("Extracted natural language query (len={})", query.len());
        debug!("Query: {}", query);
        trace_step(&tr.id, "QUERY", &format!("query_extracted took={}ms target={} query_len={} query={}", tr.elapsed_ms(), target, query.len(), clip(&query, 200)));

        // For dynamically discovered ANP backends, load tools on demand before
        // the LLM selects a method.
        self.ensure_anp_tools_loaded(target).await;

        // Scope the tool list to the resolved target so a message sent to one
        // agent's endpoint can never dispatch another agent's tool.
        let (llm_client, tools_snapshot) = {
            let inner = self.inner.read().await;
            (
                inner.llm_client.clone(),
                scope_tools_to_target(&inner.tools, target),
            )
        };

        if !llm_client.is_configured().await {
            warn!("protocolHub.llm.model not configured");
            return self.build_error_response(&request_id, a2a_err::INTERNAL, "Intent recognition not available");
        }

        let llm_start = std::time::Instant::now();
        let tool_call = match llm_client.recognize_and_generate_tool_call(&query, &tools_snapshot).await {
            Ok(call) => call,
            Err(e) => {
                warn!("Failed to call registered model: {}", e);
                return self.build_error_response(&request_id, a2a_err::INTERNAL, "Intent recognition failed");
            }
        };

        if tool_call.tool_name.is_empty() || tool_call.intent == "unknown" {
            warn!("No suitable tool found for query. Tool call: intent={}, tool_name={}",
                tool_call.intent, tool_call.tool_name);
            return self.build_error_response(&request_id, a2a_err::UNSUPPORTED_OPERATION, "No suitable tool found");
        }

        info!("Intent: {}, Tool: {}", tool_call.intent, tool_call.tool_name);
        trace_step(
            &tr.id,
            "INTENT",
            &format!(
                "llm_semantic_recognition intent={} tool={} params={} took={}ms",
                tool_call.intent,
                tool_call.tool_name,
                tool_call.parameters,
                llm_start.elapsed().as_millis()
            ),
        );

        let clean_tool_name = tool_call.tool_name.split('(').next().unwrap_or(&tool_call.tool_name).trim();

        // Find tool definition (in the scoped snapshot) to check required parameters.
        let tool_def = tools_snapshot.iter().find(|t| t.name == clean_tool_name);
        if let Some(tool) = tool_def {
            let missing = llm_client.check_required_params(&tool_call.parameters, &tool.input_schema);
            if !missing.is_empty() {
                warn!("Missing required parameters for tool '{}': {:?}", clean_tool_name, missing);
                return self.build_error_response(
                    &request_id,
                    a2a_err::INVALID_PARAMS,
                    &format!("Missing required parameters: {}. Please provide: {}",
                        missing.join(", "),
                        missing.join(", "))
                );
            }
        }

        // Look the tool up in the *scoped* snapshot (see above).
        let tool = tools_snapshot.iter().find(|t| t.name == clean_tool_name).cloned();
        info!("Found tool '{}' target: {:?}", clean_tool_name, tool.as_ref().map(|t| &t.target));
        let Some(tool) = tool else {
            warn!("No target found for tool: {}", tool_call.tool_name);
            return self.build_error_response(&request_id, a2a_err::UNSUPPORTED_OPERATION, "Target not found");
        };

        let (a2a_to_mcp, a2a_to_anp, mcp_to_a2a) = {
            let inner = self.inner.read().await;
            (
                inner.a2a_to_mcp_converter.clone(),
                inner.a2a_to_anp_converter.clone(),
                inner.mcp_to_a2a_converter.clone(),
            )
        };

        let protocol_label = match tool.protocol {
            ToolProtocol::Mcp => "MCP",
            ToolProtocol::Anp => "ANP",
        };
        info!(
            "A2A->{} dispatch tool='{}' protocol_method='{}' target='{}'",
            protocol_label,
            tool.name,
            tool.protocol_method,
            tool.target
        );
        debug!("Dispatch params: {}", tool_call.parameters);
        trace_step(
            &tr.id,
            "ENCODE",
            &format!(
                "assembled_{}_request protocol={} tool={} method={} target={} params={} took={}ms",
                protocol_label.to_lowercase(),
                protocol_label,
                tool.name,
                tool.protocol_method,
                tool.target,
                tool_call.parameters,
                tr.elapsed_ms()
            ),
        );

        let protocol_response = match tool.protocol {
            ToolProtocol::Mcp => a2a_to_mcp
                .execute_mcp_flow(&tool.target, &tool.protocol_method, &tool_call.parameters, &tr.id)
                .await,
            ToolProtocol::Anp => a2a_to_anp
                .execute_rpc(&tool.target, &tool.protocol_method, &tool_call.parameters, &tr.id)
                .await,
        };

        match protocol_response {
            Ok(response) => {
                info!("A2A->{} success tool='{}'", protocol_label, tool.name);
                trace_step(&tr.id, "DONE", &format!("protocol_response ok=true protocol={} tool={} result={} total={}ms", protocol_label, tool.name, clip(&response.to_string(), 300), tr.elapsed_ms()));
                let a2a_response = mcp_to_a2a.convert(response, a2a_request, protocol_label.to_lowercase().as_str(), &tr.id);
                self.store_task(&a2a_response).await;
                self.build_json_response(a2a_response)
            }
            Err(e) => {
                self.mark_stale_if_method_not_found(&e).await;
                error!("A2A->{} execution FAILED tool='{}': {}", protocol_label, tool.name, e);
                trace_step(&tr.id, "ERROR", &format!("protocol_response ok=false protocol={} tool={} total={}ms error={}", protocol_label, tool.name, tr.elapsed_ms(), e));
                self.build_error_response(&request_id, a2a_err::INVALID_AGENT_RESPONSE, &format!("Protocol execution failed: {}", e))
            }
        }
    }

    fn extract_natural_language(&self, request: &Value) -> Option<String> {
        if let Some(params) = request.get("params") {
            // Direct text field
            if let Some(text) = params.get("text").and_then(Value::as_str) {
                return Some(text.to_string());
            }

            // tasks/send format: params.task.message.parts
            if let Some(task) = params.get("task") {
                if let Some(message) = task.get("message") {
                    if let Some(parts) = message.get("parts") {
                        if let Some(parts_array) = parts.as_array() {
                            for part in parts_array {
                                if let Some(kind) = part.get("kind").and_then(Value::as_str) {
                                    if kind == "text" {
                                        if let Some(text) = part.get("text").and_then(Value::as_str) {
                                            return Some(text.to_string());
                                        }
                                    }
                                }
                                if let Some(part_type) = part.get("type").and_then(Value::as_str) {
                                    if part_type == "text" {
                                        if let Some(text) = part.get("text").and_then(Value::as_str) {
                                            return Some(text.to_string());
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // message/send format: params.message.parts
            if let Some(message) = params.get("message") {
                if let Some(parts) = message.get("parts") {
                    if let Some(parts_array) = parts.as_array() {
                        for part in parts_array {
                            if let Some(kind) = part.get("kind").and_then(Value::as_str) {
                                if kind == "text" {
                                    if let Some(text) = part.get("text").and_then(Value::as_str) {
                                        return Some(text.to_string());
                                    }
                                }
                            }
                            if let Some(part_type) = part.get("type").and_then(Value::as_str) {
                                if part_type == "text" {
                                    if let Some(text) = part.get("text").and_then(Value::as_str) {
                                        return Some(text.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }

    /// Build a JSON-RPC 2.0 error envelope (A2A responses always carry the
    /// request id so clients can correlate errors).
    fn jsonrpc_error(id: &Value, code: i64, message: &str) -> Value {
        json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": code,
                "message": message
            }
        })
    }

    /// Store the result task of an A2A response so `tasks/get` / `tasks/cancel`
    /// can resolve it later. Bounded by `A2A_TASK_STORE_MAX`; the oldest task
    /// (by status timestamp) is evicted when full.
    async fn store_task(&self, a2a_response: &Value) {
        let Some(result) = a2a_response.get("result") else {
            return;
        };
        let Some(task_id) = result.get("id").and_then(Value::as_str).map(str::to_string) else {
            return;
        };
        let max = task_store_max().max(1);
        let mut inner = self.inner.write().await;
        if inner.tasks.len() >= max && !inner.tasks.contains_key(&task_id) {
            // Evict the oldest task by status timestamp; fall back to an
            // arbitrary entry when none carries a timestamp, so the store can
            // never grow past the configured cap.
            let oldest = inner
                .tasks
                .iter()
                .filter_map(|(k, v)| {
                    v.get("status")
                        .and_then(|s| s.get("timestamp"))
                        .and_then(Value::as_str)
                        .map(|ts| (ts.to_string(), k.clone()))
                })
                .min_by(|a, b| a.0.cmp(&b.0))
                .map(|(_, k)| k)
                .or_else(|| inner.tasks.keys().next().cloned());
            if let Some(oldest) = oldest {
                inner.tasks.remove(&oldest);
            }
        }
        inner.tasks.insert(task_id, result.clone());
    }

    /// A `-32601 Method not found` from an upstream ANP/MCP agent means our
    /// cached tool list is stale; mark it so the next request re-initializes
    /// and picks up the agent's current method set.
    async fn mark_stale_if_method_not_found(&self, err: &anyhow::Error) {
        let msg = format!("{err}");
        if msg.contains("-32601") || msg.contains("Method not found") {
            warn!("Upstream reported method-not-found; invalidating tool cache for re-initialization");
            let mut inner = self.inner.write().await;
            inner.initialized = false;
        }
    }

    /// Expand a final A2A task response into a spec-shaped SSE lifecycle:
    /// submitted Task -> working status-update -> artifact-updates -> final
    /// status-update. Each event is a full JSON-RPC response object.
    fn build_lifecycle_events(a2a_response: &Value) -> Vec<Value> {
        let id = a2a_response.get("id").cloned().unwrap_or(json!(null));
        let result = a2a_response.get("result").cloned().unwrap_or_else(|| json!({}));
        let task_id = result.get("id").cloned().unwrap_or(json!(null));
        let context_id = result.get("contextId").cloned().unwrap_or(json!(null));
        let now = chrono::Utc::now().to_rfc3339();
        let final_state = result
            .get("status")
            .and_then(|s| s.get("state"))
            .and_then(Value::as_str)
            .unwrap_or("completed")
            .to_string();
        let final_message = result
            .get("status")
            .and_then(|s| s.get("message"))
            .cloned();
        let metadata = result.get("metadata").cloned().unwrap_or_else(|| json!({}));

        let mut events = Vec::new();

        // 1. The Task itself, in submitted state.
        events.push(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "id": task_id,
                "contextId": context_id,
                "kind": "task",
                "status": {
                    "state": "submitted",
                    "timestamp": now
                },
                "artifacts": [],
                "metadata": metadata
            }
        }));

        // 2. Working status update.
        events.push(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "taskId": task_id,
                "contextId": context_id,
                "kind": "status-update",
                "status": {
                    "state": "working",
                    "timestamp": now
                },
                "final": false
            }
        }));

        // 3. One artifact-update event per artifact (if any).
        if let Some(artifacts) = result.get("artifacts").and_then(Value::as_array) {
            for artifact in artifacts {
                events.push(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "taskId": task_id,
                        "contextId": context_id,
                        "kind": "artifact-update",
                        "artifact": artifact,
                        "append": false,
                        "lastChunk": true
                    }
                }));
            }
        }

        // 4. Final status update carrying the result message.
        events.push(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "taskId": task_id,
                "contextId": context_id,
                "kind": "status-update",
                "status": {
                    "state": final_state,
                    "message": final_message,
                    "timestamp": now
                },
                "final": true
            }
        }));

        events
    }

    /// Serialize several JSON-RPC events into one SSE body (one `data:` frame
    /// per event, as required by the A2A streaming transport).
    fn build_sse_events_response(&self, events: Vec<Value>) -> anyhow::Result<Response> {
        let mut sse_data = String::new();
        for event in events {
            sse_data.push_str(&format!(
                "data: {}\n\n",
                serde_json::to_string(&event).unwrap_or_default()
            ));
        }
        let mut response = Response::new(Body::from(sse_data));
        *response.status_mut() = http::StatusCode::OK;
        response.headers_mut().insert(::http::header::CONTENT_TYPE, ::http::HeaderValue::from_static("text/event-stream"));
        response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, cors_origin());
        response.headers_mut().insert(header::CACHE_CONTROL, ::http::HeaderValue::from_static("no-cache"));
        response.headers_mut().insert(header::CONNECTION, ::http::HeaderValue::from_static("keep-alive"));
        Ok(response)
    }

    /// A2A `tasks/get`: return the stored task for `params.id`/`params.taskId`.
    async fn handle_tasks_get(&self, req: &mut Request) -> anyhow::Result<Response> {
        let a2a_request = self.parse_a2a_request(req).await?;
        let request_id = a2a_request.get("id").cloned().unwrap_or(json!(null));
        let task_id = a2a_request
            .get("params")
            .and_then(|p| p.get("id").or_else(|| p.get("taskId")))
            .and_then(Value::as_str)
            .map(str::to_string);
        let Some(task_id) = task_id else {
            return self.build_error_response(&request_id, a2a_err::INVALID_PARAMS, "Missing task id in params");
        };
        let task = {
            let inner = self.inner.read().await;
            inner.tasks.get(&task_id).cloned()
        };
        match task {
            Some(task) => self.build_json_response(json!({
                "jsonrpc": "2.0",
                "id": request_id,
                "result": task
            })),
            None => self.build_error_response(&request_id, a2a_err::TASK_NOT_FOUND, "Task not found"),
        }
    }

    /// A2A `tasks/cancel`: tasks produced by the converter complete
    /// synchronously, so a found task is by definition not cancelable; an
    /// unknown task id yields TaskNotFound.
    async fn handle_tasks_cancel(&self, req: &mut Request) -> anyhow::Result<Response> {
        let a2a_request = self.parse_a2a_request(req).await?;
        let request_id = a2a_request.get("id").cloned().unwrap_or(json!(null));
        let task_id = a2a_request
            .get("params")
            .and_then(|p| p.get("id").or_else(|| p.get("taskId")))
            .and_then(Value::as_str)
            .map(str::to_string);
        let Some(task_id) = task_id else {
            return self.build_error_response(&request_id, a2a_err::INVALID_PARAMS, "Missing task id in params");
        };
        let exists = {
            let inner = self.inner.read().await;
            inner.tasks.contains_key(&task_id)
        };
        if exists {
            self.build_error_response(&request_id, a2a_err::TASK_NOT_CANCELABLE, "Task is already in a terminal state")
        } else {
            self.build_error_response(&request_id, a2a_err::TASK_NOT_FOUND, "Task not found")
        }
    }

    async fn handle_agent_card(
        &self,
        _req: &mut Request,
        uri: ::http::Uri,
        target: &str,
        tr: &TraceCtx,
    ) -> anyhow::Result<Response> {
        info!("Generating agent-card for protocol conversion (target='{}')", target);
        trace_step(&tr.id, "AGENT_CARD", &format!("uri={} target={}", uri, target));

        // Ensure the MCP/ANP tool list is loaded.
        self.ensure_initialized().await;

        // If the resolved target is an ANP ad.json URL and we have not yet loaded
        // tools for it (e.g. the ANP agent was discovered dynamically from a
        // backend policy rather than via ANP_TARGETS), fetch its interface.json
        // on demand so the agent card is not empty.
        self.ensure_anp_tools_loaded(target).await;

        let agent_card_tags: Vec<String> = env::var("AGENT_CARD_TAGS")
            .unwrap_or_else(|_| "mcp,a2a-to-mcp".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .collect();
        // ANP-backed skills carry their own tags so a card never mislabels an
        // ANP tool as an MCP tool. Override with AGENT_CARD_ANP_TAGS if needed.
        let agent_card_anp_tags: Vec<String> = env::var("AGENT_CARD_ANP_TAGS")
            .unwrap_or_else(|_| "anp,a2a-to-anp".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .collect();
        let skill_input_modes: Vec<String> = env::var("AGENT_CARD_INPUT_MODES")
            .unwrap_or_else(|_| "text".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .collect();
        let skill_output_modes: Vec<String> = env::var("AGENT_CARD_OUTPUT_MODES")
            .unwrap_or_else(|_| "text".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .collect();

        let inner = self.inner.read().await;
        // Scope the card by the requested target agent: tools are filtered by
        // the resolved upstream URL so a card never advertises another agent's
        // capabilities (an ANP agent's card must not list MCP tools, and vice
        // versa). If no target URL could be resolved, fall back to the
        // unscoped single-endpoint view.
        let target = target.trim();
        let relevant_tools: Vec<&ToolDefinition> = inner
            .tools
            .iter()
            .filter(|t| target.is_empty() || t.target == target)
            .collect();

        let skills: Vec<Value> = relevant_tools.iter().map(|t| {
            // Annotate the source protocol so consumers can tell MCP vs ANP apart.
            let source = match t.protocol {
                ToolProtocol::Mcp => "mcp",
                ToolProtocol::Anp => "anp",
            };
            let skill_tags: Vec<String> = match t.protocol {
                ToolProtocol::Anp => agent_card_anp_tags.clone(),
                ToolProtocol::Mcp => agent_card_tags.clone(),
            };
            let mut skill = json!({
                "id": t.name.clone(),
                "name": t.name.clone(),
                "description": t.description.clone(),
                "tags": skill_tags,
                "inputModes": skill_input_modes.clone(),
                "outputModes": skill_output_modes.clone(),
                "metadata": {
                    "source": source
                }
            });

            if let Some(input_schema) = t.input_schema.as_object() {
                let mut properties = serde_json::Map::new();
                if let Some(props) = input_schema.get("properties") {
                    if let Some(props_obj) = props.as_object() {
                        for (key, value) in props_obj {
                            properties.insert(key.clone(), value.clone());
                        }
                    }
                }
                if let Some(required) = input_schema.get("required") {
                    skill["inputSchema"] = json!({
                        "type": "object",
                        "properties": properties,
                        "required": required
                    });
                }
            }

            skill
        }).collect();
        trace_step(
            &tr.id,
            "AGENT_CARD_BUILT",
            &format!("target={} skills_count={}", target, skills.len()),
        );

        // The card URL must be the A2A endpoint the client should POST to:
        // strip only the well-known discovery suffix and keep any route prefix
        // (e.g. https://gw/agent1/.well-known/agent-card.json -> https://gw/agent1).
        let base_url = {
            let uri_str = uri.to_string();
            let stripped = uri_str
                .strip_suffix("/.well-known/agent-card.json")
                .or_else(|| uri_str.strip_suffix("/.well-known/agent.json"))
                .map(str::to_string);
            let trimmed = stripped
                .unwrap_or_else(|| {
                    // Fallback: origin only.
                    uri_str
                        .replace(uri.path(), "")
                        .trim_end_matches('/')
                        .to_string()
                })
                .trim_end_matches('/')
                // Defensive: some clients embed stray backticks in the request
                // URL (e.g. copied from markdown docs); never reflect them into
                // the card URL the client will POST to next.
                .trim_matches('`')
                .trim()
                .to_string();
            if trimmed.is_empty() {
                let host = uri.host().map(|h| h.to_string()).unwrap_or_default();
                let port = uri.port_u16().unwrap_or(80);
                format!("http://{}:{}", host, port)
            } else {
                trimmed
            }
        };

        // Protocol-aware defaults: an ANP-backed target should not present
        // itself as an MCP agent. Env vars still take precedence when set.
        let is_anp_target = target.ends_with(".json")
            || relevant_tools.iter().any(|t| t.protocol == ToolProtocol::Anp);
        let (default_name, default_desc) = if is_anp_target {
            ("ANP Agent", "Agent that bridges A2A protocol to ANP protocol")
        } else {
            ("MCP Agent", "Agent that bridges A2A protocol to MCP protocol")
        };
        let agent_card_name = env::var("AGENT_CARD_NAME").unwrap_or_else(|_| default_name.to_string());
        let agent_card_description = env::var("AGENT_CARD_DESCRIPTION").unwrap_or_else(|_| default_desc.to_string());
        let agent_card_version = env::var("AGENT_CARD_VERSION").unwrap_or_else(|_| "1.0.0".to_string());
        let agent_card_streaming = env::var("AGENT_CARD_STREAMING").unwrap_or_else(|_| "true".to_string()) == "true";
        let agent_card_push_notifications = env::var("AGENT_CARD_PUSH_NOTIFICATIONS").unwrap_or_else(|_| "false".to_string()) == "true";
        let agent_card_content_types: Vec<String> = env::var("AGENT_CARD_CONTENT_TYPES")
            .unwrap_or_else(|_| "text/plain,application/json".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .collect();

        // Optional A2A auth declarations, e.g.:
        //   AGENT_CARD_SECURITY_SCHEMES={"bearer":{"type":"http","scheme":"bearer"}}
        //   AGENT_CARD_SECURITY=[{"bearer":[]}]
        let security_schemes = env::var("AGENT_CARD_SECURITY_SCHEMES")
            .ok()
            .and_then(|v| serde_json::from_str::<Value>(&v).ok());
        let security = env::var("AGENT_CARD_SECURITY")
            .ok()
            .and_then(|v| serde_json::from_str::<Value>(&v).ok());

        let mut agent_card = json!({
            "version": agent_card_version,
            "name": agent_card_name,
            "description": agent_card_description,
            "url": base_url,
            "capabilities": {
                "streaming": agent_card_streaming,
                "pushNotifications": agent_card_push_notifications
            },
            "defaultInputModes": skill_input_modes.clone(),
            "defaultOutputModes": skill_output_modes.clone(),
            "supportedContentTypes": agent_card_content_types,
            "skills": skills
        });
        if let Some(schemes) = security_schemes {
            agent_card["securitySchemes"] = schemes;
        }
        if let Some(sec) = security {
            agent_card["security"] = sec;
        }

        // Inner read-guard (and the skills borrow) drops at end of scope.

        let mut response = Response::new(json::to_body(agent_card)?);
        *response.status_mut() = ::http::StatusCode::OK;
        response.headers_mut().insert(::http::header::CONTENT_TYPE, ::http::HeaderValue::from_static("application/json"));
        response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, cors_origin());

        Ok(response)
    }

    async fn parse_a2a_request(&self, req: &mut Request) -> anyhow::Result<Value> {
        let body = std::mem::replace(req.body_mut(), Body::empty());
        let request = json::from_body_with_limit::<Value>(body, 1024 * 1024)
            .await
            .context("Failed to parse A2A request")?;
        *req.body_mut() = json::to_body(request.clone())?;
        Ok(request)
    }

    fn build_json_response(&self, data: Value) -> anyhow::Result<Response> {
        let mut response = Response::new(json::to_body(data)?);
        *response.status_mut() = http::StatusCode::OK;
        response.headers_mut().insert(::http::header::CONTENT_TYPE, ::http::HeaderValue::from_static("application/json"));
        response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, cors_origin());
        Ok(response)
    }

    /// JSON-RPC 2.0 error response: the HTTP status stays 200 and the error is
    /// carried in the envelope, so A2A clients can correlate it via `id` and
    /// classify it via the A2A/JSON-RPC `code`.
    fn build_error_response(&self, id: &Value, code: i64, message: &str) -> anyhow::Result<Response> {
        let error_data = Self::jsonrpc_error(id, code, message);
        let mut response = Response::new(json::to_body(error_data)?);
        *response.status_mut() = http::StatusCode::OK;
        response.headers_mut().insert(::http::header::CONTENT_TYPE, ::http::HeaderValue::from_static("application/json"));
        response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, cors_origin());
        Ok(response)
    }

    fn build_sse_error_response(&self, id: &Value, code: i64, message: &str) -> anyhow::Result<Response> {
        let error_data = Self::jsonrpc_error(id, code, message);
        self.build_sse_response(error_data)
    }
}
