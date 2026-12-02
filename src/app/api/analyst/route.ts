import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { noStore, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { conversations, messages, tickets, users } from "@/lib/schema";
import { addMessage } from "@/lib/conversation";
import { touchAnalyst } from "@/lib/metrics";
import { analystTeams } from "@/lib/teams";
const action = z.object({
  conversationId: z.string(),
  action: z.enum(["assume", "reply", "return", "close"]),
  text: z.string().max(2000).optional(),
});
const parseTrace = (raw: string | null): Record<string, unknown> => {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};
export async function GET(req: Request) {
  try {
    const analyst = await requireUser("analyst");
    await touchAnalyst(analyst.id);
    const id = new URL(req.url).searchParams.get("id");
    // Uma consulta por tabela, não uma por conversa.
    const [convs, people, all] = await Promise.all([
      db.select().from(conversations).orderBy(desc(conversations.updatedAt)),
      db.select().from(users),
      db.select().from(messages).orderBy(messages.createdAt),
    ]);
    const nameOf = new Map(people.map((u) => [u.id, u.name]));
    const byConv = new Map<string, typeof all>();
    for (const m of all) {
      const list = byConv.get(m.conversationId) ?? [];
      list.push(m);
      byConv.set(m.conversationId, list);
    }
    const list = convs.map((c) => {
      const msgs = byConv.get(c.id) ?? [];
      const visible = msgs.filter(
        (m) => parseTrace(m.trace).kind !== "handoff",
      );
      const last = visible.at(-1);
      const handoff = [...msgs]
        .reverse()
        .map((m) => parseTrace(m.trace))
        .find((t) => t.kind === "handoff");
      // Mensagens do funcionário sem resposta humana ainda.
      const answeredAt = Math.max(
        0,
        ...msgs
          .filter(
            (m) =>
              m.sender === "analyst" ||
              (m.sender === "system" && m.body.includes("assumiu")),
          )
          .map((m) => m.createdAt),
      );
      const unread =
        c.status === "waiting" || c.status === "analyst"
          ? msgs.filter(
              (m) => m.sender === "employee" && m.createdAt > answeredAt,
            ).length
          : 0;
      return {
        ...c,
        employee: nameOf.get(c.userId) || "Funcionário",
        preview: last
          ? `${last.sender === "agent" ? "Nexo: " : ""}${last.body}`
          : "Conversa iniciada",
        lastSender: last?.sender ?? null,
        unread,
        handoff: handoff
          ? {
              reason: handoff.reason ?? null,
              ticketId: handoff.ticketId ?? null,
              dueAt: handoff.dueAt ?? null,
              confidence: handoff.confidence ?? null,
              queue: handoff.queue ?? null,
            }
          : null,
        // Recente = mexeu na conversa nos últimos 15 minutos (aproximação de "online").
        online: c.status !== "closed" && Date.now() - c.updatedAt < 15 * 60000,
      };
    });
    if (!id)
      return NextResponse.json(
        {
          conversations: list,
          viewer: analyst.id,
          team: analystTeams[analyst.id] ?? null,
        },
        noStore,
      );
    const c = list.find((x) => x.id === id);
    if (!c)
      return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
    return NextResponse.json(
      {
        viewer: analyst.id,
        team: analystTeams[analyst.id] ?? null,
        conversations: list,
        conversation: c,
        // O nome de quem escreveu vai junto: funcionário, agente ou analista com a equipe.
        messages: (byConv.get(id) ?? []).map((m) => {
          const t = parseTrace(m.trace);
          const who =
            m.sender === "employee"
              ? c.employee
              : m.sender === "analyst"
                ? nameOf.get(String(t.analystId ?? c.analystId ?? ""))
                : undefined;
          return {
            ...m,
            senderName: who,
            badge:
              m.sender === "analyst"
                ? (analystTeams[String(t.analystId ?? c.analystId ?? "")] ??
                  "Suporte")
                : m.sender === "agent"
                  ? "IA"
                  : undefined,
          };
        }),
        tickets: await db
          .select()
          .from(tickets)
          .where(eq(tickets.ownerId, c.userId))
          .all(),
      },
      noStore,
    );
  } catch {
    return NextResponse.json(
      { error: "Acesso não autorizado." },
      { status: 401, ...noStore },
    );
  }
}
export async function POST(req: Request) {
  try {
    const u = await requireUser("analyst"),
      v = action.parse(await req.json());
    const c = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, v.conversationId))
      .get();
    if (!c) throw new Error("Conversa não encontrada.");
    if (v.action === "assume") {
      if (c.status !== "waiting")
        throw new Error("Conversa não está aguardando.");
      await db
        .update(conversations)
        .set({ status: "analyst", analystId: u.id, updatedAt: Date.now() })
        .where(eq(conversations.id, c.id))
        .run();
      await addMessage(c.id, "system", `${u.name} assumiu · agent pausado`, {
        kind: "assumed",
        analystId: u.id,
      });
    } else {
      if (c.status !== "analyst" || c.analystId !== u.id)
        throw new Error("Assuma a conversa para continuar.");
      if (v.action === "reply") {
        if (!v.text?.trim()) throw new Error("Resposta vazia.");
        await addMessage(c.id, "analyst", v.text.trim(), { analystId: u.id });
        await db
          .update(conversations)
          .set({ updatedAt: Date.now() })
          .where(eq(conversations.id, c.id))
          .run();
      } else {
        await db
          .update(conversations)
          .set({
            status: v.action === "return" ? "agent" : "closed",
            analystId: null,
            updatedAt: Date.now(),
          })
          .where(
            and(eq(conversations.id, c.id), eq(conversations.analystId, u.id)),
          )
          .run();
        await addMessage(
          c.id,
          "system",
          v.action === "return"
            ? "Atendimento devolvido ao agente."
            : "Atendimento encerrado.",
        );
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Erro." },
      { status: 400 },
    );
  }
}
