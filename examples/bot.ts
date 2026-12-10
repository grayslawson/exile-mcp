/**
 * Drop-in Grokbot / OpenAI / Discord / Matrix bot tool-calling adapter for exile-mcp.
 * Works identically with xAI (api.x.ai), OpenAI, OpenRouter, LiteLLM, or local vLLM.
 */
import { executeExileMcpTool, getOpenAiTools } from "exile-mcp/adapters";

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
}

export async function askPoE2Bot(userPrompt: string, apiKey = process.env.XAI_API_KEY ?? process.env.OPENAI_API_KEY): Promise<string> {
  const endpoint = process.env.LLM_BASE_URL ?? "https://api.x.ai/v1";
  const model = process.env.LLM_MODEL ?? "grok-3-fast";
  const messages: ChatMessage[] = [
    { role: "system", content: "You are a PoE2 1.0 assistant. Always call exile-mcp tools for crafting odds, PoB2 audits, regexes, and Trade2 links." },
    { role: "user", content: userPrompt },
  ];

  for (let turn = 0; turn < 5; turn++) {
    const res = await fetch(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, tools: getOpenAiTools(), tool_choice: "auto" }),
    });
    const data = (await res.json()) as { choices: Array<{ message: ChatMessage }> };
    const msg = data.choices[0]?.message;
    if (!msg) throw new Error("Empty model response");
    messages.push(msg);

    if (!msg.tool_calls?.length) return msg.content ?? "";

    for (const call of msg.tool_calls) {
      const args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
      const result = await executeExileMcpTool(call.function.name, args);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  throw new Error("Exceeded max tool-call turns");
}
