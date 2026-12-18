import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { fetchGatewayConfig, saveGatewayConfig } from "@/api/agentApi";
import { useTranslations } from "@/lib/i18n";

export function useGatewayDomain(hasRegisteredAgents: boolean) {
  const t = useTranslations("gatewayDomain");
  const client = useQueryClient();
  const [domain, setDomain] = useState("");
  const [savedDomain, setSavedDomain] = useState("");
  const [isSavingDomain, setIsSavingDomain] = useState(false);
  const [isEditingDomain, setIsEditingDomain] = useState(false);
  const [isLoadingDomain, setIsLoadingDomain] = useState(true);

  const loadGatewayConfig = useCallback(async () => {
    setIsLoadingDomain(true);
    try {
      const data = await client.fetchQuery({
        queryKey: ["gateway-domain-config"],
        queryFn: fetchGatewayConfig,
        staleTime: 0,
        retry: false,
      });
      const nextDomain = data.gw_domain || "";
      setDomain(nextDomain);
      setSavedDomain(nextDomain);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setIsLoadingDomain(false);
    }
  }, [client, t]);

  useEffect(() => {
    void loadGatewayConfig();
  }, [loadGatewayConfig]);

  useEffect(() => {
    if (!hasRegisteredAgents || !isEditingDomain) return;
    setIsEditingDomain(false);
    setDomain(savedDomain);
  }, [hasRegisteredAgents, isEditingDomain, savedDomain]);

  const handleSaveDomainConfig = async () => {
    if (hasRegisteredAgents) {
      toast.error(t("locked"));
      setIsEditingDomain(false);
      return;
    }
    if (!domain.trim()) {
      toast.error(t("required"));
      return;
    }
    const domainRegex = /^[a-zA-Z0-9-]*$/;
    if (domain && !domainRegex.test(domain)) {
      toast.error(t("invalidDomain"));
      return;
    }

    setIsSavingDomain(true);
    try {
      await saveGatewayConfig({
        gw_domain: domain || "",
      });
      toast.success(t("saved"));
      setIsEditingDomain(false);
      await loadGatewayConfig();
    } catch (error) {
      toast.error(
        error instanceof TypeError
          ? t("saveFailed")
          : error instanceof Error
            ? error.message
            : t("saveFailed"),
      );
    } finally {
      setIsSavingDomain(false);
    }
  };

  return {
    domain,
    setDomain,
    savedDomain,
    isSavingDomain,
    isEditingDomain,
    setIsEditingDomain,
    isLoadingDomain,
    loadGatewayConfig,
    handleSaveDomainConfig,
    domainConfigured: !isLoadingDomain && Boolean(savedDomain.trim()),
  };
}
