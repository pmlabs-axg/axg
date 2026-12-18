import { useState } from "react";
import {
  DatabaseZap,
  FileKey2,
  Globe2,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import type { SchemaHelp } from "../schemaHelp";
import { EnumSelector } from "../components/EnumSelector";
import { Field, FieldGroup, StatusBanner } from "../components/Primitives";
import { MiniMonacoEditor } from "../components/MiniMonacoEditor";
import { ListEditor } from "./ListEditor";
import { PolicySection } from "./PolicyLayout";
import { ResultingYaml } from "./ResultingYaml";
import { cleanEmpty, parseYamlText, toYamlMappingText } from "./policyUtils";
import type { McpAuthenticationDraft } from "./types";
import type { LocalMcpAuthentication } from "../gateway-config";

type AuthMode = "strict" | "optional" | "permissive";
type JwksMode = "url" | "file" | "inline";

type FieldErrors = Partial<Record<"issuer" | "jwks" | "metadata", string>>;

export function McpAuthenticationPolicyEditor(props: {
  formId?: string;
  authentication: McpAuthenticationDraft | null | undefined;
  help: SchemaHelp;
  saving: boolean;
  onSave: (authentication: McpAuthenticationDraft) => void;
}) {
  const initialJwks = props.authentication?.jwks;
  const initialJwksMode: JwksMode =
    isRecord(initialJwks) && typeof initialJwks.file === "string"
      ? "file"
      : isRecord(initialJwks) && typeof initialJwks.url === "string"
        ? "url"
        : "inline";
  const [mode, setMode] = useState<AuthMode>(
    props.authentication?.mode ?? "strict",
  );
  const [issuer, setIssuer] = useState(props.authentication?.issuer ?? "");
  const [audiences, setAudiences] = useState(
    props.authentication?.audiences ?? [],
  );
  const [clientId, setClientId] = useState(
    props.authentication?.clientId ?? "",
  );
  const [jwksMode, setJwksMode] = useState<JwksMode>(initialJwksMode);
  const [jwksValue, setJwksValue] = useState(() =>
    jwksText(initialJwks, initialJwksMode),
  );
  const [resourceMetadata, setResourceMetadata] = useState(() =>
    toYamlMappingText(props.authentication?.resourceMetadata),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const preview = safeBuild();

  function build() {
    return cleanEmpty({
      mode,
      issuer: issuer.trim(),
      audiences,
      clientId: clientId.trim() || null,
      jwks: buildJwks(jwksMode, jwksValue),
      resourceMetadata: resourceMetadata.trim()
        ? parseYamlText(resourceMetadata)
        : {},
    }) as McpAuthenticationDraft;
  }

  function safeBuild() {
    try {
      return build();
    } catch {
      return {
        error:
          "资源元数据须为 YAML，且内联 JWKS 须为有效 JSON。",
      };
    }
  }

  function save() {
    try {
      const nextErrors: FieldErrors = {};
      if (!issuer.trim()) nextErrors.issuer = "Issuer 为必填。";
      if (!jwksValue.trim()) nextErrors.jwks = "JWKS 来源为必填。";
      if (jwksMode === "inline") JSON.parse(jwksValue);
      if (resourceMetadata.trim()) {
        const parsed = parseYamlText(resourceMetadata);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          nextErrors.metadata = "资源元数据须为 YAML 映射。";
      }
      setErrors(nextErrors);
      if (Object.keys(nextErrors).length) {
        setError("请先修正标红字段再保存");
        return;
      }
      setError(null);
      props.onSave(build());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "MCP 认证策略无效",
      );
    }
  }

  return (
    <form
      id={props.formId}
      className="policy-editor-stack"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <PolicySection
        icon={<ShieldCheck size={17} />}
        title="强制校验"
        description="控制 MCP 请求是否必须携带有效 JWT。"
      >
        <FieldGroup
          label="校验模式"
          tooltip={props.help.field<LocalMcpAuthentication>(
            "LocalMcpAuthentication",
            "mode",
          )}
        >
          <EnumSelector
            ariaLabel="校验模式"
            value={mode}
            schema={props.help.node(["$defs", "McpAuthenticationMode"])}
            labels={{
              strict: "严格",
              optional: "可选",
              permissive: "宽松",
            }}
            onChange={(value) => setMode(value as AuthMode)}
          />
        </FieldGroup>
      </PolicySection>

      <PolicySection
        icon={
          jwksMode === "url" ? (
            <DatabaseZap size={17} />
          ) : (
            <FileKey2 size={17} />
          )
        }
        title="签名密钥"
        description="配置用于验证令牌签名的 JWKS 来源。"
      >
        <FieldGroup
          label="JWKS 来源"
          tooltip={props.help.field<LocalMcpAuthentication>(
            "LocalMcpAuthentication",
            "jwks",
          )}
        >
          <div className="segmented-control compact">
            <button
              className={jwksMode === "url" ? "active" : ""}
              type="button"
              onClick={() => {
                setJwksMode("url");
                setJwksValue("");
              }}
            >
              远程 URL
            </button>
            <button
              className={jwksMode === "file" ? "active" : ""}
              type="button"
              onClick={() => {
                setJwksMode("file");
                setJwksValue("");
              }}
            >
              本地文件
            </button>
            <button
              className={jwksMode === "inline" ? "active" : ""}
              type="button"
              onClick={() => {
                setJwksMode("inline");
                setJwksValue('{\n  "keys": []\n}');
              }}
            >
              内联 JSON
            </button>
          </div>
        </FieldGroup>
        {jwksMode === "inline" ? (
          <FieldGroup
            label="内联 JWKS"
            className={errors.jwks ? "invalid" : undefined}
            hint={errors.jwks}
          >
            <MiniMonacoEditor
              language="json"
              value={jwksValue}
              invalid={Boolean(errors.jwks)}
              onChange={setJwksValue}
            />
          </FieldGroup>
        ) : (
          <Field
            label={jwksMode === "url" ? "JWKS URL" : "JWKS 文件"}
            className={errors.jwks ? "invalid" : undefined}
            hint={errors.jwks}
          >
            <input
              value={jwksValue}
              onChange={(event) => setJwksValue(event.target.value)}
              placeholder={
                jwksMode === "url"
                  ? "https://issuer.example.com/.well-known/jwks.json"
                  : "$HOME/.secrets/jwks.json"
              }
            />
          </Field>
        )}
      </PolicySection>

      <PolicySection
        icon={<Globe2 size={17} />}
        title="令牌校验"
        description="按 issuer 与 audience 限制可接受的 MCP 令牌。"
      >
        <Field
          label="Issuer"
          tooltip={props.help.field<LocalMcpAuthentication>(
            "LocalMcpAuthentication",
            "issuer",
          )}
          className={errors.issuer ? "invalid" : undefined}
          hint={errors.issuer}
        >
          <input
            value={issuer}
            aria-invalid={Boolean(errors.issuer)}
            onChange={(event) => setIssuer(event.target.value)}
            placeholder="https://issuer.example.com"
          />
        </Field>
        <ListEditor
          label="Audiences"
          tooltip={props.help.field<LocalMcpAuthentication>(
            "LocalMcpAuthentication",
            "audiences",
          )}
          values={audiences}
          placeholder="mcp://gateway"
          emptyText="暂未配置 audience 限制。"
          onChange={setAudiences}
        />
        <Field
          label="Client ID"
          tooltip={props.help.field<LocalMcpAuthentication>(
            "LocalMcpAuthentication",
            "clientId",
          )}
        >
          <input
            value={clientId ?? ""}
            onChange={(event) => setClientId(event.target.value)}
            placeholder="optional OAuth client ID"
          />
        </Field>
      </PolicySection>

      <PolicySection
        icon={<KeyRound size={17} />}
        title="受保护资源元数据"
        description="向 MCP 客户端公布的 OAuth 受保护资源元数据。"
      >
        <FieldGroup
          label="资源元数据 YAML"
          tooltip={props.help.field<LocalMcpAuthentication>(
            "LocalMcpAuthentication",
            "resourceMetadata",
          )}
          className={errors.metadata ? "invalid" : undefined}
          hint={errors.metadata}
        >
          <MiniMonacoEditor
            language="yaml"
            value={resourceMetadata}
            invalid={Boolean(errors.metadata)}
            onChange={setResourceMetadata}
          />
        </FieldGroup>
      </PolicySection>

      <ResultingYaml value={preview} />
      {error ? (
        <StatusBanner state="bad" title="MCP 认证策略无效">
          {error}
        </StatusBanner>
      ) : null}
    </form>
  );
}

function buildJwks(mode: JwksMode, value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (mode === "url") return { url: trimmed };
  if (mode === "file") return { file: trimmed };
  JSON.parse(trimmed);
  return trimmed;
}

function jwksText(value: unknown, mode: JwksMode) {
  if (mode === "url" && isRecord(value) && typeof value.url === "string")
    return value.url;
  if (mode === "file" && isRecord(value) && typeof value.file === "string")
    return value.file;
  if (typeof value === "string") return value;
  return '{\n  "keys": []\n}';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
