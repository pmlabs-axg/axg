import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import type { useGatewayDomain } from "@/useGatewayDomain";

export function GatewayDomainConfig({
  config,
  hasRegisteredAgents,
}: {
  config: ReturnType<typeof useGatewayDomain>;
  hasRegisteredAgents: boolean;
}) {
  const t = useTranslations("gatewayDomain");
  const {
    domain,
    setDomain,
    isEditingDomain,
    setIsEditingDomain,
    isSavingDomain,
    isLoadingDomain,
    loadGatewayConfig,
    handleSaveDomainConfig,
  } = config;
  return (
    <Card
      className="agent-management-config mb-5"
      style={{
        height: "107px",
        opacity: 1,
        borderWidth: "1px",
        background: "#0C80C11A",
        border: "1px solid #265CA9",
        backdropFilter: "blur(8px)",
      }}
    >
      <CardContent className="h-full p-4">
        <div className="flex items-center justify-between gap-6 h-full">
          <div className="agent-config-field flex-1">
            <div className="flex items-center gap-3">
              <Label
                htmlFor="domain-input"
                className="text-sm font-medium whitespace-nowrap"
                style={{
                  fontFamily: "PingFang SC",
                  fontWeight: 400,
                  fontSize: "14px",
                  lineHeight: "100%",
                  letterSpacing: "0%",
                  textAlign: "right",
                  color: "#00C5FF",
                  background: "transparent",
                }}
              >
                Domain
              </Label>
              <div className="flex-1">
                <Input
                  id="domain-input"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder={t("domainPlaceholder")}
                  disabled={!isEditingDomain || isSavingDomain}
                  style={{
                    width: "400px",
                    height: "32px",
                    borderRadius: "2px",
                    borderWidth: "1px",
                    background: isEditingDomain ? "#09263B1A" : "#09263B0D",
                    border: "1px solid #4EB2FD4D",
                    cursor: isEditingDomain ? "text" : "not-allowed",
                  }}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground mt-1.5 ml-[52px]">
              {t("domainExample")}
            </p>
          </div>

          <div className="agent-config-actions flex items-center gap-3 shrink-0">
            {!isEditingDomain ? (
              <span title={hasRegisteredAgents ? t("locked") : undefined}>
                <Button
                  onClick={() => setIsEditingDomain(true)}
                  disabled={hasRegisteredAgents || isLoadingDomain}
                  className="btn-cancel"
                  style={{ width: "60px", minWidth: "60px", fontSize: "14px" }}
                >
                  {t("edit")}
                </Button>
              </span>
            ) : (
              <>
                <Button
                  onClick={() => {
                    setIsEditingDomain(false);
                    loadGatewayConfig();
                  }}
                  className="btn-cancel"
                  style={{ width: "60px", minWidth: "60px", fontSize: "14px" }}
                >
                  {t("cancel")}
                </Button>
                <Button
                  onClick={handleSaveDomainConfig}
                  disabled={isSavingDomain || isLoadingDomain}
                  className="btn-primary"
                  style={{ width: "60px", minWidth: "60px", fontSize: "14px" }}
                >
                  {isSavingDomain ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    t("save")
                  )}
                </Button>
              </>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
