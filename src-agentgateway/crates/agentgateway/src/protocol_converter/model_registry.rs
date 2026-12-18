//! Registry of models registered under `llm.models`, keyed by registered model name.
//!
//! Protocol conversion resolves its intent-recognition model through this registry instead of
//! hardcoding a local provider, so any model registered on the models page can be selected with
//! `protocolHub.llm.model`.

use std::collections::HashMap;

use crate::types::local::{LocalLLMConfig, ResolvedModel};

/// Registered models resolved to upstream credentials, keyed by registered model name.
#[derive(Debug, Clone, Default)]
pub struct ModelRegistry {
    models: HashMap<String, ResolvedModel>,
}

impl ModelRegistry {
    pub fn new(models: Vec<ResolvedModel>) -> Self {
        Self {
            models: models
                .into_iter()
                .map(|m| (m.name.to_string(), m))
                .collect(),
        }
    }

    /// Build a registry from the `llm` section of the local config.
    pub fn from_llm_config(config: &LocalLLMConfig) -> Self {
        Self::new(config.resolve_models())
    }

    /// Look up a registered model by its `llm.models[].name`.
    pub fn get(&self, name: &str) -> Option<&ResolvedModel> {
        self.models.get(name)
    }

    pub fn is_empty(&self) -> bool {
        self.models.is_empty()
    }

    pub fn len(&self) -> usize {
        self.models.len()
    }

    /// Registered model names, for config validation and admin/UI listing.
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.models.keys().map(String::as_str)
    }
}

#[cfg(test)]
mod tests {
    use secrecy::ExposeSecret;
    use serde_json::json;

    use super::*;

    fn registry(value: serde_json::Value) -> ModelRegistry {
        let config: LocalLLMConfig = serde_json::from_value(value).expect("valid llm config");
        ModelRegistry::from_llm_config(&config)
    }

    #[test]
    fn resolves_provider_reference_credentials() {
        let registry = registry(json!({
            "providers": [{
                "name": "deepseek",
                "provider": "openAI",
                "params": {"apiKey": "test-key", "baseUrl": "https://api.deepseek.com/v1"}
            }],
            "models": [
                {"name": "deepseek-v4-flash", "provider": {"reference": "deepseek"}},
                {"name": "deepseek-chat", "provider": {"reference": "deepseek"}, "params": {"model": "deepseek-v3"}}
            ]
        }));
        assert_eq!(registry.len(), 2);

        let model = registry.get("deepseek-v4-flash").expect("registered model");
        assert_eq!(model.model.as_str(), "deepseek-v4-flash");
        assert_eq!(
            model.base_url.as_ref().map(|u| u.as_str()),
            Some("https://api.deepseek.com/v1")
        );
        assert_eq!(
            model.api_key.as_ref().map(|k| k.expose_secret()),
            Some("test-key")
        );

        // params.model overrides only the upstream model name, credentials are inherited.
        let overridden = registry.get("deepseek-chat").expect("registered model");
        assert_eq!(overridden.model.as_str(), "deepseek-v3");
        assert_eq!(overridden.base_url, model.base_url);
    }

    #[test]
    fn resolves_inline_model_credentials() {
        let registry = registry(json!({
            "models": [{
                "name": "qwen-local",
                "provider": "openAI",
                "params": {
                    "model": "qwen2.5:7b",
                    "apiKey": "inline-key",
                    "baseUrl": "http://127.0.0.1:8000/v1"
                }
            }]
        }));
        let model = registry.get("qwen-local").expect("registered model");
        assert_eq!(model.model.as_str(), "qwen2.5:7b");
        assert_eq!(
            model.base_url.as_ref().map(|u| u.as_str()),
            Some("http://127.0.0.1:8000/v1")
        );
        assert_eq!(
            model.api_key.as_ref().map(|k| k.expose_secret()),
            Some("inline-key")
        );
    }

    #[test]
    fn skips_models_with_unknown_provider_reference() {
        let registry = registry(json!({
            "models": [{"name": "ghost", "provider": {"reference": "missing"}}]
        }));
        assert!(registry.is_empty());
        assert!(registry.get("ghost").is_none());
    }
}
