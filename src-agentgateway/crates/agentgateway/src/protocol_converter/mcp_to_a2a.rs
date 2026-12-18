use serde_json::{json, Value};
use tracing::debug;

use crate::protocol_converter::trace_support::step as trace_step;

#[derive(Clone)]
pub struct MCPToA2AConverter;

impl MCPToA2AConverter {
    pub fn new() -> Self {
        Self
    }

    pub fn convert(
        &self,
        protocol_response: Value,
        a2a_request: Value,
        source: &str,
        trace: &str,
    ) -> Value {
        debug!(?protocol_response, "Converting protocol response to A2A");

        let default_id = json!(1);
        let id = a2a_request.get("id").unwrap_or(&default_id);

        let result = self.build_a2a_result(protocol_response, &a2a_request, source);

        let a2a_response = json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result
        });

        let state = a2a_response
            .get("result")
            .and_then(|r| r.get("status"))
            .and_then(|s| s.get("state"))
            .and_then(Value::as_str)
            .unwrap_or("unknown");
        let task_id = a2a_response
            .get("result")
            .and_then(|r| r.get("id"))
            .and_then(Value::as_str)
            .unwrap_or("-");
        let artifact_count = a2a_response
            .get("result")
            .and_then(|r| r.get("artifacts"))
            .and_then(Value::as_array)
            .map(|a| a.len())
            .unwrap_or(0);
        trace_step(
            trace,
            "REPLY",
            &format!(
                "assembled_a2a_reply source={} a2a_id={} task_id={} state={} artifacts={}",
                source, id, task_id, state, artifact_count
            ),
        );
        debug!(?a2a_response, "Built A2A response");
        a2a_response
    }

    fn build_a2a_result(&self, protocol_response: Value, a2a_request: &Value, source: &str) -> Value {
        let mcp_response = protocol_response;
        let params = a2a_request.get("params");
        let task_id = params
            .and_then(|p| p.get("message"))
            .and_then(|m| m.get("taskId"))
            .cloned()
            // tasks/send (A2A v0.2) carries the task id as params.id.
            .or_else(|| params.and_then(|p| p.get("id")).cloned())
            // Some clients nest it under params.task.id.
            .or_else(|| {
                params
                    .and_then(|p| p.get("task"))
                    .and_then(|t| t.get("id"))
                    .cloned()
            })
            .unwrap_or_else(|| json!(uuid::Uuid::new_v4().to_string()));

        let context_id = params
            .and_then(|p| p.get("message"))
            .and_then(|m| m.get("contextId"))
            .cloned()
            .unwrap_or_else(|| json!(uuid::Uuid::new_v4().to_string()));

        let is_error = mcp_response.get("error").is_some();
        let state = if is_error { "failed" } else { "completed" };
        let context_id_str = context_id.as_str().unwrap_or("unknown").to_string();
        let status_message = self.build_message(&mcp_response, is_error, &context_id_str);
        let artifacts = self.build_artifacts(&mcp_response, is_error);

        json!({
            "id": task_id,
            "contextId": context_id,
            "kind": "task",
            "status": {
                "state": state,
                "message": status_message,
                "timestamp": chrono::Utc::now().to_rfc3339()
            },
            "artifacts": artifacts,
            "metadata": {
                "source": source,
                "converted": true
            }
        })
    }

    fn build_message(&self, mcp_response: &Value, is_error: bool, context_id: &str) -> Value {
        let default_result = json!({});
        let mcp_result = mcp_response.get("result").unwrap_or(&default_result);
        let mcp_error = mcp_response.get("error").unwrap_or(&default_result);

        let text_content = if is_error {
            let error_msg = mcp_error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Unknown error");
            format!("Error: {}", error_msg)
        } else {
            self.extract_text_from_mcp_result(mcp_result)
        };

        let parts = vec![
            json!({
                "kind": "text",
                "text": text_content
            })
        ];

        json!({
            "kind": "message",
            "messageId": uuid::Uuid::new_v4().to_string(),
            "parts": parts,
            "role": "agent",
            "contextId": context_id
        })
    }

    fn extract_text_from_mcp_result(&self, mcp_result: &Value) -> String {
        // Try to extract readable text content from the MCP result.
        if let Some(content) = mcp_result.get("content") {
            if let Some(content_array) = content.as_array() {
                let texts: Vec<String> = content_array
                    .iter()
                    .filter_map(|item| {
                        if let Some(text) = item.get("text").and_then(Value::as_str) {
                            Some(text.to_string())
                        } else if let Some(data) = item.get("data").and_then(Value::as_str) {
                            Some(data.to_string())
                        } else {
                            None
                        }
                    })
                    .collect();
                if !texts.is_empty() {
                    return texts.join("\n");
                }
            } else if let Some(text) = content.as_str() {
                return text.to_string();
            }
        }

        // Try other common fields.
        if let Some(text) = mcp_result.get("text").and_then(Value::as_str) {
            return text.to_string();
        }

        if let Some(result_text) = mcp_result.get("result").and_then(Value::as_str) {
            return result_text.to_string();
        }

        // If no text can be extracted, return the formatted JSON.
        serde_json::to_string_pretty(mcp_result).unwrap_or_else(|_| "Result received".to_string())
    }

    fn build_artifacts(&self, mcp_response: &Value, is_error: bool) -> Vec<Value> {
        let default_result = json!({});
        let mcp_result = mcp_response.get("result").unwrap_or(&default_result);
        let mcp_error = mcp_response.get("error").unwrap_or(&default_result);

        let mut artifacts = Vec::new();

        if let Some(content) = mcp_result.get("content").and_then(Value::as_array) {
            for (idx, item) in content.iter().enumerate() {
                let item_type = item.get("type").and_then(Value::as_str).unwrap_or("text");
                let text = match item_type {
                    "text" => item.get("text").and_then(Value::as_str).unwrap_or("").to_string(),
                    _ => serde_json::to_string(item).unwrap_or_default(),
                };

                let parts = vec![json!({
                    "kind": "text",
                    "text": text
                })];

                artifacts.push(json!({
                    "artifactId": format!("artifact-{}", idx + 1),
                    "name": format!("Result {}", idx + 1),
                    "parts": parts
                }));
            }
        } else if is_error {
            let error_msg = mcp_error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Unknown error");
            let parts = vec![json!({
                "kind": "text",
                "text": format!("Error: {}", error_msg)
            })];
            artifacts.push(json!({
                "artifactId": "artifact-error",
                "name": "Error",
                "parts": parts
            }));
        } else {
            let text = self.extract_text_from_mcp_result(mcp_result);
            let parts = vec![json!({
                "kind": "text",
                "text": text
            })];
            artifacts.push(json!({
                "artifactId": "artifact-1",
                "name": "Result",
                "parts": parts
            }));
        }

        artifacts
    }

}
