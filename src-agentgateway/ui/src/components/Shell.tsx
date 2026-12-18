import {
  Link,
  Outlet,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import {
  BarChart3,
  Bot,
  Cable,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Boxes,
  Coins,
  KeyRound,
  Network,
  ScrollText,
  ShieldCheck,
  Shield,
  SlidersHorizontal,
  Bolt,
  Play,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  useConfigDumpMode,
  useEffectiveGatewayConfig,
} from "../hooks";
import { useTranslations } from "../lib/i18n";
import { publicAssetPath } from "../basePath";

const SIDEBAR_COLLAPSED_KEY = "ag-sidebar-collapsed";

type NavItemConfig = {
  to: string;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  placeholder?: boolean;
  groupStart?: boolean;
  exact?: boolean;
};

type NavGroupConfig = {
  title: string;
  icon: string;
  to?: string;
  items: readonly NavItemConfig[];
};

const NAV_SECTION_ICON = {
  概览: "icons/nav/nav-overview.svg",
  智能体: "icons/nav/nav-agent.svg",
  大模型: "icons/nav/nav-model.svg",
  配置工具: "icons/nav/nav-tool.svg",
} as const;

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function Shell() {
  const t = useTranslations("mcpTools");
  const router = useRouterState();
  const mode = useConfigDumpMode();
  const dumpMode = mode.data?.mode === "dump";
  const config = useEffectiveGatewayConfig({
    enabled: Boolean(mode.data && mode.data.mode !== "dump"),
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set(["工具", "智能体", "大模型", "配置工具"]),
  );
  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const toggleSection = (title: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(title)) next.delete(title); else next.add(title);
      return next;
    });
  };
  const hasLlm = dumpMode
    ? false
    : config.data
      ? Boolean(config.data.llm)
      : true;
  const navGroups = navigationGroups({
    toolsTitle: t("menu"),
    mcpToolsLabel: t("menuItem"),
    hasLlm,
    dumpMode,
  });
  useEffect(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.setProperty(
      "--sidebar-bg-image",
      `url("${publicAssetPath("left_background.svg")}")`,
    );
    document.documentElement.style.setProperty(
      "--main-bg-image",
      `url("${publicAssetPath("right_background.svg")}")`,
    );
  }, []);

  return (
    <div
      className={`app-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}
    >
      <aside
        className={`sidebar${sidebarCollapsed ? " collapsed" : ""}`}
        aria-expanded={!sidebarCollapsed}
      >
        <Link to="/" className="brand" aria-label="智能体网关">
          <img
            className="brand-mark"
            src={publicAssetPath("logo.svg")}
            alt="Agent Gateway Logo"
          />
          <img
            className="brand-title"
            src={publicAssetPath("agentManagement-title.svg")}
            alt="智能体网关"
          />
        </Link>
        <nav className="nav-list" aria-label="Primary">
          {navGroups.map((group) => (
            <NavSection
              key={group.title}
              title={group.title}
              icon={group.icon}
              to={group.to}
              items={group.items}
              currentPath={router.location.pathname}
              collapsed={
                sidebarCollapsed
                  ? false
                  : collapsedSections.has(group.title)
              }
              hideSectionHeader={sidebarCollapsed}
              iconOnly={sidebarCollapsed}
              onToggle={() => toggleSection(group.title)}
            />
          ))}
        </nav>
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "展开菜单" : "收起菜单"}
          title={sidebarCollapsed ? "展开菜单" : "收起菜单"}
        >
          {sidebarCollapsed ? (
            <ChevronRight size={18} />
          ) : (
            <ChevronLeft size={18} />
          )}
        </button>
      </aside>
      <div className="main-area">
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function navigationGroups(options: {
  toolsTitle: string;
  mcpToolsLabel: string;
  hasLlm: boolean;
  dumpMode: boolean;
}): ReadonlyArray<NavGroupConfig> {
  const groups: NavGroupConfig[] = [
    {
      title: "概览",
      icon: NAV_SECTION_ICON.概览,
      to: "/",
      items: [],
    },
  ];
  groups.push({
    title: "智能体",
    icon: NAV_SECTION_ICON.智能体,
    items: [
      { to: "/agents", label: "智能体管理", icon: Bot },
      { to: "/configure", label: "配置管理", icon: SlidersHorizontal },
      { to: "/authorization", label: "授权", icon: ShieldCheck },
      { to: "/topology", label: "拓扑", icon: Network },
    ],
  });
  groups.push({
    title: options.toolsTitle,
    icon: NAV_SECTION_ICON.配置工具,
    items: [{ to: "/tools/mcp", label: options.mcpToolsLabel, icon: Bolt }],
  });
  if (!options.dumpMode) {
    groups.push({
      title: "大模型",
      icon: NAV_SECTION_ICON.大模型,
      items: options.hasLlm
        ? [
          { to: "/llm/models", label: "模型", icon: Bot },
          { to: "/llm/providers", label: "服务商", icon: Boxes },

          {
            to: "/llm/policies",
            label: "策略",
            icon: Bolt,
            groupStart: true,
          },
          { to: "/security", label: "安全", icon: Shield },
          { to: "/llm/keys", label: "虚拟密钥", icon: KeyRound },
          { to: "/llm/costs", label: "费用", icon: Coins },

          {
            to: "/llm/analytics",
            label: "分析",
            icon: BarChart3,
            groupStart: true,
          },
          { to: "/llm/logs", label: "日志", icon: ScrollText },

          {
            to: "/llm/client-setup",
            label: "客户端配置",
            icon: Cable,
            groupStart: true,
          },
          { to: "/llm/playground", label: "对话测试", icon: Play },
        ]
        : [
          {
            to: "/llm/get-started",
            label: "开始使用",
            icon: Bot,
            placeholder: true,
          },
        ],
    });
  }
  // 「流量」「MCP服务」「配置工具」菜单已隐藏
  return groups;
}

function NavSection(props: {
  title: string;
  icon: string;
  to?: string;
  items: readonly NavItemConfig[];
  currentPath: string;
  collapsed?: boolean;
  hideSectionHeader?: boolean;
  iconOnly?: boolean;
  onToggle?: () => void;
}) {
  const sectionActive = props.items.some(
    (item) => !item.placeholder && navItemActive(item, props.currentPath),
  );
  const sectionIcon = (
    <img
      className="nav-section-icon"
      src={publicAssetPath(props.icon)}
      alt=""
    />
  );
  if (props.to) {
    const active = navItemActive({ to: props.to, exact: true }, props.currentPath);
    if (props.iconOnly) {
      return (
        <Link
          to={props.to}
          className={active ? "nav-item active" : "nav-item"}
          title={props.title}
          aria-label={props.title}
        >
          {sectionIcon}
          <span>{props.title}</span>
        </Link>
      );
    }
    return (
      <Link
        to={props.to}
        className={`nav-section nav-section-link${active ? " active" : ""}`}
      >
        {sectionIcon}
        <span>{props.title}</span>
      </Link>
    );
  }
  return (
    <>
      {!props.hideSectionHeader && (
        <div
          className={`nav-section${props.collapsed ? " collapsed" : ""}${sectionActive ? " section-active" : ""}`}
          onClick={props.onToggle}
        >
          {sectionIcon}
          <span>{props.title}</span>
          <ChevronDown
            className="nav-section-chevron"
            size={14}
            style={{ transform: props.collapsed ? "rotate(-90deg)" : "rotate(0deg)" }}
          />
        </div>
      )}
      {props.hideSectionHeader && (
        <div className="nav-section-divider" aria-hidden="true" />
      )}
      <div
        className={`nav-sub${props.collapsed ? "" : " open"}`}
        inert={props.collapsed || undefined}
      >
        <div className="nav-sub-inner">
          {props.items.map((item, index) => (
            <div
              key={item.to}
              className="nav-sub-item"
              style={{ "--nav-i": index } as React.CSSProperties}
            >
              <NavItem {...item} currentPath={props.currentPath} iconOnly={props.iconOnly} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function NavItem(props: {
  to: string;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  currentPath: string;
  placeholder?: boolean;
  groupStart?: boolean;
  exact?: boolean;
  iconOnly?: boolean;
}) {
  const Icon = props.icon;
  const navigate = useNavigate();
  const active = props.placeholder
    ? false
    : navItemActive(props, props.currentPath);
  const className = `${active ? "nav-item active" : "nav-item"}${props.groupStart ? " nav-group-start" : ""}`;
  const title = props.iconOnly ? props.label : undefined;
  if (props.placeholder) {
    return (
      <button
        type="button"
        className={className}
        title={title}
        aria-label={props.iconOnly ? props.label : undefined}
        onClick={() => void navigate({ to: props.to })}
      >
        <Icon size={17} />
        <span>{props.label}</span>
      </button>
    );
  }
  return (
    <Link
      to={props.to}
      className={className}
      title={title}
      aria-label={props.iconOnly ? props.label : undefined}
    >
      <Icon size={17} />
      <span>{props.label}</span>
    </Link>
  );
}

function navItemActive(item: { to: string; exact?: boolean }, path: string) {
  if (item.to === "/") return path === "/";
  if (item.exact) return path === item.to;
  return path === item.to || path.startsWith(`${item.to}/`);
}
