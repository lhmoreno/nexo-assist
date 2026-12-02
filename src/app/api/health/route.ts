import { NextResponse } from "next/server";

// Verificação de configuração sem expor segredos: diz o modo (LLM ou demo), se há
// chave configurada (só sim/não), o modelo e os tetos de uso ativos.
export function GET() {
  const demo = process.env.DEMO_MODE === "true";
  return NextResponse.json(
    {
      mode: demo ? "demo" : "llm",
      demoMode: demo,
      llmConfigured: !!process.env.OPENAI_API_KEY,
      model: process.env.MASTRA_MODEL || "openai/gpt-6-luna",
      limits: {
        perUserPerDay: Number(process.env.DAILY_MESSAGE_LIMIT || 100),
        globalPerDay: Number(process.env.GLOBAL_DAILY_MESSAGE_LIMIT || 1000),
        perSession: 30,
      },
      legacyTokenConfigured: !!process.env.LEGACY_SERVICE_TOKEN,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
