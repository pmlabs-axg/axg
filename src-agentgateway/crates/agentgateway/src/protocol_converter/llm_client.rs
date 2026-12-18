use anyhow::Context;
use quick_cache::sync::Cache;
use reqwest::Client;
use secrecy::{ExposeSecret, SecretString};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

use serde_json::{json, Value};
use tracing::{debug, info, warn};

use crate::protocol_converter::runtime;
use crate::types::local::{LocalProtocolHubLlmConfig, ResolvedModel};

const DEFAULT_SYSTEM_PROMPT: &str = "You are a JSON-only intent recognition engine. Output EXACTLY ONE valid JSON object. NO thinking, NO reasoning, NO explanation, NO markdown. Start response with '{' and end with '}'. If you output anything else, the system will crash.";

/// Settings for the registered model that performs intent recognition.
#[derive(Debug, Clone)]
pub struct LlmClientConfig {
    /// Registered model name (`llm.models[].name`), used for logging and cache isolation.
    pub provider_name: String,
    /// Upstream model name sent to the provider.
    pub model: String,
    pub base_url: String,
    pub api_key: Option<SecretString>,
    pub temperature: f64,
    pub max_tokens: u32,
    pub system_prompt: String,
    pub max_retries: u32,
    pub timeout_secs: u64,
    pub cache_ttl_secs: u64,
    pub in_flight_stale_secs: u64,
    pub retry_delay_ms: u64,
}

impl LlmClientConfig {
    pub fn from_registered_model(
        model: &ResolvedModel,
        settings: &LocalProtocolHubLlmConfig,
        cache_ttl_secs: u64,
    ) -> anyhow::Result<Self> {
        let Some(base_url) = model.base_url.as_ref().filter(|u| !u.is_empty()) else {
            anyhow::bail!(
                "registered model '{}' has no baseUrl; set it on the model or its provider",
                model.name
            );
        };
        Ok(Self {
            provider_name: model.name.to_string(),
            model: model.model.to_string(),
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key: model.api_key.clone(),
            temperature: settings.temperature.unwrap_or(0.0) as f64,
            max_tokens: settings.max_tokens.unwrap_or(1024),
            system_prompt: DEFAULT_SYSTEM_PROMPT.to_string(),
            max_retries: settings.max_retries.unwrap_or(1),
            timeout_secs: settings.timeout_secs.unwrap_or(30),
            cache_ttl_secs,
            in_flight_stale_secs: 600,
            retry_delay_ms: 500,
        })
    }

    /// OpenAI-compatible chat completions endpoint.
    fn chat_completions_url(&self) -> String {
        if self.base_url.ends_with("/chat/completions") {
            self.base_url.clone()
        } else {
            format!("{}/chat/completions", self.base_url)
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolProtocol {
    Mcp,
    Anp,
}

#[derive(Debug, Clone)]
pub struct ToolDefinition {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    /// Backend endpoint the tool belongs to. For MCP tools this is the
    /// streamable-HTTP URL; for ANP tools it is the agent discovery (ad.json) URL.
    pub target: String,
    pub protocol: ToolProtocol,
    /// The method name sent on the wire. For MCP it equals `name`; for ANP it is
    /// the raw (un-namespaced) method name, e.g. `hello`, even though `name` may
    /// be namespaced as `anp-demo_hello`.
    pub protocol_method: String,
}

#[derive(Debug, Clone)]
pub struct ToolCall {
    pub intent: String,
    pub tool_name: String,
    pub parameters: Value,
}

#[derive(Debug, Clone)]
struct CacheEntry {
    tool_call: ToolCall,
    timestamp: Instant,
}

/// In-flight request tracking for deduplication.
#[derive(Debug, Clone)]
struct InFlightEntry {
    /// Timestamp when the request started.
    started_at: Instant,
}

#[derive(Clone)]
pub struct LlmClient {
    config: Arc<RwLock<Option<LlmClientConfig>>>,
    http_client: Client,
    cache: Arc<Cache<String, CacheEntry>>,
    /// Tracks in-flight LLM requests to prevent duplicate concurrent calls for the same query.
    in_flight: Arc<RwLock<HashMap<String, InFlightEntry>>>,
}

impl LlmClient {
    pub fn new() -> Self {
        let http_client = Client::builder()
            .timeout(Duration::from_secs(120))
            .pool_max_idle_per_host(10)
            .pool_idle_timeout(Duration::from_secs(120))
            .tcp_keepalive(Duration::from_secs(60))
            .build()
            .expect("Failed to create HTTP client for LLM provider");
        Self {
            config: runtime::global(),
            http_client,
            cache: Arc::new(Cache::new(10000)),
            in_flight: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn is_configured(&self) -> bool {
        self.config.read().await.is_some()
    }

    async fn current_config(&self) -> anyhow::Result<LlmClientConfig> {
        self.config.read().await.clone().ok_or_else(|| {
            anyhow::anyhow!(
                "protocolHub.llm.model is not configured or the registered model is unavailable"
            )
        })
    }

    pub async fn recognize_and_generate_tool_call(
        &self,
        query: &str,
        tools: &[ToolDefinition],
    ) -> anyhow::Result<ToolCall> {
        let config = self.current_config().await?;
        let cache_ttl = Duration::from_secs(config.cache_ttl_secs);
        let tools_json = self.serialize_tools(tools);
        let cache_key = format!("{}:{}:{}", config.provider_name, query, tools_json);

        // 1. Check cache first.
        if let Some(entry) = self.cache.get(&cache_key) {
            if entry.timestamp.elapsed() < cache_ttl {
                info!("Cache hit for query: {}", query);
                return Ok(entry.tool_call.clone());
            }
            // Expired entry: remove it so it does not count against capacity.
            self.cache.remove(&cache_key);
        }

        // 2. Check if there's an in-flight request for the same query.
        // Use a loop to wait for in-flight completion and recheck cache.
        loop {
            let is_in_flight = {
                let in_flight = self.in_flight.read().await;
                in_flight.contains_key(&cache_key)
            };

            if !is_in_flight {
                break;
            }

            // Another request with the same query is in progress, wait and recheck cache.
            info!("Query '{}' is already being processed by another request, waiting...", query);
            tokio::time::sleep(Duration::from_millis(100)).await;

            // Recheck cache after waiting.
            if let Some(entry) = self.cache.get(&cache_key) {
                if entry.timestamp.elapsed() < cache_ttl {
                    info!("Cache hit after waiting for in-flight request: {}", query);
                    return Ok(entry.tool_call.clone());
                }
                self.cache.remove(&cache_key);
            }

            // Also check if the in-flight entry is stale (shouldn't happen normally, but as a safeguard).
            let is_stale = {
                let in_flight = self.in_flight.read().await;
                in_flight.get(&cache_key).map(|e| e.started_at.elapsed() > Duration::from_secs(config.in_flight_stale_secs)).unwrap_or(false)
            };
            if is_stale {
                let mut in_flight = self.in_flight.write().await;
                in_flight.remove(&cache_key);
                break;
            }
        }

        // 3. Register this query as in-flight.
        {
            let mut in_flight = self.in_flight.write().await;
            in_flight.insert(cache_key.clone(), InFlightEntry { started_at: Instant::now() });
        }

        // 4. Execute the registered model call (only one concurrent call per query).
        let result = self.do_recognize_and_generate_tool_call(&config, cache_ttl, query, tools, &tools_json, &cache_key).await;

        // 5. Remove from in-flight regardless of success or failure.
        {
            let mut in_flight = self.in_flight.write().await;
            in_flight.remove(&cache_key);
        }

        result
    }

    async fn do_recognize_and_generate_tool_call(
        &self,
        config: &LlmClientConfig,
        cache_ttl: Duration,
        query: &str,
        tools: &[ToolDefinition],
        tools_json: &str,
        cache_key: &str,
    ) -> anyhow::Result<ToolCall> {
        // Double-check cache after acquiring in-flight lock (another request might have completed).
        if let Some(entry) = self.cache.get(cache_key) {
            if entry.timestamp.elapsed() < cache_ttl {
                info!("Cache hit after acquiring in-flight lock: {}", query);
                return Ok(entry.tool_call.clone());
            }
            self.cache.remove(cache_key);
        }

        let prompt = self.build_prompt(query, tools_json);
        debug!(prompt, "Generated prompt for intent recognition");

        let max_retries = config.max_retries;
        let mut last_error: Option<anyhow::Error> = None;

        for attempt in 0..=max_retries {
            if attempt > 0 {
                info!("Retry attempt {}/{} for query: {}", attempt, max_retries, query);
                tokio::time::sleep(Duration::from_millis(config.retry_delay_ms)).await;
            }

            let response = match self.call_chat_completions(config, &prompt).await {
                Ok(r) => r,
                Err(e) => {
                    warn!("LLM provider call failed (attempt {}): {}", attempt, e);
                    last_error = Some(e);
                    continue;
                }
            };
            debug!("LLM provider raw response: {}", response);

            match self.parse_response(&response, tools).await {
                Ok(mut tool_call) => {
                    info!(
                        "Parsed tool call from LLM response: intent={}, tool={}",
                        tool_call.intent, tool_call.tool_name
                    );
                    debug!(?tool_call, "Full parsed tool call");
                    tool_call = self.enhance_with_query_constraints(tool_call, query, tools);

                    self.cache.insert(cache_key.to_string(), CacheEntry {
                        tool_call: tool_call.clone(),
                        timestamp: Instant::now(),
                    });

                    return Ok(tool_call);
                }
                Err(e) => {
                    warn!("JSON parse failed (attempt {}): {}", attempt, e);
                    last_error = Some(e);
                }
            }
        }

        Err(last_error.unwrap_or_else(|| anyhow::anyhow!("All {} retry attempts failed", max_retries)))
    }

    /// All parameter extraction must be done by LLM intent recognition.
    /// No keyword matching or rule-based extraction is allowed.
    fn enhance_with_query_constraints(
        &self,
        tool_call: ToolCall,
        _query: &str,
        _tools: &[ToolDefinition],
    ) -> ToolCall {
        // Requirement: Use ONLY LLM-based intent recognition.
        // Do NOT add any keyword matching, regex extraction, or rule-based logic here.
        tool_call
    }

    fn serialize_tools(&self, tools: &[ToolDefinition]) -> String {
        let tools_list: Vec<String> = tools
            .iter()
            .map(|t| {
                let params = self.format_tool_params(&t.input_schema);
                let full_desc = t.description.trim();
                format!(
                    "Tool Name: {}\nDescription: {}\nParameters:\n{}",
                    t.name, full_desc, params
                )
            })
            .collect();
        tools_list.join("\n\n---\n\n")
    }

    fn format_tool_params(&self, input_schema: &Value) -> String {
        let properties = input_schema.get("properties").and_then(Value::as_object);
        let required = input_schema.get("required")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        match properties {
            Some(props) => {
                let param_list: Vec<String> = props.iter()
                    .map(|(name, schema)| {
                        let param_type = schema.get("type")
                            .and_then(Value::as_str)
                            .unwrap_or("string");
                        let description = schema.get("description")
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let is_required = required.contains(&name.as_str());
                        let default_val = schema.get("default")
                            .map(|v| format!(", default: {}", v))
                            .unwrap_or_default();

                        let constraints = self.extract_param_constraints(schema);
                        format!(
                            "  - {}: {} (type: {}, {}{}{})",
                            name,
                            if description.is_empty() { "No description".to_string() } else { description.to_string() },
                            param_type,
                            if is_required { "required" } else { "optional" },
                            default_val,
                            if constraints.is_empty() { "".to_string() } else { format!(", {}", constraints) }
                        )
                    })
                    .collect();

                if param_list.is_empty() {
                    "  (none)".to_string()
                } else {
                    param_list.join("\n")
                }
            }
            None => "  (none)".to_string()
        }
    }

    fn extract_param_constraints(&self, schema: &Value) -> String {
        let mut constraints = Vec::new();

        if let Some(min) = schema.get("minimum").and_then(Value::as_f64) {
            constraints.push(format!("min: {}", min));
        }
        if let Some(max) = schema.get("maximum").and_then(Value::as_f64) {
            constraints.push(format!("max: {}", max));
        }
        if let Some(enum_vals) = schema.get("enum").and_then(Value::as_array) {
            let vals: Vec<String> = enum_vals.iter()
                .map(|v| v.to_string())
                .collect();
            constraints.push(format!("enum: [{}]", vals.join(", ")));
        }
        if let Some(pattern) = schema.get("pattern").and_then(Value::as_str) {
            constraints.push(format!("pattern: {}", pattern));
        }

        constraints.join(", ")
    }

    fn build_prompt(&self, query: &str, tools_json: &str) -> String {
        // PROTOCOL_HUB_PROMPT_TEMPLATE_FILE overrides the embedded default template
        // when set. Never panic on a missing or unreadable template file.
        const DEFAULT_PROMPT_TEMPLATE: &str = r#"You are an intent recognition and tool selection engine. Given a user query and a list of available tools, select the single most suitable tool and extract the parameters required by that tool from the query.

Available tools:
{tools}

User query:
{query}

Rules:
- Respond with ONLY a JSON object, no explanation and no markdown fences.
- The JSON object must contain exactly these fields: "intent" (short snake_case intent label), "tool_name" (the exact Tool Name from the list above), "parameters" (object holding the parameter values extracted from the query).
- If no tool is suitable for the query, respond with {"intent": "unknown", "tool_name": "", "parameters": {}}.
- When extracting parameters, pay special attention to quantities. If the user specifies a number of rooms (e.g., "2 rooms", "a room"), include a "room_count" field in the parameters with the numeric value. If not specified, use 1 as the default.
- Also extract "guest_count" (total number of people) and "room_type" if mentioned.

JSON response:
"#;
        let template = match std::env::var("PROTOCOL_HUB_PROMPT_TEMPLATE_FILE") {
            Ok(f) => match std::fs::read_to_string(&f) {
                Ok(t) => t,
                Err(e) => {
                    warn!("Failed to read PROTOCOL_HUB_PROMPT_TEMPLATE_FILE '{f}': {e}, using embedded default template");
                    DEFAULT_PROMPT_TEMPLATE.to_string()
                },
            },
            Err(_) => DEFAULT_PROMPT_TEMPLATE.to_string(),
        };
        template
            .replace("{query}", query)
            .replace("{tools}", tools_json)
    }

    async fn call_chat_completions(
        &self,
        config: &LlmClientConfig,
        prompt: &str,
    ) -> anyhow::Result<String> {
        let request_body = json!({
            "model": config.model,
            "messages": [
                {"role": "system", "content": config.system_prompt},
                {"role": "user", "content": prompt},
            ],
            "temperature": config.temperature,
            "max_tokens": config.max_tokens,
            "stream": false,
        });
        let url = config.chat_completions_url();

        debug!(
            "Sending request to registered model '{}' (upstream '{}'): {}",
            config.provider_name,
            config.model,
            serde_json::to_string(&request_body).unwrap_or_default()
        );

        let mut request = self
            .http_client
            .post(&url)
            .header("Content-Type", "application/json");
        if let Some(key) = &config.api_key {
            request = request.bearer_auth(key.expose_secret());
        }

        let response = tokio::time::timeout(
            Duration::from_secs(config.timeout_secs),
            request.json(&request_body).send(),
        )
        .await
        .with_context(|| {
            format!(
                "Timed out after {}s calling LLM provider '{}'",
                config.timeout_secs, config.provider_name
            )
        })?
        .with_context(|| format!("Failed to connect to LLM provider '{}'", config.provider_name))?;

        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            anyhow::bail!("LLM provider returned error: {} - {}", status, body);
        }

        let response_json: Value = response
            .json()
            .await
            .context("Failed to parse LLM provider response")?;
        let message = response_json
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
            .and_then(|choice| choice.get("message"));

        let mut result = message
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        if result.is_empty() {
            result = message
                .and_then(|m| m.get("reasoning_content"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if !result.is_empty() {
                warn!("LLM provider returned empty content, using reasoning_content as fallback");
            }
        }

        Ok(result)
    }

    async fn parse_response(&self, response: &str, tools: &[ToolDefinition]) -> anyhow::Result<ToolCall> {
        let cleaned = self.extract_json(response);

        let parsed: Value = serde_json::from_str(&cleaned)
            .with_context(|| format!("Failed to parse LLM response as JSON: {}", cleaned))?;

        let tool_name = parsed
            .get("tool_name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        let tool_def = tools.iter().find(|t| t.name == tool_name);

        let parameters = if let Some(tool) = tool_def {
            self.validate_and_fix_parameters(
                parsed.get("parameters").cloned().unwrap_or(json!({})),
                &tool.input_schema
            )
        } else {
            parsed.get("parameters").cloned().unwrap_or(json!({}))
        };

        Ok(ToolCall {
            intent: parsed
                .get("intent")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string(),
            tool_name,
            parameters,
        })
    }

    fn extract_json(&self, response: &str) -> String {
        let response = response.trim();

        let mut best_json = String::new();
        let mut best_score = 0i32;
        let mut start = 0;

        while let Some(brace_start) = response[start..].find('{') {
            let abs_start = start + brace_start;
            let mut depth = 0;
            let mut end = abs_start;

            for (i, ch) in response[abs_start..].char_indices() {
                match ch {
                    '{' => depth += 1,
                    '}' => {
                        depth -= 1;
                        if depth == 0 {
                            end = abs_start + i;
                            break;
                        }
                    },
                    _ => {}
                }
            }

            if depth == 0 && end > abs_start {
                let candidate = &response[abs_start..=end];
                if let Ok(parsed) = serde_json::from_str::<Value>(candidate) {
                    let mut score = 0i32;
                    if parsed.get("intent").and_then(Value::as_str).is_some() {
                        score += 10;
                    }
                    if parsed.get("tool_name").and_then(Value::as_str).is_some() {
                        score += 10;
                    }
                    if parsed.get("parameters").is_some() {
                        score += 5;
                    }
                    if score >= best_score {
                        best_score = score;
                        best_json = candidate.to_string();
                    }
                }
            }

            start = abs_start + 1;
        }

        if !best_json.is_empty() {
            return best_json;
        }

        response.to_string()
    }

    fn validate_and_fix_parameters(&self, params: Value, input_schema: &Value) -> Value {
        let properties = input_schema.get("properties").and_then(Value::as_object);
        let required = input_schema.get("required")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        let mut result = if let Some(obj) = params.as_object() {
            // Filter out null values - they cause issues with MCP servers.
            let filtered: serde_json::Map<String, Value> = obj.iter()
                .filter(|(_, v)| !v.is_null())
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            filtered
        } else {
            serde_json::Map::new()
        };

        if let Some(props) = properties {
            for (param_name, schema) in props {
                let param_type = schema.get("type").and_then(Value::as_str).unwrap_or("string");

                if let Some(value) = result.get(param_name) {
                    let converted = match param_type {
                        "number" | "integer" => {
                            if let Some(s) = value.as_str() {
                                if let Ok(n) = s.parse::<f64>() {
                                    json!(n)
                                } else {
                                    value.clone()
                                }
                            } else {
                                value.clone()
                            }
                        }
                        "boolean" => {
                            if let Some(s) = value.as_str() {
                                match s.to_lowercase().as_str() {
                                    "true" | "yes" | "1" => json!(true),
                                    "false" | "no" | "0" => json!(false),
                                    _ => value.clone(),
                                }
                            } else {
                                value.clone()
                            }
                        }
                        _ => value.clone(),
                    };

                    if &converted != value {
                        result.insert(param_name.clone(), converted);
                    }
                } else if required.contains(&param_name.as_str()) {
                    if let Some(default) = schema.get("default") {
                        result.insert(param_name.clone(), default.clone());
                    }
                }
            }
        }

        // Apply range validation and semantic fixes based on schema.
        let result = self.apply_range_and_semantic_validation(result, properties, &required);

        json!(result)
    }

    /// Check if all required parameters are present.
    pub fn check_required_params(&self, params: &Value, input_schema: &Value) -> Vec<String> {
        let mut missing = Vec::new();

        if let Some(required) = input_schema.get("required").and_then(Value::as_array) {
            if let Some(obj) = params.as_object() {
                for req in required {
                    if let Some(param_name) = req.as_str() {
                        if !obj.contains_key(param_name) || obj.get(param_name).map(|v| v.is_null()).unwrap_or(true) {
                            missing.push(param_name.to_string());
                        }
                    }
                }
            }
        }

        missing
    }

    /// Apply range validation and semantic corrections based on JSON Schema.
    /// This is a generic validator that uses schema metadata (description, minimum, maximum, etc.).
    /// to validate and fix parameters without hardcoding specific tool logic.
    fn apply_range_and_semantic_validation(
        &self,
        mut params: serde_json::Map<String, Value>,
        properties: Option<&serde_json::Map<String, Value>>,
        _required: &[&str],
    ) -> serde_json::Map<String, Value> {
        let Some(props) = properties else { return params };

        // First pass: collect range constraints from schema.
        let mut range_constraints: std::collections::HashMap<String, (Option<f64>, Option<f64>)> = std::collections::HashMap::new();
        let mut param_descriptions: std::collections::HashMap<String, String> = std::collections::HashMap::new();

        for (param_name, schema) in props {
            let min = schema.get("minimum").and_then(Value::as_f64);
            let max = schema.get("maximum").and_then(Value::as_f64);
            range_constraints.insert(param_name.clone(), (min, max));

            if let Some(desc) = schema.get("description").and_then(Value::as_str) {
                param_descriptions.insert(param_name.clone(), desc.to_lowercase());
            }
        }

        // Second pass: detect and fix out-of-range values by swapping with other parameters.
        let param_names: Vec<String> = params.keys().cloned().collect();
        for param_name in &param_names {
            if let Some(value) = params.get(param_name) {
                if let Some(num) = value.as_f64() {
                    if let Some((min, max)) = range_constraints.get(param_name) {
                        let out_of_range = match (min, max) {
                            (Some(min), Some(max)) => num < *min || num > *max,
                            (Some(min), None) => num < *min,
                            (None, Some(max)) => num > *max,
                            (None, None) => false,
                        };

                        if out_of_range {
                            info!("Parameter '{}' value {} is out of range [{:?}, {:?}], attempting semantic fix",
                                param_name, num, min, max);

                            // Try to find a swap candidate among other parameters.
                            if let Some(fixed_params) = self.try_swap_out_of_range_param(
                                &mut params, param_name, num, &range_constraints, &param_descriptions
                            ) {
                                params = fixed_params;
                            }
                        }
                    }
                }
            }
        }

        params
    }

    /// Try to fix an out-of-range parameter by swapping with another parameter that has a compatible range.
    /// This uses purely schema-based heuristics (no hardcoded tool names).
    fn try_swap_out_of_range_param(
        &self,
        params: &mut serde_json::Map<String, Value>,
        out_of_range_param: &str,
        out_of_range_value: f64,
        range_constraints: &std::collections::HashMap<String, (Option<f64>, Option<f64>)>,
        param_descriptions: &std::collections::HashMap<String, String>,
    ) -> Option<serde_json::Map<String, Value>> {
        let _out_desc = param_descriptions.get(out_of_range_param).cloned().unwrap_or_default();

        for (other_param, (other_min, other_max)) in range_constraints {
            if other_param == out_of_range_param {
                continue;
            }

            // Check if the other parameter currently has a value.
            if let Some(other_value) = params.get(other_param).and_then(Value::as_f64) {
                // Check if the out-of-range value fits in the other parameter's range.
                let fits_other = match (other_min, other_max) {
                    (Some(min), Some(max)) => out_of_range_value >= *min && out_of_range_value <= *max,
                    (Some(min), None) => out_of_range_value >= *min,
                    (None, Some(max)) => out_of_range_value <= *max,
                    (None, None) => true,
                };

                // Check if the other parameter's value fits in the out-of-range parameter's range.
                let out_range = range_constraints.get(out_of_range_param)?;
                let fits_original = match (out_range.0, out_range.1) {
                    (Some(min), Some(max)) => other_value >= min && other_value <= max,
                    (Some(min), None) => other_value >= min,
                    (None, Some(max)) => other_value <= max,
                    (None, None) => true,
                };

                if fits_other && fits_original {
                    info!("Swapping parameters: '{}' <-> '{}' (values: {} <-> {})",
                        out_of_range_param, other_param, out_of_range_value, other_value);

                    let mut new_params = params.clone();
                    new_params.insert(out_of_range_param.to_string(), json!(other_value));
                    new_params.insert(other_param.clone(), json!(out_of_range_value));
                    return Some(new_params);
                }
            }
        }

        None
    }
}