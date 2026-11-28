import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AdminFormRow, AdminFormSection } from "@/components/admin/admin-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { systemConfigQuery } from "@/features/config/queries";
import { m } from "@/paraglide/messages";
import { toast } from "@/lib/toast";
import { orpc, orpcClient } from "@/lib/orpc";

/**
 * AI 写作辅助的设置：OpenAI 兼容网关（EO AI 网关可用）的地址、模型与
 * 密钥。独立于「设置」共享表单：三个字段自成一段，保存即生效。
 */
export function AiStudio() {
  const queryClient = useQueryClient();
  const { data: snapshot, isLoading } = useQuery({
    ...systemConfigQuery,
    refetchOnMount: "always",
  });
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);

  const saved = snapshot?.config.ai;
  const baseUrlValue = baseUrl ?? saved?.baseUrl ?? "";
  const modelValue = model ?? saved?.model ?? "";
  const configured = snapshot?.secrets.aiKeyConfigured === true;

  const save = useMutation({
    mutationFn: () =>
      orpcClient.config.admin.update({
        section: "ai",
        expectedRevision: snapshot?.revisions.ai ?? 0,
        ai: {
          baseUrl: baseUrlValue.trim(),
          model: modelValue.trim(),
        },
        secrets: {
          apiKey: clearKey
            ? { action: "clear" }
            : apiKey
              ? { action: "replace", value: apiKey }
              : { action: "keep" },
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: orpc.config.admin.get.key(),
      });
      setApiKey("");
      setClearKey(false);
      setBaseUrl(null);
      setModel(null);
      toast.success(m.settings_toast_save_success());
    },
    onError: (error) => {
      const code =
        error && typeof error === "object" && "code" in error
          ? String(error.code)
          : "";
      toast.error(
        code === "CONFIG_CONFLICT"
          ? m.settings_config_conflict()
          : m.settings_toast_save_error(),
      );
    },
  });

  return (
    <div className="space-y-5 px-5 py-5">
      <AdminFormSection
        title={m.settings_ai_heading()}
        description={m.settings_ai_lead()}
      >
        <AdminFormRow
          label={m.settings_ai_base_url()}
          description={m.settings_ai_base_url_hint()}
        >
          <Input
            value={baseUrlValue}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={m.settings_ai_base_url_placeholder()}
          />
        </AdminFormRow>
        <AdminFormRow
          label={m.settings_ai_model()}
          description={m.settings_ai_model_hint()}
        >
          <Input
            value={modelValue}
            onChange={(e) => setModel(e.target.value)}
            disabled={isLoading}
          />
        </AdminFormRow>
        <AdminFormRow
          label={m.settings_ai_api_key()}
          description={
            clearKey
              ? m.settings_ai_key_clearing()
              : configured
                ? m.settings_ai_key_saved()
                : m.settings_ai_key_hint()
          }
        >
          <Input
            type="password"
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              if (e.target.value) setClearKey(false);
            }}
            disabled={isLoading}
            placeholder={
              configured ? m.settings_ai_key_saved() : m.settings_ai_api_key()
            }
          />
        </AdminFormRow>
        {configured && (
          <label className="flex items-center gap-2 text-sm text-(--fuwari-text-50)">
            <input
              type="checkbox"
              checked={clearKey}
              onChange={(e) => {
                setClearKey(e.target.checked);
                if (e.target.checked) setApiKey("");
              }}
            />
            {m.settings_ai_key_clear()}
          </label>
        )}
        <div className="flex justify-end">
          <Button
            onClick={() => save.mutate()}
            disabled={isLoading || save.isPending}
          >
            {m.settings_ai_save()}
          </Button>
        </div>
      </AdminFormSection>
    </div>
  );
}
