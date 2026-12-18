//! Process-wide protocol hub runtime state, republished by the state manager on every config
//! reload so `protocolHub.llm` changes take effect without restarting the gateway.

use std::sync::Arc;

use once_cell::sync::Lazy;
use tokio::sync::RwLock;
use tracing::{info, warn};

use crate::protocol_converter::llm_client::LlmClientConfig;
use crate::protocol_converter::model_registry::ModelRegistry;
use crate::types::local::{LocalProtocolHubConfig, LocalProtocolHubLlmConfig, ResolvedModel};

static RUNTIME: Lazy<Arc<RwLock<Option<LlmClientConfig>>>> =
    Lazy::new(|| Arc::new(RwLock::new(None)));

/// `protocolHub.llm.model: auto` (or an empty value) picks a registered model automatically.
const AUTO_MODEL: &str = "auto";

/// Shared handle read by the protocol converter for every intent recognition call.
pub fn global() -> Arc<RwLock<Option<LlmClientConfig>>> {
    RUNTIME.clone()
}

/// Resolve `protocolHub.llm.model` against registered models and publish the result.
pub async fn publish(hub: Option<&LocalProtocolHubConfig>, models: &[ResolvedModel]) {
    let next = build(hub, models);
    let previous = RUNTIME.read().await.clone();
    let changed = previous
        .as_ref()
        .map(|c| (&c.provider_name, &c.model, &c.base_url))
        != next.as_ref().map(|c| (&c.provider_name, &c.model, &c.base_url));
    *RUNTIME.write().await = next.clone();
    if changed {
        match &next {
            Some(c) => info!(
                "Protocol intent recognition uses registered model '{}' (upstream '{}', base_url '{}')",
                c.provider_name, c.model, c.base_url
            ),
            None => warn!(
                "intent recognition disabled: no usable registered model under llm.models"
            ),
        }
    }
}

fn build(hub: Option<&LocalProtocolHubConfig>, models: &[ResolvedModel]) -> Option<LlmClientConfig> {
    let registry = ModelRegistry::new(models.to_vec());
    let settings = hub.and_then(|h| h.llm.as_ref());
    let cache_ttl_secs = hub
        .and_then(|h| h.routing.as_ref())
        .and_then(|r| r.cache_ttl_secs)
        .unwrap_or(300);

    let explicit = settings
        .map(|s| s.model.as_str())
        .filter(|name| !name.is_empty() && !name.eq_ignore_ascii_case(AUTO_MODEL))
        .and_then(|name| match registry.get(name) {
            Some(model) => Some(model),
            None => {
                warn!("protocolHub.llm.model '{name}' is not registered under llm.models; falling back to automatic selection");
                None
            }
        });

    // No model selector in the UI yet: fall back to the first chat-capable registered model.
    let auto_settings;
    let (model, settings) = match explicit {
        Some(model) => (model, settings),
        None => {
            let Some(model) = pick_default(models) else {
                warn!("no usable model registered under llm.models (baseUrl required); intent recognition disabled");
                return None;
            };
            info!(
                "protocolHub.llm.model not configured, auto-selected registered model '{}'",
                model.name
            );
            auto_settings = LocalProtocolHubLlmConfig {
                model: model.name.clone(),
                temperature: settings.and_then(|s| s.temperature),
                max_tokens: settings.and_then(|s| s.max_tokens),
                timeout_secs: settings.and_then(|s| s.timeout_secs),
                max_retries: settings.and_then(|s| s.max_retries),
            };
            (model, Some(&auto_settings))
        }
    };
    let Some(settings) = settings else {
        warn!("protocolHub.llm settings missing; intent recognition disabled");
        return None;
    };
    match LlmClientConfig::from_registered_model(model, settings, cache_ttl_secs) {
        Ok(config) => Some(config),
        Err(e) => {
            warn!(
                "failed to configure intent recognition model '{}': {e}",
                model.name
            );
            None
        }
    }
}

/// First registered model usable for chat completions, in llm.models order.
fn pick_default(models: &[ResolvedModel]) -> Option<&ResolvedModel> {
    models
        .iter()
        .filter(|m| has_base_url(m))
        .find(|m| is_chat_model(m) && m.api_key.is_some())
        .or_else(|| models.iter().filter(|m| has_base_url(m)).find(|m| is_chat_model(m)))
        .or_else(|| models.iter().find(|m| has_base_url(m)))
}

fn has_base_url(model: &ResolvedModel) -> bool {
    model.base_url.as_ref().filter(|u| !u.is_empty()).is_some()
}

/// Skip non-conversational models (embedding/rerank/guard/...) when auto-selecting.
fn is_chat_model(model: &ResolvedModel) -> bool {
    const NON_CHAT_HINTS: [&str; 6] = ["embed", "rerank", "guard", "whisper", "tts", "ocr"];
    let name = model.name.as_str().to_lowercase();
    let upstream = model.model.as_str().to_lowercase();
    !NON_CHAT_HINTS
        .iter()
        .any(|hint| name.contains(hint) || upstream.contains(hint))
}
