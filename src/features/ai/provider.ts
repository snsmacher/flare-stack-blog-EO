/**
 * OpenAI 兼容网关的摘要生成客户端。
 *
 * 站点配置的 `ai` 节（baseUrl / apiKey / model，见 config.schema）只在
 * 服务端读取；baseUrl 留空时落到内置的 EO AI 网关。协议即
 * chat/completions：任何 OpenAI 兼容服务（EO AI 网关、DeepSeek 等）都可
 * 作 Provider。
 */

export type AiSettings = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export const DEFAULT_AI_BASE_URL = "https://ai-gateway.edgeone.link/v1";

const SUMMARY_MAX_TOKENS = 400;
const SUMMARY_MAX_CHARS = 500;
const REQUEST_TIMEOUT_MS = 30_000;

export class AiProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiProviderError";
  }
}

export function aiEndpoint(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}/chat/completions`;
}

export function buildSummaryMessages(input: {
  title: string;
  text: string;
}): Array<{ role: "system" | "user"; content: string }> {
  return [
    {
      role: "system",
      content:
        "你是博客文章的编辑。根据给出的文章标题与正文，写一段不超过 200 字的摘要：概括核心内容与观点，语言与正文一致，不重复标题原句，不使用列表、标题或引号，直接输出摘要正文本身。",
    },
    {
      role: "user",
      content: `标题：${input.title}\n\n正文：\n${input.text}`,
    },
  ];
}

export async function generateSummary(
  settings: AiSettings,
  input: { title: string; text: string },
): Promise<string> {
  const response = await fetch(aiEndpoint(settings.baseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify({
      model: settings.model,
      messages: buildSummaryMessages(input),
      temperature: 0.3,
      max_tokens: SUMMARY_MAX_TOKENS,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new AiProviderError(`AI gateway answered ${response.status}`);
  }
  return parseSummary(await response.json());
}

/** 解析 chat/completions 响应：取首个 choice 的文本，超长截断。 */
export function parseSummary(data: unknown): string {
  const content = (
    data as {
      choices?: Array<{ message?: { content?: unknown } }>;
    }
  )?.choices?.[0]?.message?.content;
  const summary = typeof content === "string" ? content.trim() : "";
  if (!summary) {
    throw new AiProviderError("AI gateway returned no content");
  }
  return summary.slice(0, SUMMARY_MAX_CHARS);
}
