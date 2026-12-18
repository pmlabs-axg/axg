import { useState } from "react";
import type { SchemaHelp } from "../schemaHelp";
import { Field, FieldGroup } from "../components/Primitives";
import { ListEditor } from "./ListEditor";
import { ResultingYaml } from "./ResultingYaml";
import type { CorsPolicy } from "../types";
import { appendUnique, cleanEmpty, toggleStringSet } from "./policyUtils";

const corsMethods = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
] as const;

export function CorsPolicyEditor(props: {
  formId?: string;
  cors: CorsPolicy | null | undefined;
  help: SchemaHelp;
  saving: boolean;
  onSave: (cors: CorsPolicy) => void;
}) {
  const [origins, setOrigins] = useState(props.cors?.allowOrigins ?? []);
  const [allowCredentials, setAllowCredentials] = useState(
    Boolean(props.cors?.allowCredentials),
  );
  const [maxAge, setMaxAge] = useState(props.cors?.maxAge ?? "");
  const [allMethods, setAllMethods] = useState(
    Boolean(props.cors?.allowMethods?.includes("*")),
  );
  const [methods, setMethods] = useState(
    () =>
      new Set(
        (props.cors?.allowMethods ?? ["GET", "POST"]).filter(
          (method) => method !== "*",
        ),
      ),
  );
  const [allHeaders, setAllHeaders] = useState(
    Boolean(props.cors?.allowHeaders?.includes("*") ?? true),
  );
  const [headers, setHeaders] = useState(
    (props.cors?.allowHeaders ?? []).filter((header) => header !== "*"),
  );
  const [exposeHeaders, setExposeHeaders] = useState(
    props.cors?.exposeHeaders ?? [],
  );
  const policy = buildCorsPolicy({
    original: props.cors,
    origins,
    allMethods,
    methods,
    allHeaders,
    headers,
    exposeHeaders,
    allowCredentials,
    maxAge,
  });

  return (
    <form
      id={props.formId}
      className="policy-editor-stack"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSave(policy);
      }}
    >
      <ListEditor
        label="允许的源"
        tooltip={props.help.field<CorsPolicy>("CorsSerde", "allowOrigins")}
        values={origins}
        placeholder="http://localhost:19000"
        emptyText="暂未配置允许的源。"
        addLabel="添加"
        onChange={setOrigins}
        actions={
          <button
            className="button"
            type="button"
            onClick={() =>
              setOrigins((current) =>
                appendUnique(current, window.location.origin),
              )
            }
          >
            添加当前源
          </button>
        }
      />
      <FieldGroup
        label="允许的方法"
        tooltip={props.help.field<CorsPolicy>("CorsSerde", "allowMethods")}
      >
        <div className="method-grid">
          <button
            className={allMethods ? "choice-pill active" : "choice-pill"}
            type="button"
            onClick={() => setAllMethods((current) => !current)}
          >
            ALL
          </button>
          {corsMethods.map((method) => (
            <button
              className={
                !allMethods && methods.has(method)
                  ? "choice-pill active"
                  : "choice-pill"
              }
              type="button"
              disabled={allMethods}
              key={method}
              onClick={() =>
                setMethods((current) => toggleStringSet(current, method))
              }
            >
              {method}
            </button>
          ))}
        </div>
      </FieldGroup>
      <FieldGroup
        label="允许的请求头"
        tooltip={props.help.field<CorsPolicy>("CorsSerde", "allowHeaders")}
      >
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={allHeaders}
            onChange={(event) => setAllHeaders(event.target.checked)}
          />
          <span>
            <strong>允许全部请求头</strong>
            <small>在浏览器预检请求中接受任意请求头</small>
          </span>
        </label>
      </FieldGroup>
      {!allHeaders ? (
        <ListEditor
          label="请求头白名单"
          values={headers}
          placeholder="authorization"
          emptyText="暂未配置请求头白名单。"
          addLabel="添加"
          suggestions={["authorization", "content-type", "mcp-session-id"]}
          onChange={setHeaders}
        />
      ) : null}
      <ListEditor
        label="暴露的响应头"
        tooltip={props.help.field<CorsPolicy>("CorsSerde", "exposeHeaders")}
        values={exposeHeaders}
        placeholder="mcp-session-id"
        emptyText="暂未配置暴露的响应头。"
        addLabel="添加"
        suggestions={["mcp-session-id", "x-request-id"]}
        onChange={setExposeHeaders}
      />
      <div className="form-grid">
        <FieldGroup
          label="凭证"
          tooltip={props.help.field<CorsPolicy>(
            "CorsSerde",
            "allowCredentials",
          )}
        >
          <label className="config-option-row">
            <input
              type="checkbox"
              checked={allowCredentials}
              onChange={(event) => setAllowCredentials(event.target.checked)}
            />
            <span>
              <strong>允许凭证</strong>
              <small>允许浏览器在 CORS 请求中携带凭证</small>
            </span>
          </label>
        </FieldGroup>
        <Field
          label="最大缓存时间"
          tooltip={props.help.field<CorsPolicy>("CorsSerde", "maxAge")}
        >
          <input
            value={maxAge}
            onChange={(event) => setMaxAge(event.target.value)}
            placeholder="24h"
          />
        </Field>
      </div>
      <ResultingYaml value={policy} label="生成的 YAML" />
    </form>
  );
}

function buildCorsPolicy(args: {
  original: CorsPolicy | null | undefined;
  origins: string[];
  allMethods: boolean;
  methods: Set<string>;
  allHeaders: boolean;
  headers: string[];
  exposeHeaders: string[];
  allowCredentials: boolean;
  maxAge: string;
}): CorsPolicy {
  return cleanEmpty({
    ...args.original,
    allowOrigins: args.origins,
    allowHeaders: args.allHeaders ? ["*"] : args.headers,
    allowMethods: args.allMethods ? ["*"] : Array.from(args.methods),
    exposeHeaders: args.exposeHeaders,
    allowCredentials: args.allowCredentials ? true : undefined,
    maxAge: args.maxAge.trim() || undefined,
  }) as CorsPolicy;
}
