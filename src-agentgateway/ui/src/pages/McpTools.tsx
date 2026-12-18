import { useState, type MouseEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Copy, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fetchGatewayConfig } from "@/api/agentApi";
import {
  createMcpTool,
  deleteMcpTool,
  type McpToolInput,
  type McpToolServer,
} from "@/api/mcpToolsApi";
import { ConfirmDialog } from "@/components/Primitives";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useTranslations } from "@/lib/i18n";
import { useMcpTools, formatMcpToolLatency } from "@/useMcpTools";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function CopyableCell({
  content,
  placeholder = "—",
}: {
  content?: string | null;
  placeholder?: string;
}) {
  if (!content) return <span className="agent-empty-dash">{placeholder}</span>;
  const truncated = content.length > 25 ? `${content.substring(0, 25)}...` : content;
  const copy = (event: MouseEvent, text: string) => {
    event.stopPropagation();
    const done = () => toast.success("已复制到剪贴板");
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(done).catch(() => {
        fallbackCopy(text);
        done();
      });
      return;
    }
    fallbackCopy(text);
    done();
  };
  return (
    <TooltipProvider>
      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <span
            className="agent-copy-value font-mono text-sm truncate block cursor-pointer"
            onClick={(event) => copy(event, content)}
          >
            {truncated}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-md">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono break-all">{content}</span>
            <button
              type="button"
              onClick={(event) => copy(event, content)}
              className="text-xs text-primary hover:underline shrink-0 flex items-center gap-1"
            >
              <Copy className="h-3 w-3" />
              复制
            </button>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function fallbackCopy(text: string) {
  const el = document.createElement("textarea");
  el.value = text;
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  document.execCommand("copy");
  document.body.removeChild(el);
}

export function McpToolsPage() {
  const t = useTranslations("mcpTools");
  const client = useQueryClient();
  const servers = useMcpTools();
  const gatewayConfig = useQuery({
    queryKey: ["gateway-domain-config"],
    queryFn: fetchGatewayConfig,
    retry: false,
  });
  const domainConfigured = Boolean(gatewayConfig.data?.gw_domain?.trim());
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<McpToolServer | null>(null);
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [apiKey, setApiKey] = useState("");
  const remove = useMutation({
    mutationFn: deleteMcpTool,
    onSuccess: () => {
      setDeleting(null);
      toast.success(t("deleteSuccess"));
      void client.invalidateQueries({ queryKey: ["mcp-tool-servers"] });
    },
    onError: (error) => toast.error(errorText(error, t("deleteFailed"))),
  });
  const create = useMutation({
    mutationFn: createMcpTool,
    onSuccess: () => {
      setCreating(false);
      toast.success(t("createSuccess"));
      void client.invalidateQueries({ queryKey: ["mcp-tool-servers"] });
    },
    onError: (error) => toast.error(errorText(error, t("createFailed"))),
  });

  return (
    <div className="gw-page agent-management-page mcp-tools-page container mx-auto py-8 px-4">
      <div className="agent-management-header mb-6">
        <h1 className="page-title tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground mt-1 text-primary-cyan-50">
          {t("description")}
        </p>
      </div>
      <div className="agent-management-actions mb-5 flex items-center gap-3">
        <Button
          className="btn-primary"
          disabled={gatewayConfig.isPending || !domainConfigured}
          onClick={() => {
            setName("");
            setEndpoint("");
            setApiKey("");
            create.reset();
            setCreating(true);
          }}
        >
          {t("create")}
        </Button>
        {!gatewayConfig.isPending && !domainConfigured && (
          <span
            style={{
              color: "#88ddff",
              fontFamily: "PingFang SC, Microsoft YaHei, sans-serif",
              fontSize: "13px",
              lineHeight: "20px",
            }}
          >
            {t("domainRequired")}
            <Link
              to="/agents"
              className="ml-2 underline underline-offset-2"
              style={{ color: "#00C5FF" }}
            >
              {t("goConfigure")}
            </Link>
          </span>
        )}
      </div>
      {servers.isError && (
        <Alert variant="destructive" className="mb-5">
          <AlertDescription>
            {t("loadFailed")}{" "}
            <Button
              className="btn-cancel"
              onClick={() => void servers.refetch()}
            >
              {t("retry")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Card className="agent-management-table-card" style={{ border: "none" }}>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">{t("seq")}</TableHead>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("endpoint")}</TableHead>
                <TableHead>{t("apiKey")}</TableHead>
                <TableHead>{t("tools")}</TableHead>
                <TableHead>{t("latency")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead className="text-right">{t("actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.isPending ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8">
                    <Loader2 className="inline h-4 w-4 animate-spin mr-2" />
                    {t("loading")}
                  </TableCell>
                </TableRow>
              ) : servers.data?.length ? (
                servers.data.map((server, index) => (
                  <TableRow key={server.id ?? server.name}>
                    <TableCell>{index + 1}</TableCell>
                    <TableCell className="font-medium">{server.name}</TableCell>
                    <TableCell>
                      <CopyableCell content={server.endpoint} />
                    </TableCell>
                    <TableCell>
                      <CopyableCell content={server.gwApikeyToken} />
                    </TableCell>
                    <TableCell>
                      {server.tool_list ? (
                        <div className="flex flex-wrap gap-1">
                          {server.tool_list
                            .split(",")
                            .map((tool) => tool.trim())
                            .filter(Boolean)
                            .map((tool, i) => (
                              <Badge
                                variant="outline"
                                className="agent-type-tag mcp"
                                key={`${i}-${tool}`}
                              >
                                {tool}
                              </Badge>
                            ))}
                        </div>
                      ) : (
                        <span className="agent-empty-dash">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {typeof server.probeLatencyMs === "number" ? (
                        formatMcpToolLatency(server.probeLatencyMs)
                      ) : (
                        <span className="agent-empty-dash">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`agent-status-tag ${server.status}`}
                      >
                        {t(server.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="agent-delete-action text-destructive hover:text-destructive hover:bg-destructive/10"
                          aria-label={t("deleteNamed", { name: server.name })}
                          disabled={remove.isPending}
                          onClick={() => {
                            if (!remove.isPending) setDeleting(server);
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="text-center py-8 text-muted-foreground"
                  >
                    {t(servers.isError ? "loadFailed" : "empty")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {deleting ? (
        <ConfirmDialog
          title="删除 MCP 工具？"
          destructive
          confirmLabel="删除工具"
          cancelLabel="取消"
          confirmDisabled={remove.isPending}
          onCancel={() => {
            if (!remove.isPending) setDeleting(null);
          }}
          onConfirm={() => remove.mutate(deleting)}
        >
          <p>
            确定删除 <strong>{deleting.name}</strong>？此操作不可撤销。
          </p>
        </ConfirmDialog>
      ) : null}
      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (create.isPending) return;
          setCreating(open);
        }}
      >
        <DialogContent className="agent-dialog max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("create")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-6 py-4 text-primary-cyan">
            <div className="flex items-center gap-4">
              <Label
                htmlFor="mcp-tool-name"
                className="flex items-center gap-1 w-24 flex-shrink-0"
              >
                <span className="text-red-500">*</span>
                {t("name")}
              </Label>
              <Input
                id="mcp-tool-name"
                name="mcp-tool-name"
                autoComplete="off"
                value={name}
                disabled={create.isPending}
                placeholder={t("namePlaceholder")}
                className="flex-1 h-10"
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-4">
              <Label
                htmlFor="mcp-tool-endpoint"
                className="flex items-center gap-1 w-24 flex-shrink-0"
              >
                <span className="text-red-500">*</span>
                {t("endpoint")}
              </Label>
              <Input
                id="mcp-tool-endpoint"
                name="mcp-tool-endpoint"
                autoComplete="off"
                value={endpoint}
                disabled={create.isPending}
                placeholder={t("endpointPlaceholder")}
                className="flex-1 h-10"
                onChange={(e) => setEndpoint(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-4">
              <Label htmlFor="mcp-tool-apikey" className="w-24 shrink-0">
                API Key
              </Label>
              <Input
                id="mcp-tool-apikey"
                name="mcp-tool-apikey"
                autoComplete="off"
                value={apiKey}
                disabled={create.isPending}
                placeholder={t("apiKeyPlaceholder")}
                className="flex-1 h-10"
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              className="btn-cancel"
              disabled={create.isPending}
              onClick={() => setCreating(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              className="btn-primary"
              disabled={create.isPending || !name.trim() || !endpoint.trim()}
              onClick={() => {
                const token = apiKey.trim();
                const input: McpToolInput = {
                  toolName: name.trim(),
                  endpoint: endpoint.trim(),
                };
                if (token) input.authKey = { gwToken: token };
                create.mutate(input);
              }}
            >
              {create.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : null}
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
