import { Link, useLocation } from "@tanstack/react-router";
import { Eye, Pencil, Plus, Route as RouteIcon, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  EnumSelector,
  type EnumSelectorOption,
} from "../components/EnumSelector";
import {
  ConfirmDialog,
  Drawer,
  Dropdown,
  EmptyState,
  Field,
  FieldGroup,
  PageHeader,
  Panel,
  StatusBanner,
  Tooltip,
  YamlBlock,
} from "../components/Primitives";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import { isDatabaseConfigResource } from "../config";
import {
  RESERVED_PORT_LABEL,
  isReservedGatewayRef,
  isReservedPort,
} from "../reservedPorts";
import {
  useConfigDumpMode,
  useDeleteConfigResource,
  useTrafficConfigData,
  useUpdateConfig,
  useUpsertConfigResource,
} from "../hooks";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import {
  backendSummary,
  listenerDisplayName,
  pathSummary,
  routeArray,
  routeContexts,
  routeDisplayName,
  trafficStats,
  type RouteContext,
  type RouteKind,
} from "../traffic";
import type {
  GatewayConfig,
  TrafficListener,
  TrafficRoute,
  TrafficRouteBackend,
  TrafficTcpRoute,
  TrafficTcpRouteBackend,
} from "../types";
import type {
  LocalAttachedRoute,
  LocalAttachedTCPRoute,
  RouteMatch as GeneratedRouteMatch,
} from "../gateway-config";
import {
  ReadonlyModeBanner,
  TrafficDumpRoutesView,
} from "./traffic/TrafficConfigDumpPanel";
import { TrafficPolicySection } from "./traffic/TrafficPolicySection";

const pathTypes = ["pathPrefix", "exact", "regex"] as const;
type HttpMatch = NonNullable<TrafficRoute["matches"]>[number];
type HeaderMatch = NonNullable<HttpMatch["headers"]>[number];
type QueryMatch = NonNullable<HttpMatch["query"]>[number];
type LocalAttachedGatewayRoute = LocalAttachedRoute | LocalAttachedTCPRoute;
type GatewayRouteRow = {
  kind: RouteKind;
  route: LocalAttachedGatewayRoute;
  routeIndex?: number;
  resourceId?: string;
};

export function TrafficRoutesPage() {
  const mode = useConfigDumpMode();
  if (mode.isLoading) {
    return (
      <div className="gw-page traffic-routes-page container mx-auto py-8 px-4 page-stack">
        <PageHeader
          title="路由"
          description="匹配入站 HTTP 与 TCP 流量，并挂载内联后端。"
        />
        <Panel className="routes-panel">
          <StatusBanner
            state="loading"
            title="正在检测流量配置模式"
          />
        </Panel>
      </div>
    );
  }
  if (mode.data?.mode === "dump") {
    return (
      <div className="gw-page traffic-routes-page container mx-auto py-8 px-4 page-stack">
        <PageHeader
          title="路由"
          description="来自当前网关 dump 的只读路由清单。"
        />
        <ReadonlyModeBanner />
        <TrafficDumpRoutesView dump={mode.data.dump} />
      </div>
    );
  }
  return <TrafficRoutesEditorPage />;
}

function TrafficRoutesEditorPage() {
  const location = useLocation();
  const traffic = useTrafficConfigData();
  const config = {
    ...traffic.config,
    data: traffic.data,
    isLoading: traffic.isLoading,
    isError: Boolean(traffic.error),
    error: traffic.error,
  };
  const update = useUpdateConfig();
  const help = useSchemaHelp();
  const hasLegacyBinds = Boolean(config.data?.binds?.length);
  const routes = useMemo(() => routeContexts(config.data), [config.data]);
  const listeners = useMemo(
    () =>
      (config.data?.binds ?? []).flatMap((bind, bindIndex) =>
        bind.listeners.map((listener, listenerIndex) => ({
          bind,
          bindIndex,
          listener,
          listenerIndex,
        })),
      ),
    [config.data],
  );
  const stats = trafficStats(config.data);
  const [editing, setEditing] = useState<{
    bindIndex: number;
    listenerIndex: number;
    kind: RouteKind;
    routeIndex?: number;
    route: TrafficRoute | TrafficTcpRoute;
    readOnly?: boolean;
  } | null>(null);
  const [deletingRoute, setDeletingRoute] = useState<RouteContext | null>(null);
  const [openedSearchListener, setOpenedSearchListener] = useState<
    string | null
  >(null);
  const [openedSearchRoute, setOpenedSearchRoute] = useState<string | null>(
    null,
  );
  const searchListener = routeListenerSearch(location.search);
  const searchRoute = routeEditSearch(location.search);

  useEffect(() => {
    if (
      !searchListener ||
      searchRoute ||
      openedSearchListener === searchListener ||
      editing ||
      !listeners.length
    )
      return;
    const selected = listenerFromSearch(searchListener, listeners);
    setOpenedSearchListener(searchListener);
    if (!selected) return;
    const kind = listenerRouteKind(selected.listener);
    setEditing({
      bindIndex: selected.bindIndex,
      listenerIndex: selected.listenerIndex,
      kind,
      route: makeRoute(kind),
    });
  }, [editing, listeners, openedSearchListener, searchListener, searchRoute]);

  useEffect(() => {
    if (
      !searchRoute ||
      openedSearchRoute === searchRoute ||
      editing ||
      !routes.length
    )
      return;
    const selected = routeFromSearch(searchRoute, routes);
    setOpenedSearchRoute(searchRoute);
    if (!selected) return;
    setEditing({
      bindIndex: selected.bindIndex,
      listenerIndex: selected.listenerIndex,
      kind: selected.kind,
      routeIndex: selected.routeIndex,
      route: structuredClone(selected.route),
    });
  }, [editing, openedSearchRoute, routes, searchRoute]);

  function openAddRoute(
    bindIndex: number,
    listenerIndex: number,
    listener: TrafficListener,
  ) {
    const kind = listenerRouteKind(listener);
    setEditing({ bindIndex, listenerIndex, kind, route: makeRoute(kind) });
    writeTrafficRouteSearch({ listener: `${bindIndex}:${listenerIndex}` });
  }

  function openEditRoute(
    context: ReturnType<typeof routeContexts>[number],
    readOnly = false,
  ) {
    setEditing({
      bindIndex: context.bindIndex,
      listenerIndex: context.listenerIndex,
      kind: context.kind,
      routeIndex: context.routeIndex,
      route: structuredClone(context.route),
      readOnly,
    });
    writeTrafficRouteSearch({ route: routeSearchValue(context) });
  }

  function closeEditor() {
    setEditing(null);
    setOpenedSearchListener(null);
    setOpenedSearchRoute(null);
    writeTrafficRouteSearch(null, "replace");
  }

  if (!config.isLoading && !config.isError && !hasLegacyBinds) {
    return <GatewayRoutesEditorPage />;
  }

  return (
    <div className="gw-page traffic-routes-page container mx-auto py-8 px-4 page-stack">
      <PageHeader
        title="路由"
        description="匹配入站 HTTP 与 TCP 流量，并挂载内联后端。"
        actions={
          listeners.length ? (
            <button
              className="button primary"
              type="button"
              onClick={() => {
                const first = listeners[0];
                openAddRoute(
                  first.bindIndex,
                  first.listenerIndex,
                  first.listener,
                );
              }}
            >
              <Plus size={16} />
              添加路由
            </button>
          ) : undefined
        }
      />

      {update.isError ? (
        <StatusBanner state="bad" title="保存失败">
          {update.error.message}
        </StatusBanner>
      ) : null}
      {update.isSuccess ? (
        <StatusBanner state="ok" title="配置已保存" />
      ) : null}
      {stats.invalidListeners ? (
        <StatusBanner
          state="warn"
          title="部分监听器混用了 HTTP 与 TCP 路由"
        >
          请先拆分混合监听器，再使用路由表单。
        </StatusBanner>
      ) : null}

      <Panel className="routes-panel">
        {config.isLoading ? (
          <StatusBanner state="loading" title="正在加载流量路由" />
        ) : config.isError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {config.error?.message}
          </StatusBanner>
        ) : !routes.length ? (
          <EmptyState
            title="尚未配置流量路由"
            description={
              hasLegacyBinds
                ? "在 HTTP 或 TCP 监听器下添加路由。"
                : "请使用流量网关配置新的 HTTP 路由。"
            }
            action={
              hasLegacyBinds ? (
                <button
                  className="button primary"
                  type="button"
                  onClick={() => {
                    const first = listeners[0];
                    if (!first) return;
                    openAddRoute(
                      first.bindIndex,
                      first.listenerIndex,
                      first.listener,
                    );
                  }}
                >
                  <RouteIcon size={16} />
                  添加路由
                </button>
              ) : (
                <Link className="button primary" to="/traffic/gateways">
                  <RouteIcon size={16} />
                  管理网关
                </Link>
              )
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>类型</th>
                  <th>绑定</th>
                  <th>监听器</th>
                  <th>匹配</th>
                  <th>后端</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((context) => {
                  const reserved = isReservedPort(context.bind.port);
                  return (
                    <tr
                      key={`${context.bindIndex}-${context.listenerIndex}-${context.kind}-${context.routeIndex}`}
                    >
                      <td className="strong">
                        {routeDisplayName(context.route, context.routeIndex)}
                      </td>
                      <td>
                        <span className="badge routes-kind-tag">
                          {context.kind.toUpperCase()}
                        </span>
                      </td>
                      <td>{context.bind.port ?? "*"}</td>
                      <td>
                        <Link
                          className="table-link"
                          to="/traffic/listeners"
                          search={{
                            drawer: `listener:${context.bindIndex}:${context.listenerIndex}`,
                          }}
                        >
                          {listenerDisplayName(
                            context.listener,
                            context.listenerIndex,
                          )}
                        </Link>
                      </td>
                      <td>
                        {context.kind === "http"
                          ? httpPathSummary(context.route)
                          : "TCP"}
                      </td>
                      <td>{backendListSummary(context.route.backends)}</td>
                      <td className="row-actions">
                        <Tooltip
                          className="models-action-tip"
                          content={
                            reserved
                              ? "查看路由详情，系统保留端口不能编辑或保存"
                              : "编辑路由"
                          }
                        >
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={reserved ? "查看路由" : "编辑路由"}
                            onClick={() => openEditRoute(context, reserved)}
                          >
                            {reserved ? <Eye size={16} /> : <Pencil size={16} />}
                          </button>
                        </Tooltip>
                        <Tooltip
                          className="models-action-tip"
                          content={
                            reserved
                              ? `网关端口 ${RESERVED_PORT_LABEL} 由系统保留，不可删除`
                              : "删除路由"
                          }
                        >
                          <button
                            className="icon-button danger"
                            type="button"
                            aria-label="删除路由"
                            disabled={reserved || update.isPending}
                            onClick={() => setDeletingRoute(context)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {editing ? (
        <RouteEditor
          config={config.data}
          listeners={listeners}
          editing={editing}
          help={help}
          saving={update.isPending}
          readOnly={Boolean(editing.readOnly)}
          onCancel={closeEditor}
          onSave={(nextEditing) =>
            update.mutate(
              (next) => {
                const listener =
                  next.binds?.[nextEditing.bindIndex]?.listeners?.[
                  nextEditing.listenerIndex
                  ];
                if (!listener) return;
                const routes = routeArray(listener, nextEditing.kind);
                if (typeof nextEditing.routeIndex === "number")
                  routes[nextEditing.routeIndex] = nextEditing.route as never;
                else routes.push(nextEditing.route as never);
              },
              { onSuccess: closeEditor },
            )
          }
        />
      ) : null}
      {deletingRoute ? (
        <ConfirmDialog
          title="删除路由？"
          destructive
          confirmLabel="删除路由"
          confirmDisabled={update.isPending}
          onCancel={() => setDeletingRoute(null)}
          onConfirm={() =>
            update.mutate(
              (next) => {
                const listener =
                  next.binds?.[deletingRoute.bindIndex]?.listeners?.[
                  deletingRoute.listenerIndex
                  ];
                if (!listener) return;
                const routes = routeArray(listener, deletingRoute.kind);
                routes.splice(deletingRoute.routeIndex, 1);
              },
              { onSuccess: () => setDeletingRoute(null) },
            )
          }
        >
          <p>
            确定删除{" "}
            <strong>
              {routeDisplayName(deletingRoute.route, deletingRoute.routeIndex)}
            </strong>
            ？匹配该路由的流量将无法到达其后端。
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function GatewayRoutesEditorPage() {
  const traffic = useTrafficConfigData();
  const config = {
    ...traffic.config,
    data: traffic.data,
    isLoading: traffic.isLoading,
    isError: Boolean(traffic.error),
    error: traffic.error,
  };
  const upsertResource = useUpsertConfigResource();
  const deleteResource = useDeleteConfigResource();
  const help = useSchemaHelp();
  const routes: GatewayRouteRow[] = [
    ...(config.data?.routes ?? []).map((route, routeIndex) => {
      const database = traffic.resources?.find(
        (resource) =>
          resource.kind === "traffic.route" && resource.id === route.name,
      );
      return {
        kind: "http" as const,
        route,
        routeIndex,
        resourceId: database?.id ?? route.name ?? undefined,
      };
    }),
    ...(config.data?.tcpRoutes ?? []).map((route, routeIndex) => {
      const database = traffic.resources?.find(
        (resource) =>
          resource.kind === "traffic.tcpRoute" && resource.id === route.name,
      );
      return {
        kind: "tcp" as const,
        route,
        routeIndex,
        resourceId: database?.id ?? route.name ?? undefined,
      };
    }),
  ];
  const httpGatewayOptions = gatewayReferenceOptions(config.data, "http");
  const tcpGatewayOptions = gatewayReferenceOptions(config.data, "tcp");
  const hasGatewayOptions = Boolean(
    httpGatewayOptions.length || tcpGatewayOptions.length,
  );
  const [editing, setEditing] = useState<{
    kind: RouteKind;
    routeIndex?: number;
    resourceId?: string;
    route: LocalAttachedGatewayRoute;
    readOnly?: boolean;
  } | null>(null);
  const saveError =
    upsertResource.error?.message ?? deleteResource.error?.message ?? null;
  const saved = upsertResource.isSuccess || deleteResource.isSuccess;

  function openAddRoute(kind: RouteKind) {
    const gatewayOptions =
      kind === "http" ? httpGatewayOptions : tcpGatewayOptions;
    setEditing({
      kind,
      route: {
        gateways: gatewayOptions[0]?.value,
        ...(makeRoute(kind) as LocalAttachedGatewayRoute),
      },
    });
  }

  function closeEditor() {
    setEditing(null);
  }

  function databaseRoute(kind: RouteKind, resourceId: string | undefined) {
    return Boolean(
      resourceId &&
      isDatabaseConfigResource(
        traffic.resources,
        kind === "http" ? "traffic.route" : "traffic.tcpRoute",
        resourceId,
      ),
    );
  }

  return (
    <div className="gw-page traffic-routes-page container mx-auto py-8 px-4 page-stack">
      <PageHeader
        title="路由"
        description="将 HTTP 与 TCP 路由挂载到流量网关。"
        actions={
          <button
            className="button primary"
            type="button"
            disabled={!hasGatewayOptions}
            onClick={() =>
              openAddRoute(httpGatewayOptions.length ? "http" : "tcp")
            }
          >
            <Plus size={16} />
            添加路由
          </button>
        }
      />

      {saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {saveError}
        </StatusBanner>
      ) : null}
      {saved ? <StatusBanner state="ok" title="配置已保存" /> : null}

      <Panel className="routes-panel">
        {config.isLoading ? (
          <StatusBanner state="loading" title="正在加载流量路由" />
        ) : config.isError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {config.error?.message}
          </StatusBanner>
        ) : !hasGatewayOptions ? (
          <EmptyState
            title="尚未配置流量网关"
            description="请先添加网关，再挂载路由。"
            action={
              <Link className="button primary" to="/traffic/gateways">
                <RouteIcon size={16} />
                管理网关
              </Link>
            }
          />
        ) : !routes.length ? (
          <EmptyState
            title="尚未配置流量路由"
            description="将路由挂载到网关。"
            action={
              <button
                className="button primary"
                type="button"
                onClick={() =>
                  openAddRoute(httpGatewayOptions.length ? "http" : "tcp")
                }
              >
                <RouteIcon size={16} />
                添加路由
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>种类</th>
                  <th>网关</th>
                  <th>匹配</th>
                  <th>后端</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {routes.map(({ kind, route, routeIndex, resourceId }) => {
                  const gatewayRef = effectiveGatewayRouteRef(
                    route,
                    config.data,
                    kind,
                  );
                  const reserved = isReservedGatewayRef(
                    gatewayRef,
                    config.data?.gateways,
                  );
                  return (
                    <tr key={`${kind}-${resourceId ?? routeIndex}`}>
                      <td className="strong">
                        {routeDisplayName(route, routeIndex ?? 0)}
                      </td>
                      <td>
                        <span className="badge routes-kind-tag">{kind.toUpperCase()}</span>
                      </td>
                      <td>{gatewayRef || "未分配"}</td>
                      <td>{kind === "http" ? httpPathSummary(route) : "TCP"}</td>
                      <td>{backendListSummary(route.backends)}</td>
                      <td className="row-actions">
                        <Tooltip
                          className="models-action-tip"
                          content={
                            reserved
                              ? "查看路由详情，系统保留端口不能编辑或保存"
                              : resourceId
                                ? "编辑路由"
                                : "未命名路由需在原始配置中编辑"
                          }
                        >
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={reserved ? "查看路由" : "编辑路由"}
                            disabled={!reserved && !resourceId}
                            onClick={() =>
                              setEditing({
                                kind,
                                routeIndex,
                                resourceId,
                                route: structuredClone(route),
                                readOnly: reserved,
                              })
                            }
                          >
                            {reserved ? (
                              <Eye size={16} />
                            ) : (
                              <Pencil size={16} />
                            )}
                          </button>
                        </Tooltip>
                        <Tooltip
                          className="models-action-tip"
                          content={
                            reserved
                              ? `网关端口 ${RESERVED_PORT_LABEL} 由系统保留，不可删除`
                              : !resourceId
                                ? "未命名路由需在原始配置中删除"
                                : traffic.hybrid &&
                                  !databaseRoute(kind, resourceId)
                                  ? "文件托管的路由无法在此删除"
                                  : "删除路由"
                          }
                        >
                          <button
                            className="icon-button danger"
                            type="button"
                            aria-label="删除路由"
                            disabled={
                              !resourceId ||
                              reserved ||
                              (traffic.hybrid && !databaseRoute(kind, resourceId))
                            }
                            onClick={() => {
                              if (!resourceId) return;
                              deleteResource.mutate({
                                kind:
                                  kind === "http"
                                    ? "traffic.route"
                                    : "traffic.tcpRoute",
                                id: resourceId,
                              });
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {editing ? (
        <GatewayRouteEditor
          config={config.data}
          editing={editing}
          help={help}
          saving={upsertResource.isPending || deleteResource.isPending}
          readOnly={Boolean(editing.readOnly)}
          onCancel={closeEditor}
          databaseBacked={
            traffic.hybrid &&
            (!editing.resourceId ||
              databaseRoute(editing.kind, editing.resourceId))
          }
          onSave={(nextEditing) => {
            const name = nextEditing.route.name?.trim();
            if (!name) return;
            if (nextEditing.kind === "http") {
              const { name: _name, ...route } =
                nextEditing.route as LocalAttachedRoute;
              upsertResource.mutate(
                {
                  kind: "traffic.route",
                  value: {
                    ...route,
                    name,
                  },
                  previousId: nextEditing.resourceId,
                },
                { onSuccess: closeEditor },
              );
            } else {
              const { name: _name, ...route } =
                nextEditing.route as LocalAttachedTCPRoute;
              upsertResource.mutate(
                {
                  kind: "traffic.tcpRoute",
                  value: {
                    ...route,
                    name,
                  },
                  previousId: nextEditing.resourceId,
                },
                { onSuccess: closeEditor },
              );
            }
          }}
        />
      ) : null}
    </div>
  );
}

function GatewayRouteEditor(props: {
  config?: GatewayConfig;
  editing: {
    kind: RouteKind;
    routeIndex?: number;
    resourceId?: string;
    route: LocalAttachedGatewayRoute;
  };
  help: SchemaHelp;
  saving: boolean;
  databaseBacked?: boolean;
  readOnly?: boolean;
  onCancel: () => void;
  onSave: (editing: {
    kind: RouteKind;
    routeIndex?: number;
    resourceId?: string;
    route: LocalAttachedGatewayRoute;
  }) => void;
}) {
  const [kind, setKind] = useState<RouteKind>(props.editing.kind);
  const [route, setRoute] = useState<LocalAttachedGatewayRoute>(
    props.editing.route,
  );
  const gatewayOptions = gatewayReferenceOptions(props.config, kind);
  const [gateway, setGateway] = useState(
    effectiveGatewayRouteRef(props.editing.route, props.config, kind),
  );
  const [error, setError] = useState<string | null>(null);
  const preview = cleanGatewayRoute(
    {
      ...route,
      gateways: implicitDefaultRouteGateway(route, props.config, gateway, kind)
        ? undefined
        : gateway,
    } as LocalAttachedGatewayRoute,
    kind,
  );

  function save() {
    if (!route.name?.trim()) {
      setError("请输入路由名称。");
      return;
    }
    if (!gateway) {
      setError("请选择网关。");
      return;
    }
    props.onSave({
      kind,
      routeIndex: props.editing.routeIndex,
      resourceId: props.editing.resourceId,
      route: preview,
    });
  }

  const readOnly = Boolean(props.readOnly);

  return (
    <Drawer
      className={`gw-page config-editor-drawer route-editor-drawer${readOnly ? " gateway-view-only" : ""}`}
      title={
        readOnly
          ? "查看路由"
          : props.editing.resourceId ||
            typeof props.editing.routeIndex === "number"
            ? "编辑路由"
            : "添加路由"
      }
      dirty={readOnly ? false : undefined}
      onClose={props.onCancel}
      footer={
        readOnly ? (
          <div className="button-row">
            <button className="button" type="button" onClick={props.onCancel}>
              关闭
            </button>
          </div>
        ) : (
          <ConfigDiffSaveActions
            config={props.config}
            resourceDiff={
              props.databaseBacked
                ? {
                  original: props.editing.resourceId ? props.editing.route : {},
                  modified: preview,
                }
                : undefined
            }
            diffTitle="路由配置差异"
            saveLabel="保存路由"
            saving={props.saving}
            saveDisabled={!route.name?.trim()}
            onCancel={props.onCancel}
            onSave={save}
            beforeDiff={() => {
              if (!route.name?.trim()) {
                setError("请输入路由名称。");
                return false;
              }
              if (!gateway) {
                setError("请选择网关。");
                return false;
              }
              return true;
            }}
            applyDiff={(next) => {
              if (kind === "http") {
                if (!Array.isArray(next.routes)) next.routes = [];
                if (typeof props.editing.routeIndex === "number") {
                  next.routes[props.editing.routeIndex] =
                    preview as LocalAttachedRoute;
                } else {
                  next.routes.push(preview as LocalAttachedRoute);
                }
              } else {
                if (!Array.isArray(next.tcpRoutes)) next.tcpRoutes = [];
                if (typeof props.editing.routeIndex === "number") {
                  next.tcpRoutes[props.editing.routeIndex] =
                    preview as LocalAttachedTCPRoute;
                } else {
                  next.tcpRoutes.push(preview as LocalAttachedTCPRoute);
                }
              }
            }}
          />
        )
      }
    >
      {readOnly ? (
        <StatusBanner state="warn" title="仅可查看">
          端口 {RESERVED_PORT_LABEL} 由系统保留，此处仅供查看，不能编辑或保存。
        </StatusBanner>
      ) : null}
      {error ? <StatusBanner state="bad" title={error} /> : null}
      <div className="route-editor-stack">
        <fieldset disabled={readOnly} className="gateway-readonly-fields">
          {!props.editing.resourceId &&
            typeof props.editing.routeIndex !== "number" ? (
            <FieldGroup label="种类" tooltip="路由协议类型。">
              <EnumSelector
                ariaLabel="路由种类"
                value={kind}
                options={[
                  { value: "http", label: "HTTP" },
                  { value: "tcp", label: "TCP" },
                ]}
                onChange={(value) => {
                  const nextKind = value as RouteKind;
                  const nextOptions = gatewayReferenceOptions(
                    props.config,
                    nextKind,
                  );
                  setKind(nextKind);
                  setGateway(nextOptions[0]?.value ?? "");
                  setRoute(makeRoute(nextKind) as LocalAttachedGatewayRoute);
                  if (error) setError(null);
                }}
              />
            </FieldGroup>
          ) : null}
          <FieldGroup
            label="网关"
            tooltip="拥有此路由的网关或网关监听器。"
          >
            <Dropdown
              ariaLabel="网关"
              value={gateway}
              options={gatewayOptions}
              onChange={(value) => {
                setGateway(value);
                if (error) setError(null);
              }}
            />
          </FieldGroup>

          <div className="form-grid">
            <Field
              label="名称"
              tooltip={
                kind === "http"
                  ? props.help.field<TrafficRoute>("LocalRoute", "name")
                  : props.help.field<TrafficTcpRoute>("LocalTCPRoute", "name")
              }
            >
              <input
                value={route.name ?? ""}
                onChange={(event) =>
                  setRoute({ ...route, name: event.target.value })
                }
                placeholder="api"
              />
            </Field>
            <Field
              label="主机名"
              tooltip={
                kind === "http"
                  ? props.help.field<TrafficRoute>(
                    "LocalRoute",
                    "hostnames",
                    "逗号分隔的主机名，允许使用通配符。",
                  )
                  : props.help.field<TrafficTcpRoute>(
                    "LocalTCPRoute",
                    "hostnames",
                    "逗号分隔的主机名，允许使用通配符。",
                  )
              }
            >
              <input
                value={(route.hostnames ?? []).join(", ")}
                onChange={(event) =>
                  setRoute({ ...route, hostnames: splitList(event.target.value) })
                }
                placeholder="example.com, *.example.com"
              />
            </Field>
          </div>

          {kind === "http" ? (
            <HttpMatchEditor
              route={route as TrafficRoute}
              help={props.help}
              onChange={(nextRoute) => setRoute({ ...route, ...nextRoute })}
            />
          ) : null}

          <RouteBackendsEditor
            kind={kind}
            help={props.help}
            backends={
              (route.backends ?? []) as Array<
                TrafficRouteBackend | TrafficTcpRouteBackend
              >
            }
            onChange={(backends) =>
              setRoute({ ...route, backends: backends as never })
            }
          />
        </fieldset>

        <TrafficPolicySection
          title="路由策略"
          schemaRoot={kind === "http" ? "FilterOrPolicy" : "TCPFilterOrPolicy"}
          policies={
            route.policies as Record<string, unknown> | null | undefined
          }
          readOnly={readOnly}
          onChange={(policies) => setRoute({ ...route, policies })}
        />

        <details open>
          <summary>生成的 YAML</summary>
          <YamlBlock value={preview} />
        </details>
      </div>
    </Drawer>
  );
}

function RouteEditor(props: {
  config?: GatewayConfig;
  listeners: Array<{
    bind: { port?: number | null };
    bindIndex: number;
    listener: TrafficListener;
    listenerIndex: number;
  }>;
  editing: {
    bindIndex: number;
    listenerIndex: number;
    kind: RouteKind;
    routeIndex?: number;
    route: TrafficRoute | TrafficTcpRoute;
  };
  help: SchemaHelp;
  saving: boolean;
  readOnly?: boolean;
  onCancel: () => void;
  onSave: (editing: {
    bindIndex: number;
    listenerIndex: number;
    kind: RouteKind;
    routeIndex?: number;
    route: TrafficRoute | TrafficTcpRoute;
  }) => void;
}) {
  const [listenerKey, setListenerKey] = useState(
    `${props.editing.bindIndex}:${props.editing.listenerIndex}`,
  );
  const [kind, setKind] = useState<RouteKind>(props.editing.kind);
  const [route, setRoute] = useState<TrafficRoute | TrafficTcpRoute>(
    props.editing.route,
  );
  const [error, setError] = useState<string | null>(null);
  const draft = JSON.stringify({ listenerKey, kind, route });
  const [initialDraft] = useState(() => draft);
  const selectedListener = props.listeners.find(
    (item) => `${item.bindIndex}:${item.listenerIndex}` === listenerKey,
  );
  const effectiveKind = selectedListener
    ? listenerRouteKind(selectedListener.listener)
    : kind;
  const preview = cleanRoute(route, effectiveKind);

  function save() {
    const [bindIndex, listenerIndex] = listenerKey.split(":").map(Number);
    if (!selectedListener) {
      setError("请选择监听器。");
      return;
    }
    props.onSave({
      bindIndex,
      listenerIndex,
      kind: effectiveKind,
      routeIndex: props.editing.routeIndex,
      route: preview,
    });
  }

  const readOnly = Boolean(props.readOnly);

  return (
    <Drawer
      className={`gw-page config-editor-drawer route-editor-drawer${readOnly ? " gateway-view-only" : ""}`}
      title={
        readOnly
          ? "查看路由"
          : typeof props.editing.routeIndex === "number"
            ? "编辑路由"
            : "添加路由"
      }
      onClose={props.onCancel}
      dirty={readOnly ? false : draft !== initialDraft}
      saving={props.saving}
      footer={
        readOnly ? (
          <div className="button-row">
            <button className="button" type="button" onClick={props.onCancel}>
              关闭
            </button>
          </div>
        ) : (
          (requestClose) => (
            <ConfigDiffSaveActions
              config={props.config}
              diffTitle="路由配置差异"
              saveLabel="保存路由"
              saving={props.saving}
              onCancel={requestClose}
              onSave={save}
              beforeDiff={() => {
                if (!selectedListener) {
                  setError("请选择监听器。");
                  return false;
                }
                return true;
              }}
              applyDiff={(next) => {
                const [bindIndex, listenerIndex] = listenerKey
                  .split(":")
                  .map(Number);
                const listener =
                  next.binds?.[bindIndex]?.listeners?.[listenerIndex];
                if (!listener) return;
                const routes = routeArray(listener, effectiveKind);
                if (typeof props.editing.routeIndex === "number") {
                  routes[props.editing.routeIndex] = preview as never;
                } else {
                  routes.push(preview as never);
                }
              }}
            />
          )
        )
      }
    >
      {readOnly ? (
        <StatusBanner state="warn" title="仅可查看">
          端口 {RESERVED_PORT_LABEL} 由系统保留，此处仅供查看，不能编辑或保存。
        </StatusBanner>
      ) : null}
      {error ? <StatusBanner state="bad" title={error} /> : null}
      <div className="route-editor-stack">
        <fieldset disabled={readOnly} className="gateway-readonly-fields">
          {typeof props.editing.routeIndex !== "number" ? (
            <FieldGroup label="监听器" tooltip="拥有此路由的监听器。">
              <Dropdown
                ariaLabel="监听器"
                value={listenerKey}
                options={props.listeners.map((item) => ({
                  value: `${item.bindIndex}:${item.listenerIndex}`,
                  label: `:${item.bind.port ?? "*"} · ${listenerDisplayName(item.listener, item.listenerIndex)} · ${listenerRouteKind(item.listener).toUpperCase()}`,
                }))}
                onChange={(value) => {
                  setListenerKey(value);
                  const nextListener = props.listeners.find(
                    (item) => `${item.bindIndex}:${item.listenerIndex}` === value,
                  );
                  const nextKind = nextListener
                    ? listenerRouteKind(nextListener.listener)
                    : kind;
                  setKind(nextKind);
                  setRoute(makeRoute(nextKind));
                }}
              />
            </FieldGroup>
          ) : null}

          <div className="form-grid">
            <Field
              label="名称"
              tooltip={
                effectiveKind === "http"
                  ? props.help.field<TrafficRoute>("LocalRoute", "name")
                  : props.help.field<TrafficTcpRoute>("LocalTCPRoute", "name")
              }
            >
              <input
                value={route.name ?? ""}
                onChange={(event) =>
                  setRoute({ ...route, name: event.target.value })
                }
                placeholder="api"
              />
            </Field>
            <Field
              label="主机名"
              tooltip={props.help.field<TrafficRoute>(
                "LocalRoute",
                "hostnames",
                "逗号分隔的主机名，允许使用通配符。",
              )}
            >
              <input
                value={(route.hostnames ?? []).join(", ")}
                onChange={(event) =>
                  setRoute({ ...route, hostnames: splitList(event.target.value) })
                }
                placeholder="example.com, *.example.com"
              />
            </Field>
          </div>

          {effectiveKind === "http" ? (
            <HttpMatchEditor
              route={route as TrafficRoute}
              help={props.help}
              onChange={setRoute}
            />
          ) : null}

          <RouteBackendsEditor
            kind={effectiveKind}
            help={props.help}
            backends={
              (route.backends ?? []) as Array<
                TrafficRouteBackend | TrafficTcpRouteBackend
              >
            }
            onChange={(backends) =>
              setRoute({ ...route, backends: backends as never })
            }
          />
        </fieldset>

        <TrafficPolicySection
          title="路由策略"
          schemaRoot={
            effectiveKind === "http" ? "FilterOrPolicy" : "TCPFilterOrPolicy"
          }
          policies={
            route.policies as Record<string, unknown> | null | undefined
          }
          readOnly={readOnly}
          onChange={(policies) => setRoute({ ...route, policies })}
        />

        <details open>
          <summary>生成的 YAML</summary>
          <YamlBlock value={preview} />
        </details>
      </div>
    </Drawer>
  );
}

function HttpMatchEditor(props: {
  route: TrafficRoute;
  help: SchemaHelp;
  onChange: (route: TrafficRoute) => void;
}) {
  const first = props.route.matches?.[0] ?? { path: { pathPrefix: "/" } };
  const path =
    first.path && first.path !== "invalid" ? first.path : { pathPrefix: "/" };
  const pathType =
    "regex" in path ? "regex" : "exact" in path ? "exact" : "pathPrefix";
  const pathValue =
    "regex" in path
      ? path.regex
      : "exact" in path
        ? path.exact
        : path.pathPrefix;

  function updateFirst(next: typeof first) {
    const rest = props.route.matches?.slice(1) ?? [];
    props.onChange({ ...props.route, matches: [next, ...rest] });
  }

  return (
    <>
      <div className="form-grid">
        <FieldGroup
          label="路径匹配"
          tooltip={props.help.field<GeneratedRouteMatch>("RouteMatch", "path")}
        >
          <EnumSelector
            ariaLabel="路径匹配"
            value={pathType}
            options={pathTypes.map((value) => ({
              value,
              label: pathLabel(value),
            }))}
            schema={props.help.node([
              "$defs",
              "RouteMatch",
              "properties",
              "path",
            ])}
            onChange={(value) =>
              updateFirst({
                ...first,
                path: { [value]: pathValue || "/" },
              } as typeof first)
            }
          />
        </FieldGroup>
        <Field
          label="路径"
          tooltip={props.help.field<GeneratedRouteMatch>("RouteMatch", "path")}
        >
          <input
            value={pathValue}
            onChange={(event) =>
              updateFirst({
                ...first,
                path: { [pathType]: event.target.value },
              } as typeof first)
            }
            placeholder="/"
          />
        </Field>
        <Field
          label="方法"
          tooltip={props.help.field<GeneratedRouteMatch>(
            "RouteMatch",
            "method",
          )}
        >
          <input
            value={first.method ?? ""}
            onChange={(event) =>
              updateFirst({ ...first, method: event.target.value || undefined })
            }
            placeholder="GET"
          />
        </Field>
      </div>
      <div className="form-grid">
        <HeaderConditionsEditor
          headers={first.headers ?? []}
          onChange={(headers) => updateFirst({ ...first, headers })}
        />
        <QueryConditionsEditor
          query={first.query ?? []}
          onChange={(query) => updateFirst({ ...first, query })}
        />
      </div>
    </>
  );
}

function HeaderConditionsEditor(props: {
  headers: HeaderMatch[];
  onChange: (headers: HeaderMatch[]) => void;
}) {
  return (
    <div className="traffic-match-editor">
      <div className="traffic-match-editor-header">
        <div>
          <h4>请求头</h4>
          <p>列出的每个请求头条件都必须匹配。</p>
        </div>
        <button
          className="button small"
          type="button"
          onClick={() =>
            props.onChange([
              ...props.headers,
              { name: "", value: { exact: "" } },
            ])
          }
        >
          <Plus size={16} />
          添加请求头
        </button>
      </div>
      {props.headers.length ? (
        <div className="match-header-list">
          {props.headers.map((header, index) => (
            <HeaderConditionRow
              key={index}
              header={header}
              onChange={(next) =>
                props.onChange(
                  props.headers.map((item, itemIndex) =>
                    itemIndex === index ? next : item,
                  ),
                )
              }
              onRemove={() =>
                props.onChange(
                  props.headers.filter((_, itemIndex) => itemIndex !== index),
                )
              }
            />
          ))}
        </div>
      ) : (
        <div className="empty-inline">暂无请求头条件。</div>
      )}
    </div>
  );
}

function HeaderConditionRow(props: {
  header: HeaderMatch;
  onChange: (header: HeaderMatch) => void;
  onRemove: () => void;
}) {
  const { mode, text } = matchValueParts(props.header.value);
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
      <div className="condition-inputs">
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
      </div>
      <div className="condition-actions">
        <label
          className={
            mode === "regex" ? "regex-toggle selected" : "regex-toggle"
          }
        >
          <input
            type="checkbox"
            checked={mode === "regex"}
            onChange={(event) => setMode(event.target.checked)}
          />正则</label>
        <Tooltip content="移除请求头条件">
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
    </div>
  );
}

function QueryConditionsEditor(props: {
  query: QueryMatch[];
  onChange: (query: QueryMatch[]) => void;
}) {
  return (
    <div className="traffic-match-editor">
      <div className="traffic-match-editor-header">
        <div>
          <h4>查询参数</h4>
          <p>列出的每个查询参数条件都必须匹配。</p>
        </div>
        <button
          className="button small"
          type="button"
          onClick={() =>
            props.onChange([...props.query, { name: "", value: { exact: "" } }])
          }
        >
          <Plus size={16} />
          添加查询参数
        </button>
      </div>
      {props.query.length ? (
        <div className="match-header-list">
          {props.query.map((query, index) => (
            <QueryConditionRow
              key={index}
              query={query}
              onChange={(next) =>
                props.onChange(
                  props.query.map((item, itemIndex) =>
                    itemIndex === index ? next : item,
                  ),
                )
              }
              onRemove={() =>
                props.onChange(
                  props.query.filter((_, itemIndex) => itemIndex !== index),
                )
              }
            />
          ))}
        </div>
      ) : (
        <div className="empty-inline">暂无查询参数条件。</div>
      )}
    </div>
  );
}

function QueryConditionRow(props: {
  query: QueryMatch;
  onChange: (query: QueryMatch) => void;
  onRemove: () => void;
}) {
  const { mode, text } = matchValueParts(props.query.value);
  const setMode = (regex: boolean) =>
    props.onChange({
      ...props.query,
      value: regex ? { regex: text } : { exact: text },
    });
  const setText = (next: string) =>
    props.onChange({
      ...props.query,
      value: mode === "regex" ? { regex: next } : { exact: next },
    });

  return (
    <div className="header-match-row">
      <div className="condition-inputs">
        <input
          aria-label="查询参数名"
          value={props.query.name}
          onChange={(event) =>
            props.onChange({ ...props.query, name: event.target.value })
          }
          placeholder="查询参数名"
        />
        <input
          aria-label="查询参数值"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={mode === "regex" ? "正则值" : "精确值"}
        />
      </div>
      <div className="condition-actions">
        <label
          className={
            mode === "regex" ? "regex-toggle selected" : "regex-toggle"
          }
        >
          <input
            type="checkbox"
            checked={mode === "regex"}
            onChange={(event) => setMode(event.target.checked)}
          />正则</label>
        <Tooltip content="移除查询参数条件">
          <button
            className="icon-button danger"
            type="button"
            aria-label="移除查询参数条件"
            onClick={props.onRemove}
          >
            <Trash2 size={15} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

type EditableBackendKind =
  | "host"
  | "service"
  | "backend"
  | "dynamic"
  | "routeGroup";
type TrafficBackend = TrafficRouteBackend | TrafficTcpRouteBackend;
type HostBackend = TrafficBackend & { host: string };
type BackendReference = TrafficBackend & { backend: string };
type ServiceBackend = TrafficBackend & {
  service: { name: string; port: number };
};
type RouteGroupBackend = TrafficBackend & { routeGroup: string };

function RouteBackendsEditor(props: {
  kind: RouteKind;
  help: SchemaHelp;
  backends: TrafficBackend[];
  onChange: (backends: TrafficBackend[]) => void;
}) {
  return (
    <div className="traffic-backend-editor">
      <div className="traffic-match-editor-header">
        <div>
          <h4>后端</h4>
          <p>匹配此路由的流量将转发到这些目标。</p>
        </div>
        <button
          className="button small"
          type="button"
          onClick={() =>
            props.onChange([...props.backends, makeBackend(props.kind, "host")])
          }
        >
          <Plus size={16} />
          添加后端
        </button>
      </div>
      {props.backends.length ? (
        <div className="route-backend-list">
          {props.backends.map((backend, index) => (
            <RouteBackendRow
              key={index}
              kind={props.kind}
              help={props.help}
              backend={backend}
              onChange={(next) =>
                props.onChange(
                  props.backends.map((item, itemIndex) =>
                    itemIndex === index ? next : item,
                  ),
                )
              }
              onRemove={() =>
                props.onChange(
                  props.backends.filter((_, itemIndex) => itemIndex !== index),
                )
              }
            />
          ))}
        </div>
      ) : (
        <div className="empty-inline">尚未配置后端。</div>
      )}
    </div>
  );
}

function RouteBackendRow(props: {
  kind: RouteKind;
  help: SchemaHelp;
  backend: TrafficBackend;
  onChange: (backend: TrafficBackend) => void;
  onRemove: () => void;
}) {
  const type = editableBackendKind(props.backend);
  if (
    !type ||
    (props.kind === "tcp" && (type === "dynamic" || type === "routeGroup"))
  ) {
    return (
      <div className="route-backend-row readonly">
        <div>
          <strong>{backendSummary(props.backend)}</strong>
          <span>此表单不支持该后端形态</span>
        </div>
        <Tooltip content="移除后端">
          <button
            className="icon-button danger"
            type="button"
            aria-label="移除后端"
            onClick={props.onRemove}
          >
            <Trash2 size={15} />
          </button>
        </Tooltip>
      </div>
    );
  }

  const backend = props.backend;
  const weight = backendWeight(backend);
  const policyRoot =
    props.kind === "http" ? "LocalBackendPolicies" : "LocalTCPBackendPolicies";
  return (
    <div className="route-backend-row expanded">
      <div className="route-backend-main">
        <div className="route-backend-inputs">
          <FieldGroup
            label="目标类型"
            tooltip={props.help.definition(
              props.kind === "http"
                ? "LocalRouteBackend"
                : "LocalTCPRouteBackend",
            )}
          >
            <EnumSelector
              ariaLabel="后端目标类型"
              value={type}
              options={backendKindOptions(props.kind)}
              onChange={(value) =>
                props.onChange(makeBackend(props.kind, value, backend))
              }
            />
          </FieldGroup>
          <Field
            label="权重"
            tooltip={
              props.kind === "http"
                ? props.help.field<TrafficRouteBackend>(
                  "LocalRouteBackend",
                  "weight",
                )
                : props.help.field<TrafficTcpRouteBackend>(
                  "LocalTCPRouteBackend",
                  "weight",
                )
            }
          >
            <input
              min={1}
              type="number"
              value={weight}
              onChange={(event) =>
                props.onChange(
                  cleanBackendCommon({
                    ...backend,
                    weight: Number(event.target.value) || 1,
                  } as TrafficBackend),
                )
              }
            />
          </Field>
        </div>
        <BackendTargetFields
          kind={props.kind}
          backend={backend}
          targetKind={type}
          help={props.help}
          onChange={props.onChange}
        />
        <TrafficPolicySection
          title="后端策略"
          schemaRoot={policyRoot}
          policies={backendPolicies(backend)}
          onChange={(policies) =>
            props.onChange(
              cleanBackendCommon({ ...backend, policies } as TrafficBackend),
            )
          }
        />
      </div>
      <Tooltip content="移除后端">
        <button
          className="icon-button danger"
          type="button"
          aria-label="移除后端"
          onClick={props.onRemove}
        >
          <Trash2 size={15} />
        </button>
      </Tooltip>
    </div>
  );
}

function BackendTargetFields(props: {
  kind: RouteKind;
  targetKind: EditableBackendKind;
  backend: TrafficBackend;
  help: SchemaHelp;
  onChange: (backend: TrafficBackend) => void;
}) {
  if (props.targetKind === "host" && isHostBackend(props.backend)) {
    return (
      <div className="route-backend-target-grid single">
        <Field
          label="主机"
          tooltip={
            props.kind === "http"
              ? props.help.field<TrafficRouteBackend>(
                "LocalRouteBackend",
                "host",
              )
              : props.help.field<TrafficTcpRouteBackend>(
                "LocalTCPRouteBackend",
                "host",
              )
          }
        >
          <input
            value={props.backend.host}
            onChange={(event) =>
              props.onChange(
                cleanBackendCommon({
                  ...props.backend,
                  host: event.target.value.trimStart(),
                }),
              )
            }
            placeholder="localhost:8080"
          />
        </Field>
      </div>
    );
  }

  if (props.targetKind === "backend" && isBackendReference(props.backend)) {
    return (
      <div className="route-backend-target-grid single">
        <Field
          label="后端引用"
          tooltip={
            props.kind === "http"
              ? props.help.field<TrafficRouteBackend>(
                "LocalRouteBackend",
                "backend",
              )
              : props.help.field<TrafficTcpRouteBackend>(
                "LocalTCPRouteBackend",
                "backend",
              )
          }
        >
          <input
            value={props.backend.backend}
            onChange={(event) =>
              props.onChange(
                cleanBackendCommon({
                  ...props.backend,
                  backend: event.target.value.trimStart(),
                }),
              )
            }
            placeholder="backend-name"
          />
        </Field>
      </div>
    );
  }

  if (props.targetKind === "service" && isServiceBackend(props.backend)) {
    const service = props.backend.service;
    const serviceName = splitServiceName(service.name);
    return (
      <div className="route-backend-target-grid service">
        <Field label="命名空间">
          <input
            value={serviceName.namespace}
            onChange={(event) =>
              props.onChange(
                cleanBackendCommon({
                  ...props.backend,
                  service: {
                    ...service,
                    name: formatServiceName(
                      event.target.value,
                      serviceName.hostname,
                    ),
                  },
                }),
              )
            }
            placeholder="default"
          />
        </Field>
        <Field label="主机名">
          <input
            value={serviceName.hostname}
            onChange={(event) =>
              props.onChange(
                cleanBackendCommon({
                  ...props.backend,
                  service: {
                    ...service,
                    name: formatServiceName(
                      serviceName.namespace,
                      event.target.value,
                    ),
                  },
                }),
              )
            }
            placeholder="api"
          />
        </Field>
        <Field label="端口">
          <input
            type="number"
            min={1}
            max={65535}
            value={service.port}
            onChange={(event) =>
              props.onChange(
                cleanBackendCommon({
                  ...props.backend,
                  service: {
                    ...service,
                    port: Number(event.target.value) || 80,
                  },
                }),
              )
            }
          />
        </Field>
      </div>
    );
  }

  if (props.targetKind === "routeGroup" && isRouteGroupBackend(props.backend)) {
    return (
      <div className="route-backend-target-grid single">
        <Field label="路由组">
          <input
            value={props.backend.routeGroup}
            onChange={(event) =>
              props.onChange(
                cleanBackendCommon({
                  ...props.backend,
                  routeGroup: event.target.value.trimStart(),
                }),
              )
            }
            placeholder="shared-routes"
          />
        </Field>
      </div>
    );
  }

  if (props.targetKind === "dynamic") {
    return (
      <div className="empty-inline">
        此后端已启用动态后端选择。
      </div>
    );
  }

  return null;
}

function makeRoute(kind: RouteKind): TrafficRoute | TrafficTcpRoute {
  if (kind === "tcp") return { hostnames: [], backends: [] };
  return {
    hostnames: [],
    matches: [{ path: { pathPrefix: "/" } }],
    backends: [],
  };
}

function cleanRoute(route: TrafficRoute | TrafficTcpRoute, kind: RouteKind) {
  const next = { ...route };
  if (!next.name) delete next.name;
  if (!next.ruleName) delete next.ruleName;
  if (!next.hostnames?.length) delete next.hostnames;
  const backends = (
    (next.backends ?? []) as Array<TrafficRouteBackend | TrafficTcpRouteBackend>
  )
    .map(cleanBackend)
    .filter(backendIsConfigured);
  if (backends.length) next.backends = backends as never;
  else delete next.backends;
  if (!next.policies) delete next.policies;
  if (kind === "http" && "matches" in next && next.matches) {
    next.matches = next.matches.map(cleanHttpMatch);
  }
  return next;
}

function cleanBackend(backend: TrafficRouteBackend | TrafficTcpRouteBackend) {
  return editableBackendKind(backend) ? cleanBackendCommon(backend) : backend;
}

function backendKindOptions(
  kind: RouteKind,
): Array<EnumSelectorOption<EditableBackendKind>> {
  const base: Array<EnumSelectorOption<EditableBackendKind>> = [
    { value: "host", label: "主机" },
    { value: "service", label: "服务" },
    { value: "backend", label: "后端引用" },
  ];
  if (kind === "tcp") return base;
  return [
    ...base,
    { value: "dynamic", label: "动态" },
    { value: "routeGroup", label: "路由组" },
  ];
}

function editableBackendKind(
  backend: TrafficBackend,
): EditableBackendKind | null {
  if (!backend || typeof backend !== "object") return null;
  if (isHostBackend(backend)) return "host";
  if (isServiceBackend(backend)) return "service";
  if (isBackendReference(backend)) return "backend";
  if ("dynamic" in backend) return "dynamic";
  if (isRouteGroupBackend(backend)) return "routeGroup";
  return null;
}

function makeBackend(
  kind: RouteKind,
  targetKind: EditableBackendKind,
  previous?: TrafficBackend,
): TrafficBackend {
  const common = backendCommon(previous);
  if (targetKind === "service") {
    return cleanBackendCommon({
      ...common,
      service: {
        name: "default/",
        port: 80,
      },
    } as TrafficBackend);
  }
  if (targetKind === "backend")
    return cleanBackendCommon({ ...common, backend: "" } as TrafficBackend);
  if (targetKind === "dynamic" && kind === "http")
    return cleanBackendCommon({ ...common, dynamic: {} } as TrafficBackend);
  if (targetKind === "routeGroup" && kind === "http")
    return cleanBackendCommon({ ...common, routeGroup: "" } as TrafficBackend);
  return cleanBackendCommon({ ...common, host: "" } as TrafficBackend);
}

function backendCommon(backend: TrafficBackend | undefined) {
  const common: { weight?: number; policies?: Record<string, unknown> | null } =
    {};
  if (!backend || typeof backend !== "object") return common;
  if (
    typeof backend.weight === "number" &&
    Number.isFinite(backend.weight) &&
    backend.weight !== 1
  )
    common.weight = backend.weight;
  if (backend.policies && typeof backend.policies === "object")
    common.policies = backend.policies as Record<string, unknown>;
  return common;
}

function backendWeight(backend: TrafficBackend) {
  return typeof backend === "object" &&
    backend &&
    typeof backend.weight === "number" &&
    Number.isFinite(backend.weight)
    ? backend.weight
    : 1;
}

function backendPolicies(backend: TrafficBackend) {
  if (
    !backend ||
    typeof backend !== "object" ||
    !backend.policies ||
    typeof backend.policies !== "object"
  )
    return null;
  return backend.policies as Record<string, unknown>;
}

function cleanBackendCommon<T extends TrafficBackend>(backend: T): T {
  if (!backend || typeof backend !== "object") return backend;
  const next = structuredClone(backend) as TrafficBackend;
  if (
    typeof next.weight !== "number" ||
    !Number.isFinite(next.weight) ||
    next.weight === 1
  )
    delete next.weight;
  if (
    !next.policies ||
    (typeof next.policies === "object" &&
      Object.keys(next.policies).length === 0)
  )
    delete next.policies;
  if (isHostBackend(next)) next.host = next.host.trimStart();
  if (isBackendReference(next)) next.backend = next.backend.trimStart();
  if (isRouteGroupBackend(next)) next.routeGroup = next.routeGroup.trimStart();
  if (isServiceBackend(next)) {
    const name = splitServiceName(next.service.name);
    next.service = {
      ...next.service,
      name: formatServiceName(name.namespace, name.hostname),
      port: Number(next.service.port) || 80,
    };
  }
  return next as T;
}

function backendIsConfigured(backend: TrafficBackend) {
  const kind = editableBackendKind(backend);
  if (!kind) return true;
  if (kind === "host" && isHostBackend(backend))
    return Boolean(backend.host.trim());
  if (kind === "backend" && isBackendReference(backend))
    return Boolean(backend.backend.trim());
  if (kind === "routeGroup" && isRouteGroupBackend(backend))
    return Boolean(backend.routeGroup.trim());
  if (kind === "service" && isServiceBackend(backend)) {
    const name = splitServiceName(backend.service.name);
    return Boolean(name.hostname.trim() && backend.service.port);
  }
  return true;
}

function isHostBackend(backend: TrafficBackend): backend is HostBackend {
  return Boolean(
    backend &&
    typeof backend === "object" &&
    "host" in backend &&
    typeof backend.host === "string",
  );
}

function isBackendReference(
  backend: TrafficBackend,
): backend is BackendReference {
  return Boolean(
    backend &&
    typeof backend === "object" &&
    "backend" in backend &&
    typeof backend.backend === "string",
  );
}

function isRouteGroupBackend(
  backend: TrafficBackend,
): backend is RouteGroupBackend {
  return Boolean(
    backend &&
    typeof backend === "object" &&
    "routeGroup" in backend &&
    typeof backend.routeGroup === "string",
  );
}

function isServiceBackend(backend: TrafficBackend): backend is ServiceBackend {
  if (!backend || typeof backend !== "object" || !("service" in backend))
    return false;
  const service = backend.service;
  if (
    !service ||
    typeof service !== "object" ||
    !("name" in service) ||
    !("port" in service)
  )
    return false;
  const name = service.name;
  return typeof name === "string" && typeof service.port === "number";
}

function splitServiceName(name: string): {
  namespace: string;
  hostname: string;
} {
  const [namespace, hostname] = name.includes("/")
    ? name.split("/", 2)
    : ["default", name];
  return {
    namespace: namespace.trim() || "default",
    hostname: hostname.trimStart(),
  };
}

function formatServiceName(namespace: string, hostname: string): string {
  return `${namespace.trim() || "default"}/${hostname.trimStart()}`;
}

function cleanHttpMatch(match: HttpMatch): HttpMatch {
  const next = { ...match };
  const headers = (next.headers ?? []).filter((header) => header.name.trim());
  const query = (next.query ?? []).filter((item) => item.name.trim());
  if (headers.length) next.headers = headers;
  else delete next.headers;
  if (query.length) next.query = query;
  else delete next.query;
  if (!next.method) delete next.method;
  return next;
}

function backendListSummary(
  backends:
    | Array<TrafficRouteBackend | TrafficTcpRouteBackend>
    | null
    | undefined,
) {
  if (!backends?.length) return "No backends";
  return backends.map(backendSummary).join(", ");
}

function httpPathSummary(
  route: TrafficRoute | TrafficTcpRoute | LocalAttachedGatewayRoute,
) {
  const matches = (route as TrafficRoute).matches;
  if (!matches?.length) return "/";
  return pathSummary(route as TrafficRoute);
}

function listenerRouteKind(listener: TrafficListener): RouteKind {
  return listener.protocol === "TCP" || listener.protocol === "TLS"
    ? "tcp"
    : "http";
}

function routeListenerSearch(search: unknown) {
  if (!search || typeof search !== "object") return null;
  const value = (search as { listener?: unknown }).listener;
  return typeof value === "string" && value.trim() ? value : null;
}

function routeEditSearch(search: unknown) {
  if (!search || typeof search !== "object") return null;
  const value = (search as { route?: unknown }).route;
  return typeof value === "string" && value.trim() ? value : null;
}

function listenerFromSearch(
  value: string,
  listeners: Array<{
    bindIndex: number;
    listenerIndex: number;
    listener: TrafficListener;
  }>,
) {
  const [bindIndex, listenerIndex] = value.split(":").map(Number);
  if (!Number.isInteger(bindIndex) || !Number.isInteger(listenerIndex))
    return undefined;
  return listeners.find(
    (item) =>
      item.bindIndex === bindIndex && item.listenerIndex === listenerIndex,
  );
}

function routeFromSearch(
  value: string,
  routes: ReturnType<typeof routeContexts>,
) {
  const [bindIndex, listenerIndex, kind, routeIndex] = value.split(":");
  const parsedBindIndex = Number(bindIndex);
  const parsedListenerIndex = Number(listenerIndex);
  const parsedRouteIndex = Number(routeIndex);
  if (
    !Number.isInteger(parsedBindIndex) ||
    !Number.isInteger(parsedListenerIndex) ||
    !Number.isInteger(parsedRouteIndex)
  )
    return undefined;
  if (kind !== "http" && kind !== "tcp") return undefined;
  return routes.find(
    (item) =>
      item.bindIndex === parsedBindIndex &&
      item.listenerIndex === parsedListenerIndex &&
      item.kind === kind &&
      item.routeIndex === parsedRouteIndex,
  );
}

function routeSearchValue(context: ReturnType<typeof routeContexts>[number]) {
  return `${context.bindIndex}:${context.listenerIndex}:${context.kind}:${context.routeIndex}`;
}

function gatewayReferenceOptions(
  config: GatewayConfig | null | undefined,
  kind: RouteKind,
) {
  return Object.entries(config?.gateways ?? {}).flatMap(([name, gateway]) => {
    const listeners = gateway.listeners ?? [];
    if (!listeners.length) {
      if (gatewayRouteKind(gateway) !== kind) return [];
      return [
        {
          value: name,
          label: name,
          description: gateway.port ? `Port ${gateway.port}` : undefined,
        },
      ];
    }
    const compatibleListeners = listeners.filter(
      (listener) => gatewayRouteKind(listener) === kind,
    );
    if (!compatibleListeners.length) return [];
    return [
      {
        value: name,
        label: `${name} (all ${kind.toUpperCase()} listeners)`,
        description: gateway.port ? `Port ${gateway.port}` : undefined,
      },
      ...compatibleListeners.map((listener) => {
        const listenerIndex = listeners.indexOf(listener);
        const listenerName = listener.name ?? `listener${listenerIndex}`;
        return {
          value: `${name}/${listenerName}`,
          label: `${name}/${listenerName}`,
          description: listener.hostname ?? undefined,
        };
      }),
    ];
  });
}

function gatewayRouteKind(
  value:
    | NonNullable<GatewayConfig["gateways"]>[string]
    | {
      protocol?: "HTTP" | "HTTPS" | "TCP" | "TLS" | null;
      tls?: unknown;
    },
): RouteKind {
  const protocol = value.protocol ?? (value.tls ? "HTTPS" : "HTTP");
  return protocol === "TCP" || protocol === "TLS" ? "tcp" : "http";
}

function gatewayRouteRef(route: Pick<LocalAttachedGatewayRoute, "gateways">) {
  if (Array.isArray(route.gateways)) return route.gateways[0] ?? "";
  return route.gateways ?? "";
}

function effectiveGatewayRouteRef(
  route: Pick<LocalAttachedGatewayRoute, "gateways">,
  config: GatewayConfig | null | undefined,
  kind: RouteKind,
) {
  return (
    gatewayRouteRef(route) ||
    (config?.gateways?.default &&
      gatewayHasRouteKind(config.gateways.default, kind)
      ? "default"
      : "")
  );
}

function implicitDefaultRouteGateway(
  route: Pick<LocalAttachedGatewayRoute, "gateways">,
  config: GatewayConfig | null | undefined,
  gateway: string,
  kind: RouteKind,
) {
  const defaultGateway = config?.gateways?.default;
  return (
    !gatewayRouteRef(route) &&
    gateway === "default" &&
    defaultGateway &&
    gatewayHasRouteKind(defaultGateway, kind)
  );
}

function gatewayHasRouteKind(
  gateway: NonNullable<GatewayConfig["gateways"]>[string],
  kind: RouteKind,
) {
  const listeners = gateway.listeners ?? [];
  if (!listeners.length) return gatewayRouteKind(gateway) === kind;
  return listeners.some((listener) => gatewayRouteKind(listener) === kind);
}

function cleanGatewayRoute(
  route: LocalAttachedGatewayRoute,
  kind: RouteKind,
): LocalAttachedGatewayRoute {
  const next = cleanRoute(route, kind) as LocalAttachedGatewayRoute;
  if (Array.isArray(next.gateways)) {
    next.gateways = next.gateways.filter(Boolean);
    if (next.gateways.length === 1) next.gateways = next.gateways[0];
  }
  if (!next.gateways) delete next.gateways;
  return next;
}

function writeTrafficRouteSearch(
  next: { listener?: string; route?: string } | null,
  mode: "push" | "replace" = "push",
) {
  const url = new URL(window.location.href);
  url.searchParams.delete("listener");
  url.searchParams.delete("route");
  if (next?.listener) url.searchParams.set("listener", next.listener);
  if (next?.route) url.searchParams.set("route", next.route);
  const target = `${url.pathname}${url.search}${url.hash}`;
  if (mode === "replace") window.history.replaceState(null, "", target);
  else window.history.pushState(null, "", target);
}

function pathLabel(value: string) {
  if (value === "pathPrefix") return "前缀";
  if (value === "exact") return "精确";
  return "正则";
}

function splitList(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function matchValueParts(value: unknown): {
  mode: "exact" | "regex";
  text: string;
} {
  if (value === "invalid") return { mode: "exact", text: "" };
  if (!value || typeof value !== "object") return { mode: "exact", text: "" };
  if ("regex" in value)
    return { mode: "regex", text: String(value.regex ?? "") };
  if ("exact" in value)
    return { mode: "exact", text: String(value.exact ?? "") };
  return { mode: "exact", text: "" };
}
