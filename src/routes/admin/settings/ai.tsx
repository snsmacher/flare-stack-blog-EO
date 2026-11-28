import { createFileRoute } from "@tanstack/react-router";
import { AiStudio } from "@/features/config/components/admin/ai-studio";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/admin/settings/ai")({
  ssr: false,
  loader: () => ({ title: m.settings_nav_ai() }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title }],
  }),
  component: AiStudio,
});
