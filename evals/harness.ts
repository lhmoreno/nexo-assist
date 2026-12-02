import fs from "node:fs";
import { randomUUID } from "node:crypto";

export type Reply = {
  body: string;
  trace: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  status: "agent" | "waiting" | "analyst" | "closed";
  draft: Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  messages: { sender: string; body: string; trace: string | null }[];
};
export type Matcher =
  string | number | boolean | RegExp | ((v: unknown) => boolean);
export type Check = {
  intent?: string;
  /** Todos devem aparecer no texto da resposta. */
  says?: (string | RegExp)[];
  /** Nenhum pode aparecer. */
  never?: (string | RegExp)[];
  quick?: string[];
  noQuick?: boolean;
  status?: Reply["status"];
  /** Campos esperados no rascunho (ou null se não deve haver rascunho). */
  draft?: Record<string, Matcher> | null;
  /** Ferramentas que não podem ter sido chamadas neste turno. */
  noTools?: string[];
  tools?: string[];
  /** Máximo de chamadas ao modelo neste turno (só vale com LLM). */
  maxLlmCalls?: number;
  custom?: (r: Reply, w: World) => void | Promise<void>;
};
/** Custo acumulado das chamadas ao modelo durante a execução. */
export const stats = {
  turns: 0,
  llmTurns: 0,
  calls: 0,
  tokens: 0,
  input: 0,
  output: 0,
  ms: 0,
};
export type Step = {
  say?: string;
  action?: "confirm" | "cancel" | "edit" | "transfer" | { select: string };
  expect: Check;
};
export type Scenario = {
  id: string;
  title: string;
  /** Usuário do seed (padrão: Ana). */
  user?: string;
  /** Roda só com LLM real (a classificação do modo demo não cobre o caso). */
  llmOnly?: boolean;
  setup?: (w: World) => Promise<void>;
  steps: Step[];
};
export type World = {
  reset: () => Promise<void>;
  db: typeof import("../src/lib/db").db;
  schema: typeof import("../src/lib/schema");
  tickets: typeof import("../src/lib/ticket-client").ticketService;
  chat: typeof import("../src/lib/conversation").handleChat;
  eq: typeof import("drizzle-orm").eq;
  demo: boolean;
  dbFile: string;
  cleanup: () => void;
};

/** Banco isolado e já com os dados de exemplo (Anexo B). */
export async function createWorld(demo: boolean): Promise<World> {
  const dbFile = `./data/eval-${randomUUID()}.sqlite`;
  process.env.DATABASE_URL = dbFile;
  process.env.DEMO_MODE = demo ? "true" : "false";
  process.env.LEGACY_FAILURE_RATE = "0";
  process.env.LEGACY_DELAY_MS = "0";
  process.env.LEGACY_BACKOFF_MS = "5";
  process.env.DAILY_MESSAGE_LIMIT = "100000";
  process.env.GLOBAL_DAILY_MESSAGE_LIMIT = "100000";
  const { db } = await import("../src/lib/db");
  const schema = await import("../src/lib/schema");
  const { seedDatabase } = await import("../src/lib/seed-data");
  await seedDatabase();
  const { eq } = await import("drizzle-orm");
  const client = await import("../src/lib/ticket-client");
  client.setLegacyTransport((await import("./inproc")).inProcess);
  const reset = async () => {
    // Estado limpo e idêntico ao seed para cada cenário.
    for (const t of [
      schema.messages,
      schema.ticketOperations,
      schema.tickets,
      schema.conversations,
    ])
      await db.delete(t);
    await seedDatabase();
  };
  return {
    reset,
    db,
    schema,
    eq,
    demo,
    dbFile,
    tickets: (await import("../src/lib/ticket-client")).ticketService,
    chat: (await import("../src/lib/conversation")).handleChat,
    cleanup: () => {
      for (const ext of ["", "-wal", "-shm"])
        try {
          fs.unlinkSync(dbFile + ext);
        } catch {}
    },
  };
}

const USERS: Record<string, string> = {
  ana: "u-ana",
  bruno: "u-bruno",
  carla: "u-carla",
  diego: "u-diego",
  elisa: "u-elisa",
  fabio: "u-fabio",
  gabi: "u-gabi",
};
const has = (text: string, p: string | RegExp) =>
  typeof p === "string" ? text.includes(p) : p.test(text);

/** Roda um cenário e devolve as falhas (vazio = passou). */
export async function runScenario(
  w: World,
  sc: Scenario,
  userKey = sc.user ?? "ana",
): Promise<string[]> {
  const userId = USERS[userKey] ?? userKey;
  const fails: string[] = [];
  // Cada cenário começa de uma conversa nova do usuário.
  await w.db
    .update(w.schema.conversations)
    .set({ status: "closed" })
    .where(w.eq(w.schema.conversations.userId, userId));
  await sc.setup?.(w);
  for (const [i, step] of sc.steps.entries()) {
    const label = `passo ${i + 1}${step.say ? ` («${step.say}»)` : step.action ? ` (${typeof step.action === "string" ? step.action : "select"})` : ""}`;
    let state;
    try {
      state = await w.chat(
        userId,
        step.say !== undefined
          ? { action: "send", text: step.say }
          : typeof step.action === "object"
            ? { action: "select", ticketId: step.action.select }
            : { action: step.action! },
      );
    } catch (e) {
      fails.push(`${label}: erro inesperado: ${(e as Error).message}`);
      return fails;
    }
    const last = state.messages.at(-1)!;
    const trace = last.trace ? JSON.parse(last.trace) : {};
    const reply: Reply = {
      body: last.body,
      trace,
      status: state.conversation.status,
      draft: trace.draft ?? null,
      messages: state.messages,
    };
    stats.turns++;
    stats.ms += trace.executionMs ?? 0;
    if (trace.llm) {
      stats.llmTurns++;
      stats.calls += trace.llm.calls;
      stats.tokens += trace.llm.totalTokens;
      stats.input += trace.llm.inputTokens;
      stats.output += trace.llm.outputTokens;
    }
    const e = step.expect;
    const bad = (m: string) =>
      fails.push(
        `${label}: ${m}\n      resposta: ${JSON.stringify(reply.body).slice(0, 220)}`,
      );
    if (e.intent && trace.intent !== e.intent)
      bad(`intenção ${trace.intent}, esperava ${e.intent}`);
    for (const p of e.says ?? []) if (!has(reply.body, p)) bad(`faltou «${p}»`);
    for (const p of e.never ?? [])
      if (has(reply.body, p)) bad(`não devia conter «${p}»`);
    if (e.quick)
      for (const q of e.quick)
        if (!(trace.quick ?? []).includes(q)) bad(`faltou opção rápida «${q}»`);
    if (e.noQuick && trace.quick?.length)
      bad("não devia oferecer opções rápidas");
    if (e.status && reply.status !== e.status)
      bad(`status ${reply.status}, esperava ${e.status}`);
    if (e.draft === null && reply.draft) bad("não devia haver rascunho");
    if (e.draft)
      for (const [k, v] of Object.entries(e.draft)) {
        const got = reply.draft?.[k];
        const ok =
          v instanceof RegExp
            ? v.test(String(got))
            : typeof v === "function"
              ? v(got)
              : got === v;
        if (!ok)
          bad(`rascunho.${k} = ${JSON.stringify(got)}, esperava ${String(v)}`);
      }
    for (const t of e.noTools ?? [])
      if ((trace.tools ?? []).includes(t)) bad(`não devia chamar ${t}`);
    for (const t of e.tools ?? [])
      if (!(trace.tools ?? []).includes(t)) bad(`devia chamar ${t}`);
    if (e.maxLlmCalls !== undefined && (trace.llm?.calls ?? 0) > e.maxLlmCalls)
      bad(`${trace.llm?.calls} chamadas ao modelo (máx. ${e.maxLlmCalls})`);
    try {
      await e.custom?.(reply, w);
    } catch (err) {
      bad(`verificação extra falhou: ${(err as Error).message}`);
    }
    if (fails.length) return fails;
  }
  return fails;
}
