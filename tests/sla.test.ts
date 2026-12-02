import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorld, type World } from "../evals/harness";
import { dueAt, isOverdue, slaDue } from "../src/lib/rules";

// Anexo A: o prazo vale para a primeira resposta e para cada atualização.
describe("base do prazo: última atividade do chamado", () => {
  let w: World;
  beforeAll(async () => {
    w = await createWorld(true);
  });
  afterAll(() => w.cleanup());
  const row = async (id: string) =>
    (
      await w.db
        .select()
        .from(w.schema.tickets)
        .where(w.eq(w.schema.tickets.id, id))
    )[0]!;
  const DAY = 86400000;

  it("slaDue corre da atualização mais recente, ou da abertura se ninguém atualizou", () => {
    const created = new Date(2026, 9, 19, 9, 0).getTime(); // segunda 9h
    const updated = new Date(2026, 9, 21, 9, 0).getTime(); // quarta 9h
    expect(slaDue(created, created, "Alta")).toBe(
      dueAt(new Date(created), "Alta").getTime(),
    );
    expect(slaDue(created, updated, "Alta")).toBe(
      dueAt(new Date(updated), "Alta").getTime(),
    );
    expect(slaDue(created, updated, "Alta")).toBeGreaterThan(
      slaDue(created, created, "Alta"),
    );
  });
  it("todo chamado do seed tem o prazo calculado da última atividade, não da abertura", async () => {
    const rows = await w.db.select().from(w.schema.tickets);
    expect(rows.length).toBeGreaterThan(8);
    for (const t of rows)
      expect(t.dueAt, t.id).toBe(
        slaDue(t.createdAt, t.updatedAt, t.priority as "Alta"),
      );
  });
  it("atualizar reinicia o prazo a partir da atualização e tira o chamado do vencido", async () => {
    // Chamado aberto há 10 dias e sem atualização: vencido.
    const old = Date.now() - 10 * DAY;
    await w.db
      .update(w.schema.tickets)
      .set({ createdAt: old, updatedAt: old, dueAt: slaDue(old, old, "Média") })
      .where(w.eq(w.schema.tickets.id, "INC-20298"));
    const before = await row("INC-20298");
    expect(isOverdue(before.dueAt, before.status)).toBe(true);
    const after = await w.tickets.update(
      "u-ana",
      "INC-20298",
      "ainda sem acesso",
    );
    expect(after.dueAt).toBe(
      dueAt(new Date(after.updatedAt), "Média").getTime(),
    );
    expect(after.dueAt).toBeGreaterThan(Date.now());
    expect(isOverdue(after.dueAt, after.status)).toBe(false);
  });
  it("transferir para um analista NÃO reinicia o prazo (vencido continua vencido)", async () => {
    const t = await row("INC-20311");
    expect(isOverdue(t.dueAt, t.status)).toBe(true);
    await w.tickets.transfer("u-ana", "INC-20311");
    const moved = await row("INC-20311");
    expect(moved.dueAt).toBe(t.dueAt);
    expect(moved.updatedAt).toBe(t.updatedAt);
    expect(isOverdue(moved.dueAt, moved.status)).toBe(true);
  });
  it("reabrir reinicia o prazo a partir da reabertura", async () => {
    const reopened = await w.tickets.reopen("u-ana", "INC-20150");
    expect(reopened.dueAt).toBe(
      dueAt(new Date(reopened.updatedAt), "Média").getTime(),
    );
  });
  it("um chamado novo corre da abertura", async () => {
    const { ticket } = await w.tickets.create({
      ownerId: "u-ana",
      type: "INC",
      title: "Teste de prazo",
      description: "Problema: teste de prazo.",
      category: "Outros",
      impact: "pessoa",
      urgency: "hoje",
      key: "sla-key-1",
    });
    expect(ticket.priority).toBe("Alta");
    expect(ticket.dueAt).toBe(
      slaDue(ticket.createdAt, ticket.updatedAt, "Alta"),
    );
  });
});
