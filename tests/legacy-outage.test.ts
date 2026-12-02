import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorld, type World } from "../evals/harness";

// O sistema legado cai por alguns segundos no meio da conversa.
let w: World;
afterAll(() => {
  process.env.LEGACY_FAILURE_RATE = "0";
  w?.cleanup();
});
describe("legado fora do ar no meio do chat", () => {
  const ana = "u-ana";
  const outage = (on: boolean) =>
    (process.env.LEGACY_FAILURE_RATE = on ? "1" : "0");
  beforeAll(async () => {
    w = await createWorld(true);
    process.env.LEGACY_RETRIES = "1";
    process.env.LEGACY_BACKOFF_MS = "1";
  });
  const trace = (s: { messages: { trace: string | null }[] }) =>
    JSON.parse(s.messages.at(-1)!.trace!);

  it("segue sem checar duplicidade, avisa a pessoa e retoma a checagem depois", async () => {
    await w.reset();
    await w.db
      .update(w.schema.conversations)
      .set({ status: "closed" })
      .where(w.eq(w.schema.conversations.userId, ana));
    outage(true);
    const first = await w.chat(ana, {
      action: "send",
      text: "Abrir chamado: o monitor externo ficou sem imagem desde ontem. Só eu fui afetada.",
    });
    const body = first.messages.at(-1)!.body;
    // A conversa não quebra: a próxima pergunta vem, com o aviso do legado.
    expect(trace(first).intent).toBe("clarify");
    expect(body).toMatch(/urgência/);
    expect(body).toMatch(/sistema de chamados está instável/);
    expect(body).toMatch(/nada é criado sem a sua confirmação/);
    expect(trace(first).errors?.[0]).toMatch(/indisponível/);
    expect(trace(first).facts.checked).toBe(false);
    // O legado volta: a checagem é refeita e o fluxo termina no rascunho.
    outage(false);
    await w.chat(ana, { action: "send", text: "Posso esperar" });
    await w.chat(ana, { action: "send", text: "Windows 11" });
    const draft = await w.chat(ana, { action: "send", text: "Ainda não" });
    expect(trace(draft).draft.action).toBe("create");
    expect(trace(draft).facts.checked).toBe(true);
    expect(draft.messages.at(-1)!.body).not.toMatch(/instável/);
  });

  it("se cair na hora de confirmar, preserva o rascunho e não cria nada; ao voltar, cria uma vez", async () => {
    const before = (await w.db.select().from(w.schema.tickets)).length;
    outage(true);
    const failed = await w.chat(ana, { action: "confirm" });
    expect(failed.messages.at(-1)!.body).toMatch(
      /temporariamente indisponível/,
    );
    expect(failed.conversation.draft).toBeTruthy();
    expect((await w.db.select().from(w.schema.tickets)).length).toBe(before);
    outage(false);
    const ok = await w.chat(ana, { action: "confirm" });
    expect(ok.messages.at(-1)!.body).toMatch(/Chamado INC-\d+ criado/);
    expect((await w.db.select().from(w.schema.tickets)).length).toBe(
      before + 1,
    );
  });
});

describe("contrato HTTP do legado", () => {
  it("recusa chamadas sem o token de serviço e traduz erros de negócio em 422", async () => {
    const { inProcess } = await import("../evals/inproc");
    const bare = await inProcess("http://x/api/legacy/tickets?ownerId=u-ana", {
      headers: {},
    });
    expect(bare.status).toBe(401);
    const { serviceToken } = await import("../src/lib/legacy-http");
    const hdr = { "x-service-token": serviceToken() };
    const biz = await inProcess("http://x/api/legacy/tickets/INC-NAO-EXISTE", {
      method: "PATCH",
      headers: { ...hdr, "content-type": "application/json" },
      body: JSON.stringify({ ownerId: "u-ana", action: "update", note: "x" }),
    });
    expect(biz.status).toBe(422);
  });
  it("repetir a mesma atualização (mesma chave) não repete o efeito", async () => {
    const { inProcess } = await import("../evals/inproc");
    const { serviceToken } = await import("../src/lib/legacy-http");
    const call = () =>
      inProcess("http://x/api/legacy/tickets/INC-20298", {
        method: "PATCH",
        headers: {
          "x-service-token": serviceToken(),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ownerId: "u-ana",
          action: "update",
          note: "nota única",
          opKey: "retry-key-1",
        }),
      });
    const a = (await (await call()).json()) as { description: string };
    const b = (await (await call()).json()) as { description: string };
    expect(a.description.match(/nota única/g)).toHaveLength(1);
    expect(b.description).toBe(a.description);
  });
});
