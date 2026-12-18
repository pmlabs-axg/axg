pub mod a2a_to_anp;
pub mod a2a_to_mcp;
pub mod llm_client;
pub mod mcp_to_a2a;
pub mod model_registry;
pub mod router;
pub mod runtime;

/// Per-request conversion tracing for the A2A<->(MCP|ANP) pipeline.
///
/// Every request entering the converter gets a short correlation id
/// (`tr-xxxxxxxx`); each pipeline stage emits one log line under the
/// `a2a_trace` target so the whole flow can be followed end-to-end:
///
/// ```text
/// INGRESS -> PARSE -> QUERY -> INTENT -> ENCODE -> SEND -> RECV -> DECODE
///         -> REPLY -> DONE | ERROR
/// ```
///
/// Off by default (lines print request parameters and results). Enable with
/// `A2A_TRACE=1`; filter independently via
/// `RUST_LOG=agentgateway::protocol_converter@a2a_trace`.
pub(crate) mod trace_support {
    use std::sync::OnceLock;
    use std::time::Instant;

    static A2A_TRACE: OnceLock<bool> = OnceLock::new();

    pub(crate) fn enabled() -> bool {
        *A2A_TRACE.get_or_init(|| {
            std::env::var("A2A_TRACE")
                .map(|v| {
                    !(v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("off"))
                })
                .unwrap_or(false)
        })
    }

    /// Emit one pipeline stage for request `trace`. `stage` is a short label
    /// (INGRESS/PARSE/...); `fields` carries the key data of that stage.
    pub(crate) fn step(trace: &str, stage: &str, fields: &str) {
        if enabled() {
            tracing::info!(
                target: "a2a_trace",
                trace,
                stage,
                fields,
                "[A2A-TRACE][{trace}] {stage} | {fields}"
            );
        }
    }

    /// Bound a field value so large payloads never flood the log.
    pub(crate) fn clip(s: &str, max: usize) -> String {
        if s.len() <= max {
            return s.to_string();
        }
        let mut end = max;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        format!("{}...(clipped, {} bytes)", &s[..end], s.len())
    }

    /// Per-request trace context: correlation id + pipeline start time, so
    /// every stage can log cumulative latency (`elapsed_ms`).
    pub(crate) struct TraceCtx {
        pub id: String,
        start: Instant,
    }

    impl TraceCtx {
        pub fn new() -> Self {
            Self {
                id: format!("tr-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
                start: Instant::now(),
            }
        }

        /// Milliseconds since the request entered the protocol converter.
        pub fn elapsed_ms(&self) -> u128 {
            self.start.elapsed().as_millis()
        }
    }
}
