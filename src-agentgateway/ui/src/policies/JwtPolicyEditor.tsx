import { useState } from "react";
import { DatabaseZap, FileKey2, Globe2, ShieldCheck } from "lucide-react";
import type { SchemaHelp } from "../schemaHelp";
import { MiniMonacoEditor } from "../components/MiniMonacoEditor";
import { Field, FieldGroup, StatusBanner } from "../components/Primitives";
import {
  authorizationLocationFrom,
  authorizationLocationToValue,
  CredentialLocationSetting,
} from "./AuthorizationLocation";
import { ListEditor } from "./ListEditor";
import { PolicySection } from "./PolicyLayout";
import { ResultingYaml } from "./ResultingYaml";
import type { JwtPolicy } from "./types";
import { cleanEmpty, toText } from "./policyUtils";
import type { JWTValidationOptions, LocalJwtConfig } from "../gateway-config";

type JwtMode = "strict" | "optional" | "permissive";
type JwksMode = "file" | "url" | "inline";

type JwtDraft = Omit<JwtPolicy, "location" | "jwtValidationOptions"> & {
  location?: unknown;
  jwtValidationOptions?: {
    requiredClaims?: string[];
  };
};

type JwtFieldErrors = Partial<
  Record<"issuer" | "jwksUrl" | "jwksFile" | "jwksInline", string>
>;

const commonClaims = ["exp", "nbf", "aud", "iss", "sub"] as const;

const modeOptions: Array<{
  value: JwtMode;
  label: string;
  description: string;
}> = [
  {
    value: "strict",
    label: "严格",
    description: "拒绝未携带有效令牌的请求。",
  },
  {
    value: "optional",
    label: "可选",
    description: "存在令牌时进行校验。",
  },
  {
    value: "permissive",
    label: "宽松",
    description: "继续放行流量，并在可能时解析 JWT 数据。",
  },
];

const jwksOptions: Array<{
  value: JwksMode;
  label: string;
  description: string;
}> = [
  {
    value: "url",
    label: "远程 URL",
    description: "从签发方 JWKS 端点获取签名密钥。",
  },
  {
    value: "file",
    label: "本地文件",
    description: "从网关主机上的文件读取签名密钥。",
  },
  {
    value: "inline",
    label: "内联 JSON",
    description: "直接将 JWKS 文档粘贴到策略中。",
  },
];

export function JwtPolicyEditor(props: {
  formId?: string;
  jwt: JwtDraft | null | undefined;
  help: SchemaHelp;
  saving: boolean;
  onSave: (jwt: JwtPolicy) => void;
}) {
  const initialJwks = props.jwt?.jwks;
  const initialJwksMode: JwksMode =
    isRecord(initialJwks) && typeof initialJwks.url === "string"
      ? "url"
      : isRecord(initialJwks) && typeof initialJwks.file === "string"
        ? "file"
        : initialJwks
          ? "inline"
          : "url";

  const [mode, setMode] = useState<JwtMode>(props.jwt?.mode ?? "strict");
  const [location, setLocation] = useState(() =>
    authorizationLocationFrom(props.jwt?.location),
  );
  const [issuer, setIssuer] = useState(props.jwt?.issuer ?? "");
  const [audiences, setAudiences] = useState(props.jwt?.audiences ?? []);
  const [jwksMode, setJwksMode] = useState<JwksMode>(initialJwksMode);
  const [jwksFile, setJwksFile] = useState(
    isRecord(initialJwks) && typeof initialJwks.file === "string"
      ? initialJwks.file
      : "",
  );
  const [jwksUrl, setJwksUrl] = useState(
    isRecord(initialJwks) && typeof initialJwks.url === "string"
      ? initialJwks.url
      : "",
  );
  const [jwksInline, setJwksInline] = useState(
    initialJwksMode === "inline"
      ? toText(initialJwks ?? { keys: [] })
      : '{\n  "keys": []\n}',
  );
  const [requiredClaims, setRequiredClaims] = useState(
    () => new Set(props.jwt?.jwtValidationOptions?.requiredClaims ?? ["exp"]),
  );
  const [fieldErrors, setFieldErrors] = useState<JwtFieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  const preview = safeBuildJwtPolicy();

  function buildJwtPolicy() {
    return cleanEmpty({
      mode,
      location: authorizationLocationToValue(location),
      issuer,
      audiences,
      jwks: buildJwks(),
      jwtValidationOptions: {
        requiredClaims: Array.from(requiredClaims),
      },
    }) as JwtPolicy;
  }

  function buildJwks() {
    if (jwksMode === "file")
      return jwksFile.trim() ? { file: jwksFile.trim() } : undefined;
    if (jwksMode === "url")
      return jwksUrl.trim() ? { url: jwksUrl.trim() } : undefined;
    if (!jwksInline.trim()) return undefined;
    JSON.parse(jwksInline);
    return jwksInline;
  }

  function safeBuildJwtPolicy() {
    try {
      return buildJwtPolicy();
    } catch {
      return {
        error: "内联 JWKS 须为有效 JSON 后才能保存。",
      };
    }
  }

  function save() {
    try {
      setError(null);
      const validationErrors = validateJwtPolicy();
      setFieldErrors(validationErrors);
      if (Object.keys(validationErrors).length) {
        setError("请先修正标红字段再保存");
        return;
      }
      props.onSave(buildJwtPolicy());
    } catch (err) {
      setError(err instanceof Error ? err.message : "JWT 策略无效");
    }
  }

  function validateJwtPolicy() {
    const errors: JwtFieldErrors = {};
    if (!issuer.trim()) errors.issuer = "Issuer 为必填。";
    if (jwksMode === "url" && !jwksUrl.trim())
      errors.jwksUrl = "JWKS URL 为必填。";
    if (jwksMode === "file" && !jwksFile.trim())
      errors.jwksFile = "JWKS 文件为必填。";
    if (jwksMode === "inline") {
      if (!jwksInline.trim()) {
        errors.jwksInline = "内联 JWKS 为必填。";
      } else {
        try {
          JSON.parse(jwksInline);
        } catch {
          errors.jwksInline = "内联 JWKS 须为有效 JSON。";
        }
      }
    }
    return errors;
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
        description="选择请求无令牌或令牌无法校验时网关的行为。"
      >
        <FieldGroup
          label="校验模式"
          tooltip={props.help.field<LocalJwtConfig>("LocalJwtConfig", "mode")}
        >
          <div className="option-card-grid">
            {modeOptions.map((option) => (
              <button
                className={
                  mode === option.value ? "option-card active" : "option-card"
                }
                type="button"
                key={option.value}
                onClick={() => setMode(option.value)}
              >
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </button>
            ))}
          </div>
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
          tooltip={props.help.field<LocalJwtConfig>("LocalJwtConfig", "jwks")}
        >
          <div className="option-card-grid">
            {jwksOptions.map((option) => (
              <button
                className={
                  jwksMode === option.value
                    ? "option-card active"
                    : "option-card"
                }
                type="button"
                key={option.value}
                onClick={() => {
                  setJwksMode(option.value);
                  clearJwksErrors();
                }}
              >
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </button>
            ))}
          </div>
        </FieldGroup>
        {jwksMode === "file" ? (
          <Field
            label="JWKS 文件"
            tooltip={props.help.field<LocalJwtConfig>("LocalJwtConfig", "jwks")}
            className={fieldErrors.jwksFile ? "invalid" : undefined}
            hint={fieldErrors.jwksFile}
          >
            <input
              value={jwksFile}
              aria-invalid={Boolean(fieldErrors.jwksFile)}
              onChange={(event) => {
                setJwksFile(event.target.value);
                clearFieldError("jwksFile");
              }}
              placeholder="./manifests/jwt/pub-key"
            />
          </Field>
        ) : jwksMode === "url" ? (
          <Field
            label="JWKS URL"
            tooltip={props.help.field<LocalJwtConfig>("LocalJwtConfig", "jwks")}
            className={fieldErrors.jwksUrl ? "invalid" : undefined}
            hint={fieldErrors.jwksUrl}
          >
            <input
              value={jwksUrl}
              aria-invalid={Boolean(fieldErrors.jwksUrl)}
              onChange={(event) => {
                setJwksUrl(event.target.value);
                clearFieldError("jwksUrl");
              }}
              placeholder="https://issuer.example.com/.well-known/jwks.json"
            />
          </Field>
        ) : (
          <FieldGroup
            label="内联 JWKS"
            tooltip={props.help.field<LocalJwtConfig>("LocalJwtConfig", "jwks")}
            className={fieldErrors.jwksInline ? "invalid" : undefined}
            hint={fieldErrors.jwksInline}
          >
            <MiniMonacoEditor
              language="json"
              value={jwksInline}
              invalid={Boolean(fieldErrors.jwksInline)}
              onChange={(value) => {
                setJwksInline(value);
                clearFieldError("jwksInline");
              }}
            />
          </FieldGroup>
        )}
      </PolicySection>

      <PolicySection
        icon={<Globe2 size={17} />}
        title="令牌校验"
        description="按 issuer、audience 与必填声明限制可接受的令牌。"
      >
        <Field
          label="Issuer"
          tooltip={props.help.field<LocalJwtConfig>("LocalJwtConfig", "issuer")}
          className={fieldErrors.issuer ? "invalid" : undefined}
          hint={fieldErrors.issuer}
        >
          <input
            value={issuer}
            aria-invalid={Boolean(fieldErrors.issuer)}
            onChange={(event) => {
              setIssuer(event.target.value);
              clearFieldError("issuer");
            }}
            placeholder="https://issuer.example.com"
          />
        </Field>

        <ListEditor
          label="Audiences"
          tooltip={props.help.field<LocalJwtConfig>(
            "LocalJwtConfig",
            "audiences",
          )}
          values={audiences}
          placeholder="api://gateway"
          emptyText="暂未配置 audience 限制。"
          onChange={setAudiences}
        />

        <FieldGroup
          label="必填声明"
          tooltip={props.help.field<JWTValidationOptions>(
            "JWTValidationOptions",
            "requiredClaims",
          )}
        >
          <div className="method-grid">
            {commonClaims.map((claim) => (
              <button
                className={
                  requiredClaims.has(claim)
                    ? "choice-pill active"
                    : "choice-pill"
                }
                type="button"
                key={claim}
                onClick={() =>
                  setRequiredClaims((current) => toggleClaim(current, claim))
                }
              >
                {claim}
              </button>
            ))}
          </div>
        </FieldGroup>
      </PolicySection>

      <CredentialLocationSetting
        value={location}
        help={props.help}
        defaultDescription="默认：Authorization: Bearer token"
        description="覆盖此策略从请求中读取 JWT 的位置。"
        onChange={setLocation}
      />

      <ResultingYaml value={preview} />

      {error ? (
        <StatusBanner state="bad" title="JWT 策略无效">
          {error}
        </StatusBanner>
      ) : null}
    </form>
  );

  function clearFieldError(field: keyof JwtFieldErrors) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setError(null);
  }

  function clearJwksErrors() {
    setFieldErrors((current) => {
      const next = { ...current };
      delete next.jwksUrl;
      delete next.jwksFile;
      delete next.jwksInline;
      return next;
    });
    setError(null);
  }
}

function toggleClaim(values: Set<string>, value: string) {
  const next = new Set(values);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
