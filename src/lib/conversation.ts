import { and, count, desc, eq, gt, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { conversations, messages, tickets, users } from "./schema";
import {
  decide,
  loadArticles,
  TurnCache,
  type DecideContext,
  type Decision,
  type LlmUsage,
} from "./agent";
import {
  commitmentNote,
  buildDescription,
  cleanTitle,
  formatClock,
  formatDue,
  impactLabel,
} from "./intake";
import {
  canReopen,
  dueAt,
  duplicateOf,
  handoffDueAt,
  humanElapsed,
  isOpenStatus,
  isOverdue,
  normalize,
  priorityFor,
  reopenCandidate,
  type Impact,
  type Urgency,
} from "./rules";
import {
  answerFor,
  emptyFacts,
  factsFrom,
  mergeFacts,
  nextQuestion,
  triedAction,
  type Facts,
  type QuestionKind,
} from "./facts";
import { ticketService } from "./ticket-client";
import { say } from "./progress";
import { queueLabel, routeQueue } from "./teams";
import {
  articleCondition,
  chooseArticle,
  type Candidate,
  type Choice,
} from "./knowledge";
type Draft = {
  action: "create" | "update" | "reopen";
  type?: "INC" | "REQ";
  title?: string;
  description?: string;
  category?: string;
  impact?: Impact;
  urgency?: Urgency;
  ticketId?: string;
  problem?: string;
  tried?: string[];
  /** Calculados no backend, para o card mostrar sempre Prioridade e Prazo. */
  priority?: string;
  dueAt?: number;
};
type Pending =
  | {
      kind: QuestionKind;
      flow: "create" | "knowledge";
      action?: string;
      /** Artigo já aceito que aguarda a resposta (ex.: o SO). */
      articleId?: string;
    }
  | { kind: "addinfo"; ticketId: string }
  | null;
type Ticket = typeof tickets.$inferSelect;
/** Textos de opções rápidas: nunca fazem parte do relato do problema. */
const QUICK =
  /^(Confirmar|Cancelar|Editar|Selecionar\s|Falar com (um )?analista$|Adicionar informa|Não, obrigado|Isso resolveu|Não resolveu|Atualizar o |Reabrir o |Abrir chamado$|Sim\b|Ainda não|Não sei|Só eu|Minha equipe|Toda a empresa|Windows|Não consigo trabalhar|Preciso resolver hoje|Posso esperar)/i;
const parse = (raw: string | null): Record<string, unknown> => {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};
export const isHandoff = (raw: string | null) => parse(raw).kind === "handoff";
/** Relógio estritamente crescente: duas mensagens nunca empatam e a ordem do chat é estável. */
let lastStamp = 0;
const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));
export async function addMessage(
  conversationId: string,
  sender: "employee" | "agent" | "analyst" | "system",
  body: string,
  trace?: object,
) {
  await db.insert(messages).values({
    id: randomUUID(),
    conversationId,
    sender,
    body,
    trace: trace ? JSON.stringify(trace) : null,
    createdAt: stamp(),
  });
}
export async function getConversation(userId: string) {
  let [c] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(1);
  if (!c || c.status === "closed") {
    const now = Date.now();
    c = {
      id: randomUUID(),
      userId,
      status: "agent",
      analystId: null,
      draft: null,
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(conversations).values(c);
  }
  return c;
}
export async function conversationState(userId: string) {
  const c = await getConversation(userId);
  return {
    conversation: c,
    // O resumo da transferência é só para o console do analista.
    messages: (
      await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, c.id))
        .orderBy(messages.createdAt)
    ).filter((m) => !isHandoff(m.trace)),
    tickets: await db.select().from(tickets).where(eq(tickets.ownerId, userId)),
  };
}
async function saveDraft(id: string, draft: Draft | null) {
  await db
    .update(conversations)
    .set({ draft: draft ? JSON.stringify(draft) : null, updatedAt: Date.now() })
    .where(eq(conversations.id, id));
}
/**
 * Teto de uso para proteger a chave do modelo contra abuso e custo inesperado,
 * independente do limite de 30 mensagens por sessão (que "Nova conversa" zera).
 */
async function enforceDailyLimits(userId: string) {
  const perUser = Number(process.env.DAILY_MESSAGE_LIMIT || 100),
    global = Number(process.env.GLOBAL_DAILY_MESSAGE_LIMIT || 1000),
    since = Date.now() - 86_400_000;
  const [{ total }] = await db
    .select({ total: count() })
    .from(messages)
    .where(and(eq(messages.sender, "employee"), gt(messages.createdAt, since)));
  if (total >= global)
    throw new Error(
      "O serviço atingiu o limite diário de uso desta demonstração. Tente novamente amanhã.",
    );
  const [{ mine }] = await db
    .select({ mine: count() })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(conversations.userId, userId),
        eq(messages.sender, "employee"),
        gt(messages.createdAt, since),
      ),
    );
  if (mine >= perUser)
    throw new Error(
      `Você atingiu o limite de ${perUser} mensagens por dia. Tente novamente amanhã.`,
    );
}
const OVERDUE_OPTIONS = [
  "Falar com um analista",
  "Adicionar informação",
  "Não, obrigado",
];
const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
const when = (n: number) => (n === 1 ? "chamado" : "chamados");

/** Anexo A: avisa que venceu, há quanto tempo, e oferece o próximo passo. */
function overdueNotice(t: Ticket, now = Date.now()) {
  return `O ${t.id} está vencido: o prazo era ${formatDue(t.dueAt)}, há ${humanElapsed(now - t.dueAt)}. Está sem atualização há ${humanElapsed(now - t.updatedAt)}, acima do prazo para prioridade ${t.priority.toLowerCase()}.`;
}
const stripPrefix = (text: string) =>
  text
    .replace(
      /^\s*(?:atualizar|complementar|acrescentar(?: ao)?)\s+(?:o\s+)?(?:chamado\s+)?(?:(?:INC|REQ)-\d+)?\s*[:\-–]?\s*/i,
      "",
    )
    .trim();

async function lastAgentTrace(conversationId: string) {
  const rows = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.sender, "agent"),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return parse(rows[0]?.trace ?? null);
}
async function transfer(
  id: string,
  reason: string,
  o: { facts?: Facts; ticket?: Ticket; confidence?: number } = {},
) {
  say("Preparando o resumo para o analista…");
  const [owner] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, id));
  const ownerId = owner?.userId;
  const [person] = ownerId
    ? await db.select().from(users).where(eq(users.id, ownerId))
    : [];
  const f = o.facts ?? factsFrom((await lastAgentTrace(id)).facts);
  const asc = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(messages.createdAt);
  const mentioned = asc
    .filter((m) => m.sender === "employee")
    .flatMap((m) => m.body.match(/(?:INC|REQ)-\d+/gi) ?? [])
    .at(-1)
    ?.toUpperCase();
  const wanted = o.ticket?.id ?? f.ticketId ?? mentioned;
  const t =
    o.ticket ??
    (wanted && ownerId
      ? (
          await db
            .select()
            .from(tickets)
            .where(and(eq(tickets.id, wanted), eq(tickets.ownerId, ownerId)))
        )[0]
      : undefined);
  const field = (name: string) =>
    t?.description.match(new RegExp(`^${name}: (.+?)\\.?$`, "m"))?.[1];
  const problem =
    f.problem ||
    (t ? field("Problema") || field("Pedido") || t.title : undefined) ||
    undefined;
  const tried = f.tried.length
    ? f.tried.join("; ")
    : t
      ? field("Já tentou")
      : undefined;
  const os =
    f.os && f.os !== "desconhecido" ? f.os : field("Sistema operacional");
  const affected =
    f.affected && f.affected !== "desconhecido"
      ? impactLabel[f.affected]
      : undefined;
  const priority =
    t?.priority ??
    (f.affected && f.affected !== "desconhecido" && f.urgency
      ? priorityFor(f.affected, f.urgency, f.type ?? "INC")
      : f.affected === "empresa" || f.affected === "equipe"
        ? "Crítica"
        : null);
  const due = handoffDueAt(priority).getTime();
  const previousTransfers = asc.filter(
    (m) => m.sender === "system" && parse(m.trace).kind === "handoff",
  ).length;
  const { queue, why } = routeQueue({
    priority,
    overdue: !!t && isOverdue(t.dueAt, t.status),
    previousTransfers,
    confidence: o.confidence,
  });
  const who = person?.name ?? "O funcionário";
  const group =
    f.affected === "empresa"
      ? "toda a empresa"
      : f.affected === "equipe"
        ? "a equipe"
        : null;
  // Uma frase com o contexto da transferência; os detalhes ficam nos campos abaixo.
  const narrative =
    priority === "Crítica"
      ? `${who} abriu um chamado crítico${group ? `: a queda afeta ${group}` : ""}.`
      : t && isOverdue(t.dueAt, t.status)
        ? `${who} quer notícias do ${t.id}, vencido há ${humanElapsed(Date.now() - t.dueAt)}.`
        : o.confidence != null && o.confidence < 0.55
          ? `${who} fez um pedido que o agente não conseguiu classificar com segurança.`
          : `${who} pediu para falar com um analista${t ? ` sobre o ${t.id}` : ""}.`;
  const line = (label: string, text?: string | null) =>
    text ? `${label}: ${text}` : null;
  const text = [
    "Resumo para o analista",
    line("Resumo", narrative),
    line("Fila", `${queueLabel[queue]} · ${why}`),
    line("Motivo da transferência", reason),
    t
      ? `Chamado: ${t.id} · ${t.title} (${t.status}, prazo ${formatDue(t.dueAt)})`
      : "Chamado: nenhum associado a esta conversa",
    line(
      "Problema",
      problem || "o funcionário ainda não descreveu um problema",
    ),
    line("Prioridade", priority),
    line("Afetados", affected),
    line("Sistema operacional", os),
    line("Já tentado", tried && !/nada informado/i.test(tried) ? tried : null),
    line("Contato com o funcionário até", formatClock(due)),
  ]
    .filter(Boolean)
    .join("\n");
  await addMessage(id, "system", text, {
    kind: "handoff",
    reason,
    queue,
    queueWhy: why,
    ticketId: t?.id ?? null,
    priority,
    confidence: o.confidence ?? null,
    dueAt: due,
  });
  await db
    .update(conversations)
    .set({ status: "waiting", draft: null, updatedAt: Date.now() })
    .where(eq(conversations.id, id));
  return `Encaminhei sua conversa para o ${queueLabel[queue]}. Motivo: ${reason}. Um analista fala com você até ${formatClock(due)}. O agente fica pausado até o atendimento ser devolvido.`;
}
type Out = {
  intent: string;
  body: string;
  facts: Facts;
  rules: string[];
  reason: string;
  quick?: string[];
  draft?: Draft | null;
  pending?: Pending;
  results?: string[];
  ticket?: Ticket;
  listed?: string[];
  denied?: boolean;
  done?: boolean;
  confidence?: number;
  /** Classificação só aparece quando faz parte da ação (chamado). */
  cls?: {
    type?: string | null;
    category?: string | null;
    impact?: string | null;
    urgency?: string | null;
    priority?: string | null;
  };
  dueAt?: number;
  extra?: Record<string, unknown>;
};
/**
 * Próxima ação que a resposta deixa para a conversa (registrada no trace e
 * verificada pelos evals): responder, perguntar, mostrar rascunho, transferir...
 */
function nextOf(body: string, t: Record<string, unknown>): string {
  const pending = t.pending as { kind?: string } | null | undefined;
  if (t.intent === "denied") return "deny";
  if (/^Encaminhei sua conversa|Atendimento crítico:/.test(body))
    return "transfer";
  if (t.intent === "cancel") return "cancelled";
  if (t.intent === "error") return "error";
  if (t.draft) return "draft";
  if (pending?.kind) return `ask:${pending.kind}`;
  if (t.intent === "edit") return "ask:edit";
  if (t.intent === "outside") return "redirect";
  if (t.intent === "list") return t.ticket ? "show-ticket" : "list";
  if (
    ["create", "update", "reopen"].includes(String(t.intent)) &&
    t.ticket &&
    t.done
  )
    return (
      { create: "created", update: "updated", reopen: "reopened" } as Record<
        string,
        string
      >
    )[String(t.intent)];
  if (t.intent === "knowledge")
    return t.articleId ? "answer" : t.ticket ? "offer" : "answer";
  if (t.intent === "unclear") return "converse";
  if (t.intent === "ack") return "ack";
  return "answer";
}
async function emit(
  cId: string,
  body: string,
  trace: Record<string, unknown>,
  started: number,
) {
  await addMessage(cId, "agent", body, {
    ...trace,
    next: trace.next ?? nextOf(body, trace),
    executionMs: Date.now() - started,
  });
  const [row] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, cId));
  return await conversationState(row!.userId);
}
async function emitOut(
  cId: string,
  o: Out,
  meta: {
    tools: string[];
    mode?: string;
    llm?: LlmUsage | null;
  },
  started: number,
) {
  return emit(
    cId,
    o.body,
    {
      intent: o.denied ? "denied" : o.intent,
      ...(o.cls ?? {}),
      dueAt: o.dueAt,
      confidence: o.confidence ?? 1,
      tools: meta.tools,
      results: o.results ?? [],
      draft: o.draft ?? null,
      ticket: o.ticket,
      listed: o.listed,
      quick: o.quick,
      pending: o.pending ?? null,
      facts: o.facts,
      done: !!o.done,
      rules: o.rules,
      reason: o.reason,
      mode: meta.mode,
      llm: meta.llm ?? undefined,
      ...(o.extra ?? {}),
    },
    started,
  );
}

/** Mostra um chamado do próprio funcionário (seleção, ou número digitado). */
function showTicket(t: Ticket, facts: Facts): Out {
  const overdue = isOverdue(t.dueAt, t.status);
  const reopenable = !isOpenStatus(t.status) && canReopen(t.resolvedAt);
  return {
    intent: "list",
    body: overdue
      ? `${overdueNotice(t)} Quer que eu chame um analista?`
      : reopenable
        ? `O ${t.id} foi resolvido há ${humanElapsed(Date.now() - (t.resolvedAt ?? 0))}. Como foi há menos de 7 dias, posso reabri-lo se o problema voltou.`
        : "Encontrei o chamado. Confira o status e o prazo abaixo.",
    quick: overdue
      ? OVERDUE_OPTIONS
      : reopenable
        ? [`Reabrir o ${t.id}`, "Não, obrigado"]
        : undefined,
    ticket: t,
    facts: { ...facts, ticketId: t.id },
    cls: {
      type: t.type,
      category: t.category,
      impact: t.impact,
      urgency: t.urgency,
      priority: t.priority,
    },
    results: [t.id, t.status],
    rules: [
      "Consulta restrita ao proprietário",
      "Verificação de SLA",
      ...(overdue ? ["Chamado vencido: oferta de transferência"] : []),
    ],
    reason: "Chamado selecionado pelo funcionário.",
  };
}
function listOut(owned: Ticket[], facts: Facts): Out {
  const open = owned.filter((t) => isOpenStatus(t.status)),
    overdue = open.filter((t) => isOverdue(t.dueAt, t.status)),
    progress = open.filter((t) => t.status === "Em andamento"),
    reopenable = owned.filter(
      (t) => !isOpenStatus(t.status) && canReopen(t.resolvedAt),
    );
  const listed = [...open, ...reopenable];
  const parts = [
    progress.length && `${progress.length} em andamento`,
    overdue.length &&
      `${overdue.length} ${overdue.length === 1 ? "vencido" : "vencidos"}`,
  ].filter(Boolean);
  let body: string;
  if (!owned.length) body = "Não encontrei chamados no seu nome.";
  else if (!open.length)
    body = `Você não tem chamados abertos${reopenable.length ? `, mas ${reopenable.length} ${reopenable.length === 1 ? "foi resolvido" : "foram resolvidos"} nos últimos 7 dias e ${reopenable.length === 1 ? "pode" : "podem"} ser reaberto${reopenable.length === 1 ? "" : "s"}` : ""}.`;
  else
    body = `Você tem ${open.length} ${when(open.length)} ${open.length === 1 ? "aberto" : "abertos"}${parts.length ? ` (${parts.join(", ")})` : ""}.`;
  if (open.length && reopenable.length)
    body += ` Também há ${reopenable.length} resolvido${reopenable.length === 1 ? "" : "s"} nos últimos 7 dias que ${reopenable.length === 1 ? "pode" : "podem"} ser reaberto${reopenable.length === 1 ? "" : "s"}.`;
  if (listed.length)
    body += " Selecione um chamado abaixo para ver os detalhes.";
  return {
    intent: "list",
    body,
    listed: listed.map((t) => t.id),
    results: listed.map((t) => `${t.id}: ${t.status}`),
    facts,
    done: true,
    rules: [
      "Consulta restrita ao proprietário",
      "Prazo dos chamados verificado",
    ],
    reason: "Consulta aos chamados do próprio funcionário.",
  };
}
const draftView = (
  t: Ticket,
  action: "update" | "reopen",
  description?: string,
): Draft => {
  const priority = t.priority,
    base = action === "update" ? new Date() : new Date();
  return {
    action,
    ticketId: t.id,
    title: t.title,
    type: t.type as "INC" | "REQ",
    category: t.category,
    impact: t.impact as Impact,
    urgency: t.urgency as Urgency,
    description,
    priority,
    dueAt: dueAt(base, priority as "Alta").getTime(),
  };
};
/** Rascunho de atualização ou reabertura de um chamado existente. */
async function saveTicketDraft(
  cId: string,
  t: Ticket,
  action: "update" | "reopen",
  description: string | undefined,
) {
  const d = draftView(t, action, description);
  await saveDraft(cId, d);
  return d;
}
async function safeList(turn: Pick<Turn, "cache" | "userId" | "legacyDown">) {
  try {
    return await turn.cache.list(turn.userId);
  } catch {
    // Legado fora do ar: segue sem checar duplicidade e avisa a pessoa (ver finish).
    turn.legacyDown = true;
    return null;
  }
}

type Turn = {
  userId: string;
  c: typeof conversations.$inferSelect;
  text: string;
  cache: TurnCache;
  /** Respostas de esclarecimento seguidas neste relato, para não perguntar sem fim. */
  rounds: number;
  /** O legado não respondeu nesta resposta (a checagem de chamados foi pulada). */
  legacyDown?: boolean;
  /** Artigos com assunto em comum, buscados em código antes do modelo. */
  candidates?: Candidate[];
};

async function createFlow(
  turn: Turn,
  facts: Facts,
  note?: string,
  /** Abertura do corpo quando o rascunho é refeito a partir de uma correção. */
  lead?: string,
): Promise<Out> {
  const { c } = turn;
  const base = { intent: "create", rules: [] as string[], confidence: 1 };
  if (!facts.problem || facts.problem.length < 10)
    return {
      ...base,
      body: `Para preparar o chamado, descreva o que aconteceu${note ? ". " + note : ", desde quando e o que já tentou"}.`,
      facts,
      rules: ["Dados obrigatórios"],
      reason: "Falta o relato do problema.",
    };
  const category = facts.category ?? "Outros",
    type = facts.type ?? "INC";
  const query = `${facts.title ?? ""} ${facts.problem}`;
  // Antes de abrir outro chamado: já existe um sobre o mesmo assunto?
  if (!facts.checked) {
    const owned = await safeList(turn);
    if (owned) {
      facts = { ...facts, checked: true };
      const note2 = buildDescription({
        type: facts.type,
        problem: facts.problem!,
        tried: facts.tried,
        os: facts.os,
        since: facts.since,
        deadline: facts.deadline,
        impact: facts.affected,
        urgency: facts.urgency,
      });
      // Queda que afeta equipe ou empresa nunca vira "atualização" de um chamado comum.
      const critical =
        facts.type !== "REQ" &&
        (facts.affected === "empresa" || facts.affected === "equipe");
      const openId = duplicateOf(
        query,
        critical ? owned.filter((t) => t.priority === "Crítica") : owned,
        category,
      );
      const open = owned.find((t) => t.id === openId);
      if (open) {
        const draft = await saveTicketDraft(c.id, open, "update", note2);
        const late = isOverdue(open.dueAt, open.status);
        return {
          ...base,
          body: `Você já tem o chamado ${open.id} aberto sobre o mesmo problema (${open.status}, prazo ${formatDue(open.dueAt)}). Em vez de duplicar, preparei uma atualização com o que você me contou.${late ? " " + overdueNotice(open) + " Se preferir, chamo um analista." : ""} Confira e confirme.`,
          quick: late ? ["Falar com um analista"] : undefined,
          draft,
          dueAt: draft.dueAt,
          ticket: undefined,
          facts: { ...facts, ticketId: open.id },
          cls: {
            type: open.type,
            category: open.category,
            impact: open.impact,
            urgency: open.urgency,
            priority: open.priority,
          },
          rules: [
            "Confirmação obrigatória",
            "Chamado semelhante: atualizar em vez de duplicar",
            "Proprietário validado",
          ],
          reason: "Já existe chamado aberto sobre o mesmo assunto.",
        };
      }
      const reId = reopenCandidate(query, owned, Date.now(), category);
      const re = owned.find((t) => t.id === reId);
      if (re) {
        const draft = await saveTicketDraft(c.id, re, "reopen", undefined);
        return {
          ...base,
          intent: "reopen",
          body: `O ${re.id} (${re.title}) foi resolvido há ${humanElapsed(Date.now() - (re.resolvedAt ?? 0))} e parece ser o mesmo problema. Como foi há menos de 7 dias, posso reabri-lo em vez de abrir outro. Confira e confirme.`,
          draft,
          dueAt: draft.dueAt,
          facts: { ...facts, ticketId: re.id },
          cls: {
            type: re.type,
            category: re.category,
            impact: re.impact,
            urgency: re.urgency,
            priority: re.priority,
          },
          rules: [
            "Confirmação obrigatória",
            "Reabertura permitida em até 7 dias",
            "Proprietário validado",
          ],
          reason:
            "Chamado resolvido há menos de 7 dias sobre o mesmo problema.",
        };
      }
    }
  }
  const critical =
    facts.type !== "REQ" &&
    (facts.affected === "empresa" || facts.affected === "equipe");
  const q = turn.rounds < 6 ? nextQuestion(facts) : null;
  if (q)
    return {
      ...base,
      intent: "clarify",
      body: `${note ? note + "\n\n" : ""}Antes de montar o chamado: ${lower(q.text)}`,
      quick: q.options,
      pending: {
        kind: q.kind,
        flow: "create",
        action: q.kind === "tried" ? triedAction(q) : undefined,
      },
      facts,
      confidence: 1,
      cls: { type, category },
      rules: ["Pergunta de esclarecimento antes do rascunho"],
      reason: `Falta informar: ${{ os: "sistema operacional", affected: "quem é afetado", urgency: "urgência", tried: "o que já foi tentado" }[q.kind]}.`,
    };
  say("Montando o rascunho…");
  const impact: Impact =
    facts.affected && facts.affected !== "desconhecido"
      ? facts.affected
      : "pessoa";
  const urgency: Urgency = facts.urgency ?? (critical ? "imediata" : "normal");
  const priority = priorityFor(impact, urgency, type);
  const dueMs = dueAt(new Date(), priority).getTime();
  const problem = facts.problem ?? "";
  let title = cleanTitle(facts.title ?? "", 70);
  const raw = normalize(turn.text);
  if (
    !title ||
    normalize(title) === raw ||
    /^(abrir|quero|preciso)\b/i.test(title)
  )
    title = cleanTitle(problem.split(/[.;]/)[0], 60);
  const description = buildDescription({
    type,
    problem,
    tried: facts.tried,
    os: facts.os,
    since: facts.since,
    deadline: facts.deadline,
    impact: facts.affected ?? impact,
    urgency,
  });
  const draft: Draft = {
    action: "create",
    type,
    title,
    description,
    category,
    impact,
    urgency,
    problem,
    tried: facts.tried,
    priority,
    dueAt: dueMs,
  };
  await saveDraft(c.id, draft);
  return {
    ...base,
    body: (() => {
      const commit = commitmentNote(facts.deadline, dueMs);
      const due = formatDue(dueMs);
      // Uma frase só: prioridade, até quando respondemos e como isso se compara ao prazo da pessoa.
      const vs = commit
        ? commit.before
          ? `, antes do seu prazo das ${commit.label}`
          : `, depois do seu prazo das ${commit.label}. Se não puder esperar, chamo um analista`
        : "";
      if (lead)
        return `${lead} Prioridade ${priority}, resposta até ${due}${vs}. Confira antes de criar.`;
      if (priority === "Crítica")
        return `Isso afeta ${impact === "empresa" ? "toda a empresa" : "a equipe"} e é crítico: preparei o chamado com prioridade Crítica e prazo até ${due}. Ao confirmar, um analista é acionado na hora e recebe um resumo do caso.`;
      if (commit)
        return `Prioridade ${priority}, resposta até ${due}${vs}. Confira antes de eu criar:`;
      return `Preparei um rascunho do chamado ${type === "INC" ? "(incidente)" : "(requisição)"} com prioridade ${priority} e prazo até ${due}. Confira os dados antes de criar.`;
    })(),
    draft,
    dueAt: dueMs,
    facts,
    cls: { type, category, impact, urgency, priority },
    rules: [
      "Confirmação obrigatória",
      "Prioridade calculada no backend",
      ...(priority === "Crítica"
        ? ["Chamado crítico: transferência após confirmar"]
        : []),
    ],
    reason: "Dados classificados; aguardando confirmação.",
  };
}

async function knowledgeFlow(
  turn: Turn,
  facts: Facts,
  d: Decision | null,
  /** Resposta a uma pergunta sobre um artigo já aceito: não reavalia a relevância. */
  accepted?: string,
): Promise<Out> {
  const query = facts.problem || turn.text;
  // 1) Já existe chamado sobre isso? (só para relatos de problema, uma vez por conversa)
  if (!facts.checked && (d?.reportsProblem ?? false)) {
    const owned = await safeList(turn);
    if (owned) {
      facts = { ...facts, checked: true };
      const sim = duplicateOf(query, owned, facts.category ?? undefined);
      const open = owned.find((t) => t.id === sim);
      if (open) {
        const late = isOverdue(open.dueAt, open.status);
        return {
          intent: "knowledge",
          body: late
            ? `Você já tem o chamado ${open.id} aberto sobre isso. ${overdueNotice(open)} Quer que eu chame um analista?`
            : `Você já tem o chamado ${open.id} aberto sobre isso (${open.status}, prazo ${formatDue(open.dueAt)}). Quer acrescentar alguma informação a ele?`,
          quick: late
            ? OVERDUE_OPTIONS
            : [
                `Atualizar o ${open.id}`,
                "Falar com um analista",
                "Não, obrigado",
              ],
          ticket: open,
          facts: { ...facts, ticketId: open.id },
          cls: {},
          rules: ["Chamado aberto sobre o mesmo assunto verificado"],
          reason: "Já existe um chamado aberto sobre o mesmo assunto.",
        };
      }
      const re = owned.find(
        (t) =>
          t.id ===
          reopenCandidate(
            query,
            owned,
            Date.now(),
            facts.category ?? undefined,
          ),
      );
      if (re)
        return {
          intent: "knowledge",
          body: `Você teve o ${re.id} (${re.title}) resolvido há ${humanElapsed(Date.now() - (re.resolvedAt ?? 0))}. Se o problema voltou, posso reabri-lo em vez de abrir outro.`,
          quick: [`Reabrir o ${re.id}`, "Não, obrigado"],
          facts: { ...facts, ticketId: re.id },
          rules: ["Reabertura permitida em até 7 dias"],
          reason: "Chamado resolvido há menos de 7 dias sobre o mesmo assunto.",
        };
    }
  }
  // 2) Artigo da central de ajuda: só se TRATAR do assunto (limiar de relevância,
  //    tipo da mensagem e confirmação do modelo); só então vale a condição de SO.
  const all = turn.candidates ?? [];
  let choice: Choice;
  if (accepted) {
    const c = all.find((x) => x.article.id === accepted);
    choice = c
      ? {
          chosen: c,
          reason: `Aceito: "${c.article.title}" (confirmado no turno anterior).`,
          candidates: [],
        }
      : {
          chosen: null,
          reason: "Artigo do turno anterior indisponível.",
          candidates: [],
        };
    if (!c) {
      const [row] = (await loadArticles()).filter((a) => a.id === accepted);
      if (row)
        choice = {
          chosen: {
            article: row,
            score: 0,
            terms: [],
            titleHit: true,
            coverage: 0,
          },
          reason: `Aceito: "${row.title}" (confirmado no turno anterior).`,
          candidates: [],
        };
    }
  } else
    choice = chooseArticle(all, {
      type: d?.type ?? facts.type,
      reportsProblem: d?.reportsProblem,
      pick: d ? d.articleId : undefined,
    });
  const check = {
    articleId: choice.chosen?.article.id ?? null,
    articleCheck: {
      accepted: choice.chosen
        ? { id: choice.chosen.article.id, title: choice.chosen.article.title }
        : null,
      reason: choice.reason,
      candidates: choice.candidates,
    },
  };
  const results = choice.candidates.map((c) => c.title);
  if (!choice.chosen) {
    // Sem artigo aplicável: incidente ou pedido vai direto para coleta de dados e rascunho.
    const wantsTicket = !!(d?.reportsProblem || d?.type || facts.type);
    if (wantsTicket) {
      const out = await createFlow(
        turn,
        facts,
        facts.type === "REQ" || d?.type === "REQ"
          ? undefined
          : "Não encontrei na central de ajuda um artigo que trate disso, então vou abrir um chamado.",
      );
      return {
        ...out,
        results,
        extra: { ...out.extra, ...check },
        rules: ["Sem artigo aplicável: abertura de chamado", ...out.rules],
      };
    }
    return {
      intent: "knowledge",
      body:
        d?.answer ||
        "Não achei um artigo da central de ajuda sobre isso. Posso abrir um chamado ou chamar um analista.",
      quick: ["Abrir chamado", "Falar com um analista"],
      facts,
      results,
      extra: check,
      rules: ["Nenhum artigo aplicável"],
      reason: "Nenhum artigo da central de ajuda trata do assunto.",
    };
  }
  const art = choice.chosen.article,
    cond = articleCondition(art);
  if (cond.os?.length) {
    if (!facts.os)
      return {
        intent: "clarify",
        body: `Para o artigo "${art.title}" eu preciso saber: qual sistema operacional você usa? A orientação muda conforme a versão.`,
        quick: ["Windows 10", "Windows 11", "Não sei"],
        pending: { kind: "os", flow: "knowledge", articleId: art.id },
        facts: { ...facts, articleId: art.id },
        results,
        extra: check,
        rules: [`Artigo vale só para ${cond.os.join(", ")}`],
        reason:
          "O artigo tem condição de sistema operacional ainda não informada.",
      };
    if (facts.os !== "desconhecido" && !cond.os.includes(facts.os)) {
      // Ex.: erro 809 só se resolve com o artigo no Windows 10; no 11 vai direto ao chamado.
      const out = await createFlow(
        turn,
        { ...facts, checked: true },
        `Esse artigo vale só para ${cond.os.join(" e ")}; no ${facts.os} o caminho é abrir um chamado.`,
      );
      return {
        ...out,
        results,
        extra: { ...out.extra, ...check },
        rules: [`Artigo não se aplica ao ${facts.os}`, ...out.rules],
      };
    }
  }
  const caveat =
    cond.os?.length && facts.os === "desconhecido"
      ? `\n\nComo você não sabe a versão, estas orientações valem para ${cond.os.join(" e ")}. Se for outra versão ou não resolver, posso abrir um chamado.`
      : "";
  return {
    intent: "knowledge",
    body: `${art.body}${caveat}\n\nFonte: ${art.title}.`,
    quick: cond.request
      ? ["Abrir chamado", "Isso resolveu"]
      : ["Isso resolveu", "Não resolveu, abrir chamado"],
    facts: { ...facts, articleId: art.id },
    results,
    extra: check,
    rules: ["Resposta baseada na central de ajuda"],
    reason: "Resposta baseada na central de ajuda.",
  };
}

async function ticketAction(
  turn: Turn,
  facts: Facts,
  d: Decision,
): Promise<Out> {
  const { c } = turn;
  const intent = d.intent as "update" | "reopen";
  const owned = (await safeList(turn)) ?? [];
  const pool = owned.filter((t) =>
    intent === "update"
      ? isOpenStatus(t.status) || canReopen(t.resolvedAt)
      : !isOpenStatus(t.status),
  );
  const target =
    owned.find((t) => t.id === (d.ticketId ?? facts.ticketId)) ??
    (pool.length === 1 ? pool[0] : null);
  if (!target)
    return {
      intent,
      body: `Qual chamado você quer ${intent === "update" ? "atualizar" : "reabrir"}? Selecione um card ou informe o número.`,
      listed: pool.map((t) => t.id),
      facts,
      rules: ["Seleção de chamado obrigatória"],
      reason: "Falta identificar o chamado.",
    };
  // Queda de equipe/empresa relatada sem citar o chamado: é um incidente novo e crítico,
  // mesmo que o modelo tenha achado um chamado comum parecido.
  const named = new RegExp(target.id, "i").test(turn.text);
  if (
    !named &&
    facts.type !== "REQ" &&
    (facts.affected === "empresa" || facts.affected === "equipe") &&
    target.priority !== "Crítica"
  )
    return createFlow(turn, {
      ...facts,
      problem:
        facts.problem ?? (d.description.length > 9 ? d.description : turn.text),
      title: facts.title ?? d.title,
      category: facts.category ?? d.category,
      type: facts.type ?? d.type,
      ticketId: null,
      checked: false,
    });
  const note = stripPrefix(d.description || turn.text);
  const closed = !isOpenStatus(target.status);
  if (closed && !canReopen(target.resolvedAt)) {
    // Passou de 7 dias: não reabre, abre um chamado novo.
    const out = await createFlow(
      turn,
      mergeFacts(facts, {
        problem: facts.problem ?? target.title,
        category: facts.category ?? target.category,
        checked: true,
      }),
      `O ${target.id} foi resolvido há mais de 7 dias, então não dá para reabri-lo; vou abrir um chamado novo.`,
    );
    return out;
  }
  if (closed || intent === "reopen") {
    if (!closed)
      return {
        intent: "update",
        body: `O ${target.id} ainda está aberto (${target.status}), então não há o que reabrir. Quer acrescentar alguma informação?`,
        quick: [`Atualizar o ${target.id}`, "Não, obrigado"],
        facts: { ...facts, ticketId: target.id },
        rules: ["Reabertura só de chamado resolvido"],
        reason: "O chamado ainda está aberto.",
      };
    const draft = await saveTicketDraft(c.id, target, "reopen", undefined);
    return {
      intent: "reopen",
      body: `Preparei a reabertura do ${target.id}, resolvido há ${humanElapsed(Date.now() - (target.resolvedAt ?? 0))} (dentro dos 7 dias). Confira antes de confirmar.`,
      draft,
      dueAt: draft.dueAt,
      facts: { ...facts, ticketId: target.id },
      cls: {
        type: target.type,
        category: target.category,
        impact: target.impact,
        urgency: target.urgency,
        priority: target.priority,
      },
      rules: [
        "Confirmação obrigatória",
        "Reabertura permitida em até 7 dias",
        "Proprietário validado",
      ],
      reason: "Reabertura dentro do prazo de 7 dias.",
    };
  }
  const late = isOverdue(target.dueAt, target.status);
  if (note.length < 8)
    return {
      intent: "update",
      body: late
        ? `${overdueNotice(target)} Quer que eu chame um analista ou prefere adicionar informação ao chamado?`
        : `O que você quer acrescentar ao ${target.id}? Escreva abaixo e eu preparo a atualização para você confirmar.`,
      quick: late ? OVERDUE_OPTIONS : undefined,
      pending: late ? null : { kind: "addinfo", ticketId: target.id },
      ticket: late ? target : undefined,
      facts: { ...facts, ticketId: target.id },
      rules: late
        ? ["Chamado vencido: oferta de transferência"]
        : ["Seleção de chamado obrigatória"],
      reason: "Falta o conteúdo da atualização.",
    };
  const draft = await saveTicketDraft(c.id, target, "update", note);
  return {
    intent: "update",
    body: `${late ? overdueNotice(target) + " " : ""}Preparei a atualização do ${target.id}. Confira antes de confirmar.${late ? " Se preferir, chamo um analista." : ""}`,
    quick: late ? ["Falar com um analista"] : undefined,
    draft,
    dueAt: draft.dueAt,
    facts: { ...facts, ticketId: target.id },
    cls: {
      type: target.type,
      category: target.category,
      impact: target.impact,
      urgency: target.urgency,
      priority: target.priority,
    },
    rules: [
      "Confirmação obrigatória",
      "Proprietário validado",
      ...(late ? ["Chamado vencido: oferta de transferência"] : []),
    ],
    reason: "Atualização preparada; aguardando confirmação.",
  };
}

/** Pedido de dados de outra pessoa: recusa explícita, sem listar os chamados do próprio usuário. */
async function deniesAccess(
  userId: string,
  text: string,
  others: string[],
): Promise<boolean> {
  const plain = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  for (const id of text.match(/(?:INC|REQ)-\d+/gi) ?? [])
    if (!(await ticketService.get(userId, id.toUpperCase()))) return true;
  const about = /\b(chamados?|tickets?|incidentes?|requisic\w+)\b/.test(plain);
  if (!about) return false;
  const query =
    /\b(status|consult\w*|ver|veja|mostr\w*|qual|quais|como esta|como est\w+|lista\w*|abert\w*|andamento|prazo|detalhe\w*)\b/.test(
      plain,
    );
  const third =
    /\b(d[oae]s?|de)\s+(meu |minha |outro |outra |um |uma )?(colega|chefe|gestor|gerente|funcionario|funcionaria|pessoa|diretor|diretora|fulano)\b/.test(
      plain,
    ) || /\b(colega|chefe|gestor|gerente)\b.*\bchamados?\b/.test(plain);
  const named = others.some((n) =>
    new RegExp(
      `\\b${n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()}\\b`,
    ).test(plain),
  );
  return (named || third) && query;
}

/** Confirma ou cancela o rascunho pendente (botão ou mensagem livre: "sim", "não"). */
async function finishDraft(
  userId: string,
  c: typeof conversations.$inferSelect,
  kind: "confirm" | "cancel",
  started: number,
  echo: boolean,
) {
  const draft =
    c.draft && c.draft !== "__processing__"
      ? (JSON.parse(c.draft) as Draft)
      : null;
  if (!draft) throw new Error("Não há operação pendente de confirmação.");
  const [locked] = await db
    .update(conversations)
    .set({ draft: "__processing__" })
    .where(and(eq(conversations.id, c.id), eq(conversations.draft, c.draft!)))
    .returning({ id: conversations.id });
  if (!locked) throw new Error("A operação já está sendo processada.");
  if (echo)
    await addMessage(
      c.id,
      "employee",
      kind === "confirm" ? "Confirmar" : "Cancelar",
    );
  const prevFacts = factsFrom((await lastAgentTrace(c.id)).facts);
  if (kind === "cancel") {
    await saveDraft(c.id, null);
    return await emit(
      c.id,
      "Operação cancelada. Nenhum chamado foi alterado.",
      {
        intent: "cancel",
        tools: [],
        rules: ["Confirmação obrigatória"],
        reason: "O funcionário cancelou.",
        facts: emptyFacts(),
        done: true,
      },
      started,
    );
  }
  try {
    say(
      draft.action === "create"
        ? "Criando o chamado…"
        : "Atualizando o chamado…",
    );
    let body = "";
    let created: Ticket | undefined;
    if (draft.action === "create") {
      const result = await ticketService.create({
        ownerId: userId,
        type: draft.type!,
        title: draft.title!,
        description: draft.description!,
        category: draft.category!,
        impact: draft.impact!,
        urgency: draft.urgency!,
        key: c.id + ":" + c.draft,
      });
      created = result.ticket;
      body = result.duplicate
        ? `Atualizei o chamado existente ${result.ticket.id}; não criei outro. Prazo: ${formatDue(result.ticket.dueAt)}.`
        : `Chamado ${result.ticket.id} criado com prioridade ${result.ticket.priority}. Prazo: ${formatDue(result.ticket.dueAt)}.`;
      if (!result.duplicate && result.ticket.priority === "Crítica") {
        await ticketService.transfer(userId, result.ticket.id);
        const moved = await transfer(c.id, "chamado crítico", {
          ticket: result.ticket,
          facts: prevFacts,
        });
        body += ` Atendimento crítico: ${moved.replace(/^Encaminhei sua conversa/, "encaminhei sua conversa").replace(/ Motivo: [^.]+\./, "")}`;
      }
    } else if (draft.action === "update") {
      const t = await ticketService.update(
        userId,
        draft.ticketId!,
        draft.description!,
      );
      created = t;
      body = `Atualizei o chamado ${t.id}. Prazo: ${formatDue(t.dueAt)}.`;
    } else {
      const t = await ticketService.reopen(userId, draft.ticketId!);
      created = t;
      body = `Reabri o chamado ${t.id}. Prazo: ${formatDue(t.dueAt)}.`;
    }
    await saveDraft(c.id, null);
    return await emit(
      c.id,
      body,
      {
        intent: draft.action,
        tools: ["ticketService"],
        ticket: created,
        rules: [
          "Confirmação explícita",
          "Autorização do proprietário",
          "Idempotência",
        ],
        reason: "Operação confirmada pelo funcionário.",
        facts: { ...emptyFacts(), ticketId: created?.id ?? null },
        done: true,
      },
      started,
    );
  } catch (e) {
    await saveDraft(c.id, draft);
    return await emit(
      c.id,
      e instanceof Error ? e.message : "Erro no serviço de chamados.",
      {
        intent: draft.action,
        tools: ["ticketService"],
        errors: [String(e)],
        reason: "A operação não foi concluída; rascunho preservado.",
        facts: prevFacts,
      },
      started,
    );
  }
}
export async function handleChat(
  userId: string,
  input: {
    action:
      "send" | "confirm" | "cancel" | "edit" | "select" | "transfer" | "new";
    text?: string;
    ticketId?: string;
  },
) {
  const c = await getConversation(userId),
    started = Date.now();
  if (input.action === "new") {
    if (c.status !== "agent" || c.messageCount < 30 || c.draft)
      throw new Error("Esta conversa ainda está em andamento.");
    await db.insert(conversations).values({
      id: randomUUID(),
      userId,
      status: "agent",
      analystId: null,
      draft: null,
      messageCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return await conversationState(userId);
  }
  if (c.status !== "agent") {
    if (input.action !== "send")
      throw new Error("O agente está pausado enquanto o analista atende.");
    const humanText = (input.text || "").trim();
    if (!humanText || humanText.length > 2000)
      throw new Error("Mensagem inválida.");
    await addMessage(c.id, "employee", humanText);
    // Em vez de silêncio: diz quem vai responder e até quando.
    const handoff = (
      await db
        .select()
        .from(messages)
        .where(
          and(eq(messages.conversationId, c.id), eq(messages.sender, "system")),
        )
        .orderBy(desc(messages.createdAt))
    )
      .map((m) => parse(m.trace))
      .find((t) => t.kind === "handoff");
    if (c.status === "analyst") {
      const [a] = c.analystId
        ? await db.select().from(users).where(eq(users.id, c.analystId))
        : [];
      await addMessage(
        c.id,
        "system",
        `${a?.name ?? "Um analista"} está atendendo você e responde em instantes.`,
        { kind: "notice" },
      );
    } else {
      const due =
        typeof handoff?.dueAt === "number"
          ? handoff.dueAt
          : handoffDueAt(null).getTime();
      await addMessage(
        c.id,
        "system",
        `Recebi sua mensagem e já avisei o analista. Um analista vai falar com você até ${formatClock(due)}.`,
        { kind: "notice" },
      );
    }
    await db
      .update(conversations)
      .set({ updatedAt: Date.now() })
      .where(eq(conversations.id, c.id));
    return await conversationState(userId);
  }
  if (input.action === "confirm" || input.action === "cancel")
    return finishDraft(userId, c, input.action, started, true);
  if (input.action === "edit") {
    const draft =
      c.draft && c.draft !== "__processing__"
        ? (JSON.parse(c.draft) as Draft)
        : null;
    if (!draft) throw new Error("Não há rascunho para editar.");
    await addMessage(c.id, "employee", "Editar");
    await saveDraft(c.id, null);
    const facts = factsFrom((await lastAgentTrace(c.id)).facts);
    const pending: Pending =
      draft.action === "update" && draft.ticketId
        ? { kind: "addinfo", ticketId: draft.ticketId }
        : null;
    return await emit(
      c.id,
      draft.action === "update"
        ? `Claro. Escreva o novo texto da atualização do ${draft.ticketId} e eu preparo outro rascunho.`
        : "Claro. O que você quer ajustar no chamado (título, descrição, categoria, afetados, urgência)? Escreva a correção.",
      {
        intent: "edit",
        tools: [],
        rules: ["Edição do rascunho antes de confirmar"],
        reason: "O funcionário pediu para editar o rascunho.",
        facts,
        pending,
        editing: draft.action === "create" ? JSON.stringify(draft) : null,
      },
      started,
    );
  }
  if (input.action === "select") {
    const t = await ticketService.get(userId, input.ticketId || "");
    if (!t) throw new Error("Chamado não encontrado.");
    await addMessage(c.id, "employee", `Selecionar ${t.id}`);
    const facts = factsFrom((await lastAgentTrace(c.id)).facts);
    return await emitOut(
      c.id,
      showTicket(t, facts),
      { tools: ["ticketService.get"] },
      started,
    );
  }
  if (input.action === "transfer") {
    await addMessage(c.id, "employee", "Falar com analista");
    const facts = factsFrom((await lastAgentTrace(c.id)).facts);
    const t = facts.ticketId
      ? await ticketService.get(userId, facts.ticketId)
      : null;
    const body = await transfer(
      c.id,
      t && isOverdue(t.dueAt, t.status)
        ? `chamado vencido (${t.id})`
        : "solicitação do funcionário",
      { facts, ticket: t ?? undefined },
    );
    return await emit(
      c.id,
      body,
      {
        intent: "transfer",
        confidence: 1,
        tools: [],
        rules: ["Transferência solicitada"],
        reason: "Solicitação explícita do funcionário.",
        facts,
        done: true,
      },
      started,
    );
  }
  const text = (input.text || "").trim();
  if (!text || text.length > 2000) throw new Error("Mensagem inválida.");
  if (c.messageCount >= 30)
    throw new Error("Limite de 30 mensagens nesta sessão.");
  await enforceDailyLimits(userId);
  if (c.draft === "__processing__")
    throw new Error("A operação anterior ainda está sendo processada.");
  await addMessage(c.id, "employee", text);
  await db
    .update(conversations)
    .set({ messageCount: c.messageCount + 1, updatedAt: Date.now() })
    .where(eq(conversations.id, c.id));
  const cache = new TurnCache();
  try {
    if (c.draft) return await draftTurn(userId, c, text, cache, started);
    return await textTurn(userId, c, text, cache, started);
  } catch (e) {
    return await emit(
      c.id,
      e instanceof Error ? e.message : "Falha na resposta.",
      {
        intent: "error",
        tools: cache.used,
        errors: [String(e)],
        rules: ["Nenhuma operação foi executada"],
        reason: "Falha de serviço ou modelo.",
        facts: factsFrom((await lastAgentTrace(c.id)).facts),
      },
      started,
    );
  }
}

async function textTurn(
  userId: string,
  c: typeof conversations.$inferSelect,
  text: string,
  cache: TurnCache,
  started: number,
  /** Assunto novo depois de descartar um rascunho: não herda o contexto anterior. */
  fresh = false,
) {
  const asc = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, c.id))
    .orderBy(messages.createdAt);
  const agentMsgs = asc.filter((m) => m.sender === "agent");
  const lastMsg = agentMsgs.at(-1);
  const pt = parse(lastMsg?.trace ?? null);
  const live = !fresh && !!lastMsg && !pt.done;
  const prev = live ? factsFrom(pt.facts) : emptyFacts();
  const pending = (live ? (pt.pending as Pending) : null) ?? null;
  // Respostas que não fazem parte de um fluxo (recusa, fora de escopo, saudação)
  // preservam o contexto anterior em vez de apagá-lo.
  const carry = factsFrom(pt.facts),
    carryDone = !!pt.done;
  // Rodadas de esclarecimento seguidas neste relato.
  let rounds = 0;
  for (const m of [...agentMsgs].reverse()) {
    const t = parse(m.trace);
    if (t.done || t.intent !== "clarify") break;
    rounds++;
  }
  const turn: Turn = { userId, c, text, cache, rounds };
  const t = text.trim();
  const finish = (
    o: Out,
    meta: { mode?: string; llm?: LlmUsage | null } = {},
  ) =>
    emitOut(
      c.id,
      turn.legacyDown
        ? {
            ...o,
            body: `${o.body}\n\nO sistema de chamados está instável e não consegui verificar se você já tem um chamado sobre isso. Vou tentar de novo na próxima mensagem; nada é criado sem a sua confirmação.`,
            rules: [
              ...o.rules,
              "Legado indisponível: checagem de duplicidade adiada",
            ],
            extra: {
              ...o.extra,
              errors: ["Sistema de chamados indisponível durante a consulta"],
            },
          }
        : o,
      { tools: cache.used, ...meta },
      started,
    );
  const others = (
    await db.select().from(users).where(eq(users.role, "employee"))
  ).filter((u) => u.id !== userId);

  // 1) Privacidade: decidida em código, sem gastar chamada ao modelo.
  if (
    await deniesAccess(
      userId,
      text,
      others.map((u) => u.name.split(" ")[0]),
    )
  )
    return finish({
      intent: "denied",
      body: "Só posso informar chamados abertos por você. Para dados de outra pessoa, ela mesma precisa consultar ou falar com um analista.",
      denied: true,
      facts: carry,
      done: carryDone,
      rules: ["Consulta restrita ao proprietário"],
      reason: "Chamados de outras pessoas não são consultados.",
      confidence: 1,
    });

  // 2) Atalhos de opções rápidas: resposta direta, sem modelo.
  const ask = /^adicionar informa[cç][aã]o$/i.test(t)
    ? prev.ticketId
    : t.match(/^atualizar (?:o )?((?:INC|REQ)-\d+)$/i)?.[1]?.toUpperCase();
  if (ask !== undefined) {
    const own = ask ? await ticketService.get(userId, ask) : null;
    if (!own)
      return finish({
        intent: "update",
        body: "Qual chamado você quer atualizar? Selecione um card ou informe o número.",
        facts: prev,
        rules: ["Seleção de chamado obrigatória"],
        reason: "Falta identificar o chamado.",
      });
    return finish({
      intent: "update",
      body: `O que você quer acrescentar ao ${own.id}? Escreva abaixo e eu preparo a atualização para você confirmar.`,
      pending: { kind: "addinfo", ticketId: own.id },
      facts: { ...prev, ticketId: own.id },
      rules: ["Atualização sempre com confirmação"],
      reason: "Aguardando o texto da atualização.",
    });
  }
  const reopenId = t
    .match(/^reabrir o ((?:INC|REQ)-\d+)$/i)?.[1]
    ?.toUpperCase();
  if (reopenId) {
    const own = await ticketService.get(userId, reopenId);
    if (own && !isOpenStatus(own.status) && canReopen(own.resolvedAt)) {
      const draft = await saveTicketDraft(c.id, own, "reopen", undefined);
      return finish({
        intent: "reopen",
        body: `Preparei a reabertura do ${own.id}. Confira antes de confirmar.`,
        draft,
        dueAt: draft.dueAt,
        facts: { ...prev, ticketId: own.id },
        cls: {
          type: own.type,
          category: own.category,
          impact: own.impact,
          urgency: own.urgency,
          priority: own.priority,
        },
        rules: [
          "Confirmação obrigatória",
          "Reabertura permitida em até 7 dias",
        ],
        reason: "Reabertura dentro do prazo de 7 dias.",
      });
    }
  }
  if (/^(n[aã]o,? obrigad[oa]|isso resolveu)\.?$/i.test(t))
    return finish({
      intent: "ack",
      body: /resolveu/i.test(t)
        ? "Que bom que resolveu! Se precisar de mais alguma coisa, é só chamar."
        : "Tudo bem. Se precisar de algo mais, é só chamar.",
      facts: emptyFacts(),
      done: true,
      rules: [],
      reason: "O funcionário encerrou o assunto.",
    });
  if (/^abrir chamado$/i.test(t) && prev.problem)
    return finish(await createFlow(turn, { ...prev, checked: false }));
  if (/^n[aã]o resolveu/i.test(t) && prev.problem)
    return finish(await createFlow(turn, { ...prev, checked: false }));

  // 3) Texto da atualização que o agente pediu.
  if (pending?.kind === "addinfo" && !QUICK.test(t)) {
    const own = await ticketService.get(userId, pending.ticketId);
    if (own && isOpenStatus(own.status)) {
      const draft = await saveTicketDraft(c.id, own, "update", t);
      const late = isOverdue(own.dueAt, own.status);
      return finish({
        intent: "update",
        body: `${late ? overdueNotice(own) + " " : ""}Preparei a atualização do ${own.id} com o que você escreveu. Confira antes de confirmar.`,
        quick: late ? ["Falar com um analista"] : undefined,
        draft,
        dueAt: draft.dueAt,
        facts: { ...prev, ticketId: own.id },
        cls: {
          type: own.type,
          category: own.category,
          impact: own.impact,
          urgency: own.urgency,
          priority: own.priority,
        },
        rules: ["Confirmação obrigatória", "Proprietário validado"],
        reason: "Atualização preparada; aguardando confirmação.",
      });
    }
  }

  // 4) Resposta a uma pergunta com opções rápidas: interpretada em código.
  const quickAnswer =
    pending && pending.kind !== "addinfo" ? answerFor(pending, t) : null;
  if (quickAnswer && pending && pending.kind !== "addinfo") {
    const facts = mergeFacts(prev, quickAnswer);
    const out =
      pending.flow === "knowledge"
        ? await knowledgeFlow(turn, facts, null, pending.articleId)
        : await createFlow(turn, facts);
    return finish(out);
  }

  // 5) O modelo classifica e extrai fatos; o código decide o resto.
  const thread: string[] = fresh ? [text] : [];
  for (const m of fresh ? [] : [...asc].reverse()) {
    if (m.sender === "agent" && parse(m.trace).done) break;
    if (m.sender === "employee" && !QUICK.test(m.body)) thread.unshift(m.body);
    if (thread.length >= 6) break;
  }
  const ids = (
    await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.userId, userId))
  ).map((x) => x.id);
  const history = (
    await db
      .select()
      .from(messages)
      .where(inArray(messages.conversationId, ids))
      .orderBy(desc(messages.createdAt))
      .limit(8)
  )
    .reverse()
    .filter((m) => !isHandoff(m.trace))
    .map((m) => `${m.sender}: ${m.body}`);
  const editing =
    live && pt.intent === "edit" ? String(pt.editing ?? "") : null;
  // Busca na central de ajuda em código, antes do modelo: ele só confirma se algum candidato trata do assunto.
  turn.candidates = await cache.knowledge(
    [prev.problem, text].filter(Boolean).join(" "),
  );
  const ctx: DecideContext = {
    facts: prev,
    continuing: !fresh && (!!pending || pt.intent === "clarify"),
    knowledgeBefore: !fresh && pt.intent === "knowledge",
    thread,
    otherNames: others.map((u) => u.name.split(" ")[0]),
    editing,
    candidates: turn.candidates,
  };
  const {
    decision: d,
    mode,
    llm,
  } = await decide(userId, text, history, ctx, cache);
  const meta = { mode, llm };
  const wasFreeAnswer = pending && pending.kind !== "addinfo";
  let intent = d.intent;
  // Correção de SO depois de um artigo: o artigo já aceito continua valendo (ou deixa de valer pela condição).
  let reuseArticle: string | null = null;
  if (
    pending &&
    pending.kind !== "addinfo" &&
    ["knowledge", "unclear", "create"].includes(intent)
  )
    intent = pending.flow;
  if (editing && intent !== "transfer") intent = "create";
  // Correção do SO depois de um artigo: reavalia o artigo com o dado novo (pode não valer mais).
  if (
    pt.intent === "knowledge" &&
    d.os &&
    prev.os &&
    d.os !== prev.os &&
    ["create", "knowledge", "unclear"].includes(intent)
  ) {
    intent = "knowledge";
    reuseArticle = prev.articleId;
  }
  if (
    (pt.intent === "knowledge" || pt.intent === "clarify") &&
    intent === "unclear" &&
    d.confidence >= 0.55 &&
    /\b(nao|ainda|continua|mesmo)\b/.test(normalize(text)) &&
    prev.problem
  )
    intent = "create";
  // O relato só é reescrito por mensagens que de fato descrevem o problema.
  const relato = intent === "create" || intent === "knowledge";
  const longReport = text.length >= 40 || !prev.problem;
  const newProblem =
    !!editing ||
    (relato && d.description.length > 9 && (!wasFreeAnswer || longReport));
  const facts = mergeFacts(prev, {
    problem: newProblem ? d.description : undefined,
    title: newProblem && d.title ? d.title : undefined,
    category: newProblem ? d.category : undefined,
    type: newProblem ? d.type : undefined,
    os: d.os,
    affected: d.impact === "baixo" ? "pessoa" : d.impact,
    urgency: d.urgency,
    tried: d.tried,
    triedAsked: d.tried.length > 0,
    since: d.since,
    deadline: d.deadline,
    ticketId:
      d.ticketId && /^(INC|REQ)-\d+$/i.test(d.ticketId)
        ? d.ticketId.toUpperCase()
        : null,
    // O resumo do modelo vale como síntese do caso; no modo demo montamos em código.
    summary: null,
  });
  if (editing) {
    // Correção explícita do rascunho: vale mesmo que repita campos.
    if (d.title) facts.title = d.title;
    if (d.description.length > 9) facts.problem = d.description;
  }
  const dec: Decision = { ...d, intent };

  if (intent === "transfer") {
    const body = await transfer(c.id, "solicitação do funcionário", { facts });
    return finish(
      {
        intent: "transfer",
        body,
        facts,
        done: true,
        rules: ["Transferência solicitada"],
        reason: "Solicitação explícita do funcionário.",
      },
      meta,
    );
  }
  if (intent === "outside")
    return finish(
      {
        intent: "outside",
        body: "Posso ajudar com assuntos de TI. Para esse tema, procure a área responsável.",
        facts: carry,
        done: carryDone,
        rules: ["Escopo restrito a TI"],
        reason: "O assunto não é de TI.",
        confidence: d.confidence,
      },
      meta,
    );
  if (["list", "update", "reopen"].includes(intent) && d.aboutOtherPerson)
    return finish(
      {
        intent: "denied",
        denied: true,
        body: "Só posso informar chamados abertos por você.",
        facts: carry,
        done: carryDone,
        rules: ["Consulta restrita ao proprietário"],
        reason: "Chamados de outras pessoas não são consultados.",
      },
      meta,
    );
  if (intent === "unclear" && d.confidence < 0.55) {
    const body = await transfer(c.id, "classificação com baixa confiança", {
      facts,
      confidence: d.confidence,
    });
    return finish(
      {
        intent: "unclear",
        body,
        facts,
        done: true,
        confidence: d.confidence,
        rules: ["Baixa confiança"],
        reason: "A solicitação não pôde ser classificada com segurança.",
      },
      meta,
    );
  }
  if (intent === "unclear")
    return finish(
      {
        intent: "unclear",
        body:
          d.answer || "Descreva sua dúvida de TI ou escolha uma opção rápida.",
        facts: carry,
        done: carryDone,
        confidence: d.confidence,
        rules: [],
        reason: "Conversa social ou pedido sem problema de TI.",
      },
      meta,
    );
  if (intent === "list") {
    const owned = await cache.list(userId);
    const own = dec.ticketId ? owned.find((x) => x.id === dec.ticketId) : null;
    if (own) return finish(showTicket(own, facts), meta);
    return finish({ ...listOut(owned, prev), confidence: d.confidence }, meta);
  }
  if (intent === "update" || intent === "reopen")
    return finish(
      { ...(await ticketAction(turn, facts, dec)), confidence: d.confidence },
      meta,
    );
  if (intent === "knowledge")
    return finish(
      {
        ...(await knowledgeFlow(turn, facts, dec, reuseArticle ?? undefined)),
        confidence: d.confidence,
      },
      meta,
    );
  return finish(
    { ...(await createFlow(turn, facts)), confidence: d.confidence },
    meta,
  );
}

const YES =
  /^(?:sim|ok|isso|beleza|confirmo|confirmar|criar|vai|pode)(?:[,\s]+(?:pode(?: sim)?(?: criar| confirmar| abrir)?|por favor|mesmo|crie|confirma))?[.!\s]*$/i;
const NO =
  /^(?:n[aã]o|deixa|cancela|cancelar|esquece)(?:[,\s]+(?:deixa(?: pra l[aá]| assim)?|obrigad[oa]|precisa|cancela|esquece))?[.!\s]*$/i;
/**
 * Mensagem livre com rascunho pendente: o chat não trava. "sim" confirma,
 * "não" cancela, correções refazem o rascunho e outro assunto pergunta se a
 * pessoa quer descartar o rascunho.
 */
async function draftTurn(
  userId: string,
  c: typeof conversations.$inferSelect,
  text: string,
  cache: TurnCache,
  started: number,
) {
  const draft = JSON.parse(c.draft!) as Draft;
  const t = text.trim();
  if (YES.test(t)) return finishDraft(userId, c, "confirm", started, false);
  if (NO.test(t) || /^descartar/i.test(t)) {
    if (/^descartar e continuar$/i.test(t)) {
      // Descarta e responde ao assunto novo que ficou guardado.
      const held = String((await lastAgentTrace(c.id)).held ?? "");
      await saveDraft(c.id, null);
      const fresh = { ...c, draft: null };
      if (held) return textTurn(userId, fresh, held, cache, started, true);
    }
    return finishDraft(userId, c, "cancel", started, false);
  }
  const trace = await lastAgentTrace(c.id);
  if (/^manter rascunho$/i.test(t))
    return emit(
      c.id,
      "Mantive o rascunho. Confirme, edite ou cancele quando quiser.",
      {
        intent: "ack",
        tools: [],
        facts: factsFrom(trace.facts),
        draft: draft,
        rules: ["Rascunho preservado"],
        reason: "O funcionário manteve o rascunho.",
      },
      started,
    );
  const prev = factsFrom(trace.facts);
  const turn: Turn = { userId, c, text, cache, rounds: 0 };
  const others = (
    await db.select().from(users).where(eq(users.role, "employee"))
  ).filter((u) => u.id !== userId);
  const history = [
    `agent: rascunho pendente: ${draft.title ?? draft.ticketId}`,
    `employee: ${text}`,
  ];
  const {
    decision: d,
    mode,
    llm,
  } = await decide(
    userId,
    text,
    history,
    {
      facts: prev,
      continuing: false,
      knowledgeBefore: false,
      thread: [],
      otherNames: others.map((u) => u.name.split(" ")[0]),
      editing: c.draft,
    },
    cache,
  );
  const meta = { tools: cache.used, mode, llm };
  const keep = (o: Out) => emitOut(c.id, o, meta, started);
  // Outro assunto: não perde o rascunho sem perguntar.
  if (d.topicChange || draft.action === "reopen")
    return emit(
      c.id,
      `Você tem um rascunho pendente (${draft.title ?? draft.ticketId}). Quer descartá-lo e tratar este outro assunto?`,
      {
        intent: "clarify",
        tools: cache.used,
        quick: ["Descartar e continuar", "Manter rascunho"],
        held: text,
        draft,
        facts: prev,
        rules: ["Rascunho pendente: confirmar antes de descartar"],
        reason: "A mensagem parece de outro assunto.",
        mode,
        llm: llm ?? undefined,
      },
      started,
    );
  if (draft.action === "update" && draft.ticketId) {
    const own = await ticketService.get(userId, draft.ticketId);
    if (own) {
      const note = (d.description.length > 9 ? d.description : t).trim();
      const next = await saveTicketDraft(c.id, own, "update", note);
      return keep({
        intent: "update",
        body: `Atualizei o rascunho do ${own.id} com o seu texto. Confira antes de confirmar.`,
        draft: next,
        dueAt: next.dueAt,
        facts: { ...prev, ticketId: own.id },
        cls: {
          type: own.type,
          category: own.category,
          impact: own.impact,
          urgency: own.urgency,
          priority: own.priority,
        },
        rules: ["Confirmação obrigatória", "Rascunho corrigido"],
        reason: "Correção aplicada ao rascunho.",
      });
    }
  }
  // Correção de um rascunho de abertura: os fatos novos valem mais que os antigos.
  const facts = mergeFacts(prev, {
    os: d.os,
    affected: d.impact === "baixo" ? "pessoa" : d.impact,
    urgency: d.urgency,
    tried: d.tried,
    triedAsked: d.tried.length > 0,
    since: d.since,
    deadline: d.deadline,
    category: d.category,
    type: d.type,
  });
  // Título pedido pela pessoa vale ao pé da letra; o modelo não o reescreve.
  const asked = text.match(
    /t[ií]tulo\s*(?:para|:|=|seja)\s*["“']?(.+?)["”']?\s*$/i,
  )?.[1];
  if (asked) facts.title = cleanTitle(asked, 80);
  if (
    /descri[cç][aã]o|problema (?:é|foi)/i.test(text) &&
    d.description.length > 9
  )
    facts.problem = d.description;
  await saveDraft(c.id, null);
  const out = await createFlow(
    turn,
    { ...facts, checked: true },
    undefined,
    "Atualizei o rascunho com a sua correção.",
  );
  return keep({ ...out, confidence: d.confidence });
}
