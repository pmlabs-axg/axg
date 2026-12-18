import { Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { Tooltip } from "../../components/Primitives";
import { CollapsiblePolicySection } from "../../policies/PolicyLayout";
import type { LlmModel } from "../../types";

type ModelMatches = NonNullable<LlmModel["matches"]>;
type ModelMatch = ModelMatches[number];
type HeaderMatch = NonNullable<ModelMatch["headers"]>[number];

export function ModelMatchesEditor(props: {
  matches: ModelMatches;
  onChange: (matches: ModelMatches) => void;
}) {
  const matches = props.matches;

  function updateMatch(index: number, match: ModelMatch) {
    props.onChange(
      matches.map((item, itemIndex) => (itemIndex === index ? match : item)),
    );
  }

  function removeMatch(index: number) {
    props.onChange(matches.filter((_, itemIndex) => itemIndex !== index));
  }

  return (
    <CollapsiblePolicySection
      icon={<SlidersHorizontal size={17} />}
      title="匹配条件"
      description="至少匹配一个条件组；组内所有请求头条件需同时满足。"
      defaultOpen={matches.length > 0}
    >
      {matches.length ? (
        <div className="policy-editor-stack compact">
          {matches.map((match, index) => (
            <MatchCard
              key={index}
              index={index}
              match={match}
              onChange={(next) => updateMatch(index, next)}
              onRemove={() => removeMatch(index)}
            />
          ))}
        </div>
      ) : (
        <div className="empty-inline">暂无额外匹配条件。</div>
      )}
      <div className="button-row">
        <button
          className="button"
          type="button"
          onClick={() =>
            props.onChange([
              ...matches,
              { headers: [{ name: "", value: { exact: "" } }] },
            ])
          }
        >
          <Plus size={16} />
          添加匹配
        </button>
      </div>
    </CollapsiblePolicySection>
  );
}

export function normalizeMatches(
  matches: LlmModel["matches"] | null | undefined,
) {
  const next = (matches ?? [])
    .map((match) => ({
      ...match,
      headers: (match.headers ?? []).filter((header) => header.name.trim()),
    }))
    .filter((match) => (match.headers?.length ?? 0) > 0);
  return next.length ? next : undefined;
}

function MatchCard(props: {
  index: number;
  match: ModelMatch;
  onChange: (match: ModelMatch) => void;
  onRemove: () => void;
}) {
  const headers = props.match.headers ?? [];

  function updateHeader(index: number, header: HeaderMatch) {
    props.onChange({
      ...props.match,
      headers: headers.map((item, itemIndex) =>
        itemIndex === index ? header : item,
      ),
    });
  }

  function removeHeader(index: number) {
    props.onChange({
      ...props.match,
      headers: headers.filter((_, itemIndex) => itemIndex !== index),
    });
  }

  return (
    <section className="match-card">
      <div className="match-card-header">
        <span />
        <Tooltip className="models-action-tip" content="移除匹配">
          <button
            className="icon-button danger"
            type="button"
            aria-label={`移除匹配 ${props.index + 1}`}
            onClick={props.onRemove}
          >
            <Trash2 size={15} />
          </button>
        </Tooltip>
      </div>
      <div className="match-card-body">
        {headers.length ? (
          <div className="match-header-list">
            {headers.map((header, index) => (
              <HeaderMatchRow
                key={index}
                header={header}
                onChange={(next) => updateHeader(index, next)}
                onRemove={() => removeHeader(index)}
              />
            ))}
          </div>
        ) : (
          <div className="empty-inline">暂无请求头条件。</div>
        )}
        <button
          className="button small"
          type="button"
          onClick={() =>
            props.onChange({
              ...props.match,
              headers: [...headers, { name: "", value: { exact: "" } }],
            })
          }
        >
          <Plus size={16} />
          添加请求头
        </button>
      </div>
    </section>
  );
}

function HeaderMatchRow(props: {
  header: HeaderMatch;
  onChange: (header: HeaderMatch) => void;
  onRemove: () => void;
}) {
  const value = props.header.value;
  const mode =
    value && typeof value === "object" && "regex" in value ? "regex" : "exact";
  const text =
    value && typeof value === "object"
      ? "regex" in value
        ? value.regex
        : "exact" in value
          ? value.exact
          : ""
      : "";
  const setMode = (regex: boolean) =>
    props.onChange({
      ...props.header,
      value: regex ? { regex: text } : { exact: text },
    });
  const setText = (next: string) =>
    props.onChange({
      ...props.header,
      value: mode === "regex" ? { regex: next } : { exact: next },
    });

  return (
    <div className="header-match-row">
      <input
        aria-label="请求头名称"
        value={props.header.name}
        onChange={(event) =>
          props.onChange({ ...props.header, name: event.target.value })
        }
        placeholder="请求头名称"
      />
      <input
        aria-label="请求头值"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={mode === "regex" ? "正则值" : "精确值"}
      />
      <label
        className={mode === "regex" ? "regex-toggle selected" : "regex-toggle"}
      >
        <input
          type="checkbox"
          checked={mode === "regex"}
          onChange={(event) => setMode(event.target.checked)}
        />
        正则
      </label>
      <Tooltip className="models-action-tip" content="移除请求头条件">
        <button
          className="icon-button danger"
          type="button"
          aria-label="移除请求头条件"
          onClick={props.onRemove}
        >
          <Trash2 size={15} />
        </button>
      </Tooltip>
    </div>
  );
}
