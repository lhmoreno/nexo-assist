"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Headphones,
  LogOut,
  MessageCircle,
  Send,
  UserRound,
  Search,
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  X,
  KeyRound,
  RotateCcw,
  ChevronRight,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "./ui/button";
import { shortDate, subcategory } from "../lib/intake";
import { humanElapsed } from "../lib/rules";
type User = {
  id: string;
  name: string;
  email: string;
  role: "employee" | "analyst";
};
type TicketData = {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueAt: number;
  category: string;
  description: string;
  createdAt: number;
  updatedAt: number;
};
type Conversation = {
  id: string;
  status: "agent" | "waiting" | "analyst" | "closed";
  messageCount: number;
  draft: string | null;
  employee?: string;
  userId: string;
  analystId: string | null;
  updatedAt: number;
};
type Msg = {
  id: string;
  sender: "employee" | "agent" | "analyst" | "system";
  body: string;
  trace: string | null;
  createdAt: number;
  /** Console do analista: nome de quem escreveu e selo (IA, Suporte N1...). */
  senderName?: string;
  badge?: string;
};
type ListItem = Conversation & {
  employee: string;
  preview?: string;
  unread?: number;
  handoff?: {
    reason: string | null;
    ticketId: string | null;
    dueAt: number | null;
    confidence: number | null;
    queue?: "N1" | "N2" | null;
  } | null;
  online?: boolean;
};
type ChatState = {
  conversation: Conversation;
  messages: Msg[];
  tickets: TicketData[];
  demo?: boolean;
  /** Usuário que o servidor identificou para esta resposta. */
  viewer?: string;
};
async function api<T>(url: string, method = "GET", body?: object): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  if (!r.ok)
    throw Object.assign(new Error(j.error || "Falha na requisição."), {
      status: r.status,
    });
  return j;
}
type SseEvent = { event: string; data: unknown };
/** Lê um corpo text/event-stream e entrega cada evento. */
async function readSse(res: Response, onEvent: (e: SseEvent) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      const event = raw.match(/^event: (.+)$/m)?.[1];
      const data = raw.match(/^data: (.+)$/m)?.[1];
      if (event) onEvent({ event, data: data ? JSON.parse(data) : null });
    }
  }
}
function NexoMark({
  light = false,
  size = 24,
}: {
  light?: boolean;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      className={light ? "text-white" : "text-[#037AF6]"}
    >
      <path
        transform="translate(1.5 3.5)"
        d="M21.763 0.24493l-3.374 1.687c-0.623 0.308-0.973 0.903-0.973 1.631l0 6.293-11.193-9.429c-0.623-0.469-1.372-0.553-2.03-0.245l-3.185 1.631c-0.651 0.322-1.008 0.924-1.008 1.673l0 15.218c0 1.477 1.526 2.289 2.716 1.785l3.073-1.617c0.693-0.322 1.057-0.952 1.057-1.722l0-7.7 11.732 10.591c0.602 0.546 1.421 0.679 2.086 0.364l2.786-1.505c0.602-0.315 0.938-0.931 0.938-1.68l0-15.288c0-1.463-1.505-2.275-2.625-1.687z"
        fill="currentColor"
      />
    </svg>
  );
}
function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <div
      className={`flex items-center gap-2.5 text-[17px] font-bold ${dark ? "text-white" : "text-[#1B2431]"}`}
    >
      <NexoMark light={dark} />
      <span>Nexo Assist</span>
    </div>
  );
}
function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [email, setEmail] = useState("ana.paula@nexo.com"),
    [password, setPassword] = useState("demo"),
    [remember, setRemember] = useState(true),
    [showPassword, setShowPassword] = useState(false),
    [dialog, setDialog] = useState<"privacy" | "password" | null>(null),
    [metrics, setMetrics] = useState<{
      firstResponseSeconds: number | null;
      resolvedWithoutQueuePercent: number | null;
      analystsOnline: number;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const loadMetrics = async () => {
      try {
        const next = await api<NonNullable<typeof metrics>>("/api/metrics");
        if (active) setMetrics(next);
      } catch {
        if (active) setMetrics(null);
      }
    };
    void loadMetrics();
    const timer = setInterval(loadMetrics, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const firstResponse =
    metrics?.firstResponseSeconds == null
      ? "—"
      : metrics.firstResponseSeconds === 0
        ? "<1 s"
        : metrics.firstResponseSeconds < 60
          ? `${metrics.firstResponseSeconds} s`
          : `${Math.round(metrics.firstResponseSeconds / 60)} min`;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ user: User }>("/api/auth", "POST", {
        email,
        password,
        remember,
      });
      onLogin(r.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-h-screen bg-white lg:grid lg:grid-cols-[minmax(0,800fr)_minmax(0,640fr)]">
      <section className="flex min-h-[620px] flex-col justify-between bg-[#1B2431] px-8 py-10 text-white lg:min-h-screen lg:px-16 lg:pb-12">
        <Logo dark />
        <div className="w-full max-w-[650px]">
          <div className="text-[13.5px] font-medium text-white/55">
            Service desk de TI da Nexo
          </div>
          <h1 className="font-display mt-5 max-w-[640px] text-[48px] leading-[1.04] tracking-[-.025em] md:text-[54px]">
            Seu problema de TI, resolvido em uma conversa.
          </h1>
          <p className="mt-5 max-w-[520px] text-[16px] leading-[1.55] text-white/65">
            Descreva o que está acontecendo. O assistente consulta seus
            chamados, busca na central de ajuda e chama um analista quando
            precisa.
          </p>
          <div className="ml-0 mt-9 max-w-[500px] rounded-[14px] border border-white/15 bg-white/[.04] p-[18px] lg:ml-24">
            <div className="ml-auto max-w-[355px] rounded-[8px] bg-white px-3 py-2 text-[13px] text-[#1B2431]">
              Meu notebook não conecta na VPN. Erro 809.
            </div>
            <div className="mt-3 text-[12px] font-semibold text-white/80">
              Nexo Assist{" "}
              <span className="ml-2 font-normal text-white/45">
                consultou seus chamados · criou um chamado
              </span>
            </div>
            <div className="mt-1 rounded-[8px] bg-white/10 p-3 text-[13px] leading-5 text-white">
              Pronto: abri o chamado com prioridade alta. Um analista fala com
              você em até 4 h úteis.
            </div>
            <div className="mt-2 inline-flex items-center gap-2 rounded-[8px] bg-white px-3 py-2 text-[12px] text-[#3D4656]">
              <span className="size-[7px] rounded-full bg-[#00BD6C]" />
              <strong className="text-[#1B2431]">INC-20517</strong>
              Rede e VPN · Alta · em até 4 h
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-4 border-t border-white/15 pt-6">
          <div>
            <strong className="font-display block text-[32px] leading-none">
              {firstResponse}
            </strong>
            <span className="mt-1 block text-[13.5px] text-white/55">
              primeira resposta, em média
            </span>
          </div>
          <div className="border-l border-white/15 pl-5">
            <strong className="font-display block text-[32px] leading-none">
              {metrics?.resolvedWithoutQueuePercent == null
                ? "—"
                : `${metrics.resolvedWithoutQueuePercent}%`}
            </strong>
            <span className="mt-1 block text-[13.5px] text-white/55">
              resolvidos sem fila
            </span>
          </div>
          <div className="border-l border-white/15 pl-5">
            <strong className="font-display flex items-center gap-2 text-[32px] leading-none">
              {metrics?.analystsOnline ?? "—"}
              <span className="size-2 rounded-full bg-[#00BD6C]" />
            </strong>
            <span className="mt-1 block text-[13.5px] text-white/55">
              analistas online agora
            </span>
          </div>
        </div>
      </section>
      <section className="flex min-h-[620px] flex-col justify-between px-8 py-10 lg:min-h-screen lg:px-14">
        <div className="self-end whitespace-nowrap text-right text-[13px] text-[#5B6472]">
          Problema para entrar?{" "}
          <a href="tel:4000" className="font-semibold text-[#0069C7]">
            Ligue no ramal 4000
          </a>
        </div>
        <form onSubmit={submit} className="mx-auto w-full max-w-[380px]">
          <h2 className="font-display text-[40px] leading-none">Entrar</h2>
          <p className="mt-2 text-[15px] text-[#5B6472]">
            Use seu e-mail corporativo e a senha da rede Nexo.
          </p>
          <div className="mt-7 space-y-[18px]">
            <label className="block text-[13.5px] font-medium">
              E-mail corporativo
              <span className="relative mt-2 block">
                <Mail
                  size={16}
                  className="pointer-events-none absolute left-3.5 top-3.5 text-[#5B6472]"
                />
                <input
                  autoComplete="username"
                  className="h-11 w-full rounded-[8px] border border-[#E6E8EC] pl-10 pr-3 text-[14.5px]"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </span>
            </label>
            <div className="text-[13.5px] font-medium">
              <div className="flex items-center justify-between">
                <label htmlFor="nexo-password">Senha</label>
                <button
                  type="button"
                  className="text-[#0062C4]"
                  onClick={() => setDialog("password")}
                >
                  Esqueci minha senha
                </button>
              </div>
              <div className="relative mt-2">
                <LockKeyhole
                  size={16}
                  className="pointer-events-none absolute left-3.5 top-3.5 text-[#0062C4]"
                />
                <input
                  id="nexo-password"
                  autoComplete="current-password"
                  className="h-11 w-full rounded-[8px] border border-[#E6E8EC] pl-10 pr-11 text-[14.5px]"
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-2 flex size-[30px] items-center justify-center rounded-md text-[#5B6472] hover:bg-[#F6F7F9]"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <label className="flex items-center gap-2 text-[13px] text-[#3D4656]">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />{" "}
              Manter conectado neste computador
            </label>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-[#C4161D]">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="mt-7 h-11 w-full rounded-[10px] bg-[#0062C4] text-[15.5px] hover:bg-[#0071D6]"
            disabled={busy}
          >
            {busy ? "Entrando..." : "Entrar"} <ArrowRight size={16} />
          </Button>
          <div className="mt-5 border-t border-[#E6E8EC] pt-4" />
        </form>
        <div className="flex justify-between gap-2 text-[12px] text-[#5B6472]">
          <span>© 2026 Nexo · Service desk de TI</span>
          <button
            type="button"
            onClick={() => setDialog("privacy")}
            className="hover:text-[#0062C4] hover:underline"
          >
            Privacidade e uso de dados
          </button>
        </div>
      </section>
      {dialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B2431]/55 p-5"
          onClick={() => setDialog(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={
              dialog === "privacy"
                ? "Privacidade e uso de dados"
                : "Ajuda com a senha"
            }
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] rounded-[14px] bg-white p-6 text-[#1B2431] shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <h2 className="font-display text-[28px]">
                {dialog === "privacy"
                  ? "Privacidade e uso de dados"
                  : "Ajuda com a senha"}
              </h2>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setDialog(null)}
              >
                <X size={20} />
              </button>
            </div>
            {dialog === "privacy" ? (
              <div className="mt-4 space-y-3 text-[14px] leading-6 text-[#3D4656]">
                <p>
                  Esta demonstração guarda usuários, conversas e chamados em
                  SQLite local. Cada funcionário só pode consultar e alterar
                  seus próprios chamados.
                </p>
                <p>
                  A sessão usa um cookie protegido contra leitura por
                  JavaScript. Ao sair, a sessão é revogada. Quando configurado,
                  o modelo de IA recebe a mensagem e o contexto recente
                  necessários para responder; a chave fica somente no servidor.
                </p>
              </div>
            ) : (
              <p className="mt-4 text-[14px] leading-6 text-[#3D4656]">
                Neste ambiente de demonstração, os usuários de exemplo entram
                com qualquer senha não vazia. Não há redefinição de senha; em
                produção, a autenticação seria feita pelo provedor corporativo.
              </p>
            )}
            <Button
              type="button"
              className="mt-6"
              onClick={() => setDialog(null)}
            >
              Entendi
            </Button>
          </section>
        </div>
      )}
    </div>
  );
}
function Trace({ raw }: { raw: string | null }) {
  if (!raw) return null;
  let t: Record<string, unknown>;
  try {
    t = JSON.parse(raw);
  } catch {
    return null;
  }
  const intents: Record<string, string> = {
    knowledge: "Dúvida (central de ajuda)",
    list: "Consulta de chamados",
    create: "Abertura de chamado",
    update: "Atualização de chamado",
    reopen: "Reabertura de chamado",
    transfer: "Transferência para analista",
    outside: "Fora do escopo de TI",
    unclear: "Não entendido",
    clarify: "Pergunta de esclarecimento",
    cancel: "Cancelamento",
    denied: "Consulta negada (outro proprietário)",
    edit: "Edição de rascunho",
    ack: "Encerramento do assunto",
    error: "Erro",
  };
  const cond = (label: string, v: string) => (v ? [[label, v]] : []);
  const check = (t.articleCheck ?? null) as {
    reason: string;
    candidates: { title: string; score: number }[];
  } | null;
  const llm = t.llm as
    | {
        calls: number;
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
      }
    | undefined;
  const rows = [
    ["Intenção", intents[String(t.intent)] || t.intent || "Não informada"],
    ...cond(
      "Tipo e categoria",
      [t.type, t.category].filter(Boolean).join(" · "),
    ),
    ...cond(
      "Impacto e urgência",
      [t.impact, t.urgency].filter(Boolean).join(" · "),
    ),
    ...cond("Prioridade", String(t.priority || "")),
    [
      "Confiança",
      typeof t.confidence === "number"
        ? `${Math.round(t.confidence * 100)}%`
        : "Não informada",
    ],
    ["Ferramentas", ((t.tools as string[]) || []).join(", ") || "Nenhuma"],
    ["Resultados", ((t.results as string[]) || []).join("; ") || "Nenhum"],
    [
      "Artigo da central de ajuda",
      check
        ? `${check.reason}${check.candidates.length ? ` Candidatos: ${check.candidates.map((c) => `${c.title} (${c.score})`).join("; ")}.` : ""}`
        : "Não consultada nesta resposta",
    ],
    ["Regras", ((t.rules as string[]) || []).join("; ") || "Nenhuma"],
    ["Próxima ação", String(t.next || "—")],
    ["Justificativa", t.reason || "Sem justificativa registrada"],
    [
      "Tempo",
      typeof t.executionMs === "number"
        ? `${t.executionMs} ms`
        : "Não informado",
    ],
    [
      "Chamadas ao LLM",
      llm
        ? `${llm.calls} chamada${llm.calls === 1 ? "" : "s"} · ${llm.totalTokens} tokens (${llm.inputTokens} entrada, ${llm.outputTokens} saída)`
        : t.mode === "demo"
          ? "Modo demo: sem LLM"
          : "Nenhuma: decidido por regras",
    ],
    ["Erros", ((t.errors as string[]) || []).join("; ") || "Nenhum"],
  ];
  const toolNames: Record<string, string> = {
    "ticketService.list": "consultou seus chamados",
    listTickets: "consultou seus chamados",
    searchKnowledge: "buscou na central de ajuda",
    "ticketService.get": "consultou o chamado",
    ticketService: "executou no serviço de chamados",
  };
  const actions = ((t.tools as string[]) || []).map((x) => toolNames[x] || x);
  if (t.priority && t.intent === "create")
    actions.push("classificou a prioridade");
  if (t.draft) actions.push("montou o rascunho");
  if (actions.length === 0) actions.push("classificou a solicitação");
  return (
    <details className="mb-2 max-w-[600px] text-[12.5px] text-[#5B6472]">
      <summary className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md py-1">
        <span className="font-semibold text-[#1B2431]">Nexo Assist</span>
        {actions.slice(0, 3).map((x, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            <Check size={12} />
            {x}
          </span>
        ))}
        <span className="ml-1 inline-flex items-center gap-1 text-[#0069C7]">
          Detalhes <ChevronDown size={12} />
        </span>
      </summary>
      <dl className="mt-2 grid gap-2 rounded-[10px] border border-[#E6E8EC] bg-white p-3 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={String(k)}>
            <dt className="font-semibold">{String(k)}</dt>
            <dd className="mt-0.5 break-words">{String(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
function TicketCard({
  ticket,
  onClick,
}: {
  ticket: TicketData;
  onClick?: () => void;
}) {
  const [now] = useState(() => Date.now());
  const overdue =
    ticket.dueAt < now &&
    !["Resolvido", "Fechado", "Aprovado"].includes(ticket.status);
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className="w-full rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:border-blue-400 disabled:cursor-default"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold text-blue-600">{ticket.id}</span>
        <span
          className={
            "rounded px-2 py-0.5 text-[11px] " +
            (overdue ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600")
          }
        >
          {overdue ? "Vencido" : ticket.status}
        </span>
      </div>
      <div className="mt-1 text-sm font-medium text-slate-800">
        {ticket.title}
      </div>
      <div className="mt-2 flex justify-between text-xs text-slate-500">
        <span>{ticket.category}</span>
        <span>{ticket.priority}</span>
      </div>
    </button>
  );
}
function traceOf(raw: string | null): Record<string, unknown> {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
function TicketSelector({
  tickets,
  onSelect,
}: {
  tickets: TicketData[];
  onSelect?: (id: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="mt-2 max-w-[600px] overflow-hidden rounded-[14px] border border-[#E6E8EC] bg-white shadow-[0_2px_8px_#1B243108]">
      {tickets.map((t) => (
        <button
          key={t.id}
          disabled={!onSelect}
          onClick={() => {
            setPicked(t.id);
            onSelect?.(t.id);
          }}
          className={`flex min-h-[46px] w-full items-center gap-3 border-b border-[#E6E8EC] px-4 text-left last:border-0 hover:bg-[#0062C40A] ${picked === t.id ? "bg-[#0062C40D]" : ""}`}
        >
          <span
            className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${picked === t.id ? "border-[#0062C4]" : "border-[#C7CDD5]"}`}
          >
            {picked === t.id && (
              <span className="size-2 rounded-full bg-[#0062C4]" />
            )}
          </span>
          <span className="w-[76px] shrink-0 text-[12.5px] font-medium text-[#5B6472]">
            {t.id}
          </span>
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
            {t.title}
          </span>
          <span className="hidden w-[140px] shrink-0 items-center gap-1.5 text-[12px] text-[#5B6472] sm:inline-flex">
            <span
              className={`size-1.5 rounded-full ${t.status === "Aprovado" || t.status === "Resolvido" ? "bg-[#00BD6C]" : t.status === "Aguardando analista" ? "bg-[#F5A500]" : "bg-[#0285F7]"}`}
            />
            <span className="truncate">{t.status}</span>
          </span>
          <span className="hidden w-[52px] shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums text-[#5B6472] md:block">
            {shortDate(t.createdAt)}
          </span>
        </button>
      ))}
    </div>
  );
}
function TicketDetail({
  ticket,
  onTransfer,
  onAddInfo,
}: {
  ticket: TicketData;
  onTransfer?: () => void;
  onAddInfo?: () => void;
}) {
  const [now] = useState(() => Date.now());
  const overdue =
    ticket.dueAt < now &&
    !["Resolvido", "Fechado", "Aprovado"].includes(ticket.status);
  return (
    <div className="mt-2 max-w-[600px] overflow-hidden rounded-[14px] border border-[#E6E8EC] bg-white shadow-[0_2px_8px_#1B243108]">
      <div className="px-[18px] pt-4 pb-3">
        <div className="flex items-center justify-between gap-2 text-[12.5px] text-[#5B6472]">
          <span>Chamado · {ticket.id}</span>
          <span className={overdue ? "font-medium text-[#946300]" : ""}>
            {overdue ? "● Prazo vencido" : ticket.status}
          </span>
        </div>
        <h3 className="mt-2 text-[18px] font-semibold leading-6">
          {ticket.title}
        </h3>
        <p className="mt-1 whitespace-pre-line text-[13.5px] leading-5 text-[#3D4656]">
          {ticket.description}
        </p>
      </div>
      <div className="mx-[18px] grid grid-cols-2 gap-3 border-t border-[#E6E8EC] py-3 text-[13px] sm:grid-cols-4">
        <div>
          <span className="block text-[#8E8E8E]">Categoria</span>
          {[
            ticket.category,
            subcategory(
              ticket.category,
              `${ticket.title} ${ticket.description}`,
            ),
          ]
            .filter(Boolean)
            .join(" › ")}
        </div>
        <div>
          <span className="block text-[#8E8E8E]">Prioridade</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`size-1.5 rounded-full ${priorityDot[ticket.priority] || "bg-[#8E8E8E]"}`}
            />
            {ticket.priority}
          </span>
        </div>
        <div>
          <span className="block text-[#8E8E8E]">Aberto em</span>
          {shortDate(ticket.createdAt, true)}
        </div>
        <div>
          <span className="block text-[#8E8E8E]">Última atualização</span>
          <span className={overdue ? "font-medium text-[#946300]" : ""}>
            há {humanElapsed(now - ticket.updatedAt)}
            {overdue ? " · prazo vencido" : ""}
          </span>
        </div>
      </div>
      {(onTransfer || onAddInfo) && (
        <div className="flex flex-wrap gap-2 border-t border-[#E6E8EC] bg-[#F6F7F9] px-[18px] py-2">
          {onTransfer && (
            <Button variant="outline" size="sm" onClick={onTransfer}>
              Falar com um analista
            </Button>
          )}
          {onAddInfo && (
            <Button variant="outline" size="sm" onClick={onAddInfo}>
              Adicionar informação
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
type DraftView = {
  action: "create" | "update" | "reopen";
  type?: "INC" | "REQ";
  title?: string;
  description?: string;
  category?: string;
  impact?: string;
  urgency?: string;
  ticketId?: string;
  priority?: string;
  dueAt?: number;
};
const impactText: Record<string, string> = {
  empresa: "Toda a empresa",
  equipe: "Sua equipe",
  pessoa: "Somente você",
  baixo: "Sem impacto relevante",
};
const priorityDot: Record<string, string> = {
  Crítica: "bg-[#C4161D]",
  Alta: "bg-[#F5A500]",
  Média: "bg-[#0285F7]",
  Baixa: "bg-[#8E8E8E]",
};
/** Como o rascunho terminou, olhando as respostas seguintes do agente. */
function draftOutcome(msgs: Msg[], from: number): string | undefined {
  for (const m of msgs.slice(from + 1)) {
    if (m.sender !== "agent") continue;
    const t = traceOf(m.trace) as {
      intent?: string;
      ticket?: { id: string };
      draft?: unknown;
      done?: boolean;
    };
    if (t.intent === "cancel") return "Cancelado";
    if (t.ticket && t.done) {
      const verb = {
        create: "Criado",
        update: "Atualizado",
        reopen: "Reaberto",
      }[t.intent as "create"];
      if (verb) return `${verb} · ${t.ticket.id}`;
    }
    // Um novo rascunho ou a edição tomou o lugar deste.
    if (t.draft || t.intent === "edit") return "Substituído";
  }
  return undefined;
}
function DraftCard({
  draft,
  priority,
  due,
  active,
  outcome,
  onConfirm,
  onEdit,
  onCancel,
  shortcut,
}: {
  draft: DraftView;
  priority: unknown;
  due?: number;
  active: boolean;
  shortcut?: string;
  /** Selo do rascunho já encerrado: "Criado · INC-123", "Cancelado"... */
  outcome?: string;
  onConfirm: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  const level = String(priority || draft.priority || "");
  const when = due ?? draft.dueAt;
  const head =
    draft.action === "create"
      ? `Novo chamado · ${draft.type === "REQ" ? "Requisição" : "Incidente"}`
      : draft.action === "update"
        ? `Atualização de chamado · ${draft.ticketId}`
        : `Reabertura de chamado · ${draft.ticketId}`;
  return (
    <div className="mt-2 max-w-[600px] overflow-hidden rounded-[14px] border border-[#E6E8EC] bg-white shadow-[0_2px_8px_#1B243108]">
      <div className="px-[18px] pb-3 pt-4">
        <div className="text-[12.5px] text-[#5B6472]">
          {head} · Rascunho{" "}
          <span className="float-right text-[#946300]">
            ● {active ? "Aguardando confirmação" : (outcome ?? "Encerrado")}
          </span>
        </div>
        <h3 className="mt-2 text-[18px] font-semibold leading-6">
          {draft.title || draft.ticketId}
        </h3>
        {draft.description && (
          <p className="mt-1 whitespace-pre-line text-[13.5px] leading-5 text-[#3D4656]">
            {draft.action === "update" ? "Nova informação: " : ""}
            {draft.description}
          </p>
        )}
      </div>
      <div className="mx-[18px] grid grid-cols-2 gap-3 border-t border-[#E6E8EC] py-3 text-[13px] sm:grid-cols-3">
        <div>
          <span className="block text-[#8E8E8E]">Categoria</span>
          {draft.category || "—"}
        </div>
        <div>
          <span className="block text-[#8E8E8E]">Prioridade</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`size-1.5 rounded-full ${priorityDot[level] || "bg-[#8E8E8E]"}`}
            />
            {level || "—"}
          </span>
          {when && (
            <span className="text-[#5B6472]">
              {" "}
              · resposta até{" "}
              {new Date(when).toLocaleDateString("pt-BR") ===
              new Date().toLocaleDateString("pt-BR")
                ? new Date(when).toLocaleTimeString("pt-BR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : new Date(when).toLocaleString("pt-BR", {
                    weekday: "short",
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
            </span>
          )}
        </div>
        <div>
          <span className="block text-[#8E8E8E]">Afetados</span>
          {impactText[draft.impact || ""] || draft.impact || "—"}
        </div>
      </div>
      {active && (
        <div className="flex flex-wrap gap-2 border-t border-[#E6E8EC] bg-[#F6F7F9] px-2 py-2">
          <Button size="sm" onClick={onConfirm}>
            Confirmar <Check size={13} />
            {shortcut && (
              <kbd className="ml-1 rounded bg-white/20 px-1 text-[10.5px] font-medium">
                {shortcut}
              </kbd>
            )}
          </Button>
          {draft.action !== "reopen" && (
            <Button variant="outline" size="sm" onClick={onEdit}>
              Editar
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancelar
          </Button>
          <span className="ml-auto self-center pr-2 text-[11px] text-[#5B6472]">
            Nenhuma alteração sem confirmar
          </span>
        </div>
      )}
    </div>
  );
}
const clock = (t: number) =>
  new Date(t).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
/** Resumo da transferência: fixado no topo da conversa, só para analistas. */
function HandoffSummary({ m }: { m: Msg }) {
  const [title, ...lines] = m.body.split("\n");
  return (
    <div className="rounded-[10px] border border-[#F5A500] bg-[#FFF8E8] px-4 py-3 text-[13px] leading-5 text-[#1B2431]">
      <div className="mb-1 flex items-center gap-1.5 font-semibold text-[#946300]">
        <Headphones size={14} /> {title}
        <span className="ml-auto text-[11px] font-normal">
          visível só para analistas
        </span>
      </div>
      {lines.map((l) => {
        const [k, ...v] = l.split(": ");
        return (
          <div key={l}>
            <strong>{k}:</strong> {v.join(": ")}
          </div>
        );
      })}
    </div>
  );
}
function Message({ m, analyst = false }: { m: Msg; analyst?: boolean }) {
  const own = m.sender === "employee";
  const trace = traceOf(m.trace);
  if (m.sender === "system" && trace.kind === "handoff")
    return analyst ? (
      <div className="flex items-center gap-3 py-1 text-[12px] text-[#5B6472]">
        <span className="h-px flex-1 bg-[#DDE1E7]" />
        <span className="inline-flex items-center gap-1.5">
          <ArrowRight size={13} /> Transferida para{" "}
          {trace.queue === "N2" ? "Suporte N2" : "Suporte N1"} ·{" "}
          {clock(m.createdAt)}
        </span>
        <span className="h-px flex-1 bg-[#DDE1E7]" />
      </div>
    ) : null;
  // No console, avisos de sistema viram divisórias centralizadas.
  if (analyst && m.sender === "system")
    return (
      <div className="flex items-center gap-3 py-1 text-[12px] text-[#5B6472]">
        <span className="h-px flex-1 bg-[#DDE1E7]" />
        <span className="inline-flex items-center gap-1.5">
          <Headphones size={13} /> {m.body} · {clock(m.createdAt)}
        </span>
        <span className="h-px flex-1 bg-[#DDE1E7]" />
      </div>
    );
  // Funcionário: as próprias mensagens à direita. Console: as do funcionário à esquerda.
  const right = analyst ? !own : own;
  const label = analyst
    ? m.sender === "employee"
      ? m.senderName || "Funcionário"
      : m.sender === "agent"
        ? "Nexo Assist"
        : m.senderName || "Analista"
    : own
      ? "Você"
      : m.sender === "agent"
        ? "Nexo Assist"
        : m.sender === "analyst"
          ? "Analista"
          : "Sistema";
  return (
    <div className={"flex " + (right ? "justify-end" : "justify-start")}>
      <div
        className={
          "min-w-0 max-w-[600px] " + (right && !analyst ? "" : "w-full")
        }
      >
        {(m.sender !== "agent" || analyst) && (
          <div
            className={
              "mb-1 flex items-center gap-1.5 text-[12px] text-[#5B6472] " +
              (right ? "justify-end" : "")
            }
          >
            <span
              className={analyst && !own ? "font-medium text-[#1B2431]" : ""}
            >
              {label}
            </span>
            {analyst && m.badge && (
              <span
                className={
                  "rounded px-1.5 py-px text-[10.5px] font-semibold " +
                  (m.sender === "agent"
                    ? "bg-[#DCE9F7] text-[#0062C4]"
                    : "bg-[#DDF3E6] text-[#00804A]")
                }
              >
                {m.badge}
              </span>
            )}
            {!analyst && <span>· {clock(m.createdAt)}</span>}
          </div>
        )}
        {m.sender === "agent" && !analyst && <Trace raw={m.trace} />}
        <div
          className={
            "whitespace-pre-line rounded-[10px] px-4 py-3 text-[14.5px] leading-[1.5] " +
            (own && !analyst
              ? "bg-[#1B2431] text-white"
              : m.sender === "system"
                ? "bg-[#EDEDED] text-[#5B6472]"
                : analyst && m.sender === "agent"
                  ? "bg-[#E6EFFA] text-[#1B2431]"
                  : analyst && m.sender === "analyst"
                    ? "bg-[#E3F4EA] text-[#1B2431]"
                    : "border border-[#E6E8EC] bg-white text-[#1B2431]")
          }
        >
          {m.body}
          {analyst && (
            <span className="ml-3 whitespace-nowrap text-[11px] text-[#8E8E8E]">
              {clock(m.createdAt)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
function Shell({
  user,
  onLogout,
  view,
  onView,
  children,
}: {
  user: User;
  onLogout: () => void;
  view: "chat" | "profile";
  onView: (view: "chat" | "profile") => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen bg-white">
      <aside className="hidden h-screen w-[232px] shrink-0 flex-col border-r border-[#E6E8EC] bg-white px-[14px] pb-4 pt-4 md:flex">
        <div className="px-2">
          <Logo />
        </div>
        <div className="mt-5 space-y-[2px]">
          <button
            onClick={() => onView("chat")}
            className={`flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-[13.5px] ${view === "chat" ? "bg-[#0285F712] font-medium text-[#0069C7]" : "text-[#3D4656] hover:bg-[#F6F7F9]"}`}
          >
            <MessageCircle size={16} /> Atendimento
          </button>
          <button
            onClick={() => onView("profile")}
            className={`flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-[13.5px] ${view === "profile" ? "bg-[#0285F712] font-medium text-[#0069C7]" : "text-[#3D4656] hover:bg-[#F6F7F9]"}`}
          >
            <UserRound size={16} /> Meu perfil
          </button>
        </div>
        <div className="mt-auto border-t border-[#E6E8EC] pt-3">
          <div className="flex items-center gap-2.5 px-2">
            <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-[#0285F712] text-[12px] font-semibold text-[#0069C7]">
              {user.name
                .split(" ")
                .map((x) => x[0])
                .slice(0, 2)
                .join("")}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold">
                {user.name}
              </div>
              <div className="truncate text-[11px] text-[#5B6472]">
                {user.email}
              </div>
            </div>
          </div>
          <button
            onClick={onLogout}
            className="mt-3 flex h-[34px] items-center gap-2.5 rounded-[8px] px-2.5 text-[13px] text-[#3D4656] hover:bg-[#F6F7F9]"
          >
            <LogOut size={16} /> Sair
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
function Profile({ user }: { user: User }) {
  const [sent, setSent] = useState(false);
  return (
    <div className="h-screen bg-white">
      <header className="flex h-16 items-center border-b border-[#E6E8EC] px-8 text-[13px] text-[#5B6472]">
        Service desk de TI <span className="px-2">›</span>
        <strong className="font-medium text-[#1B2431]">Meu perfil</strong>
      </header>
      <div className="mx-auto max-w-[600px] px-5 pt-16">
        <h1 className="font-display text-[36px]">Meu perfil</h1>
        <p className="mt-1 text-[14px] text-[#5B6472]">
          Seus dados de acesso ao service desk de TI.
        </p>
        <div className="mt-8 overflow-hidden rounded-[14px] border border-[#E6E8EC] shadow-[0_2px_8px_#1B243108]">
          <div className="grid grid-cols-[140px_1fr] border-b border-[#E6E8EC] p-4 text-[14px]">
            <span className="text-[#5B6472]">Nome</span>
            {user.name}
          </div>
          <div className="grid grid-cols-[140px_1fr_auto] items-center p-4 text-[14px]">
            <span className="text-[#5B6472]">E-mail corporativo</span>
            <span className="truncate">{user.email}</span>
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[#5B6472]">
              <LockKeyhole size={13} /> Gerenciado pela TI
            </span>
          </div>
        </div>
        <div className="mt-6 overflow-hidden rounded-[14px] border border-[#E6E8EC] shadow-[0_2px_8px_#1B243108]">
          <div className="flex items-center gap-4 p-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#F6F7F9]">
              <KeyRound size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold">Senha</div>
              <div className="text-[13px] text-[#5B6472]">
                Alterada há 42 dias
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSent(true)}
              disabled={sent}
            >
              <RotateCcw size={14} />{" "}
              {sent ? "Link enviado" : "Redefinir senha"}
            </Button>
          </div>
          <div className="flex items-center gap-2 border-t border-[#E6E8EC] bg-[#F6F7F9] px-4 py-3 text-[13px] text-[#5B6472]">
            <Mail size={14} />
            {sent
              ? `Link de redefinição enviado para ${user.email}.`
              : `Enviaremos um link de redefinição para ${user.email}.`}
          </div>
        </div>
        <p className="mt-6 rounded-[14px] bg-[#F6F7F9] p-4 text-[13px] text-[#5B6472]">
          Ambiente de demonstração: qualquer senha não vazia é aceita para os
          usuários cadastrados, e a redefinição acima é apenas ilustrativa.
        </p>
      </div>
    </div>
  );
}
function Employee({
  user,
  onLogout,
  onSessionLost,
}: {
  user: User;
  onLogout: () => void;
  onSessionLost: () => void;
}) {
  const [state, setState] = useState<ChatState | null>(null),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [view, setView] = useState<"chat" | "profile">("chat"),
    // Resposta em andamento: o que o agente está fazendo e o texto que já chegou.
    [progress, setProgress] = useState<string[]>([]),
    [streamed, setStreamed] = useState(""),
    [pendingText, setPendingText] = useState<string | null>(null),
    [offline, setOffline] = useState<null | { lost: string | null }>(null),
    [attempt, setAttempt] = useState(0);
  const bottom = useRef<HTMLDivElement>(null),
    inputRef = useRef<HTMLInputElement>(null),
    busyRef = useRef(false),
    actRef = useRef<(a: "confirm", t?: string, q?: string) => Promise<void>>(
      async () => {},
    ),
    lastSend = useRef<string | null>(null);
  // O Employee só monta no navegador (depois de checar a sessão), então é seguro ler o navigator.
  const [mac] = useState(
    () =>
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad/.test(navigator.platform),
  );
  const load = useCallback(async () => {
    try {
      const next = await api<ChatState>("/api/chat");
      if (next.viewer !== user.id) return onSessionLost();
      setState(next);
    } catch (e) {
      if ((e as { status?: number }).status === 401) return onSessionLost();
      setError((e as Error).message);
    }
  }, [user.id, onSessionLost]);
  useEffect(() => {
    const start = setTimeout(load, 0);
    return () => clearTimeout(start);
  }, [load]);
  // Canal ao vivo (SSE) no lugar do polling: o servidor empurra o estado quando
  // algo muda (resposta do analista, aviso de sistema, outra aba) e a conexão
  // volta sozinha ao cair. Enquanto o funcionário espera uma resposta, o estado
  // vem pelo canal da própria ação.
  useEffect(() => {
    const ctl = new AbortController();
    let stopped = false,
      fails = 0;
    (async () => {
      while (!stopped) {
        try {
          const res = await fetch("/api/chat/events", {
            signal: ctl.signal,
            headers: { Accept: "text/event-stream" },
          });
          if (res.status === 401) return onSessionLost();
          if (!res.ok || !res.body) throw new Error("canal indisponível");
          await readSse(res, ({ event, data }) => {
            fails = 0;
            setOffline(null);
            if (event !== "state" || busyRef.current) return;
            const next = data as ChatState;
            if (next.viewer !== user.id) return onSessionLost();
            setState(next);
          });
        } catch {
          if (stopped) return;
          fails++;
          // Só avisa depois de a segunda tentativa falhar: quedas rápidas são normais.
          if (fails >= 2) setOffline((o) => o ?? { lost: lastSend.current });
          await new Promise((r) => setTimeout(r, Math.min(1000 * fails, 5000)));
        }
      }
    })();
    return () => {
      stopped = true;
      ctl.abort();
    };
  }, [user.id, onSessionLost, attempt]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [state?.messages.length, progress.length, streamed, busy]);
  const draftOpen =
    !!state?.conversation.draft &&
    state.conversation.draft !== "__processing__" &&
    state.conversation.status === "agent";
  // ⌘↵ / Ctrl+↵ confirma o rascunho pendente.
  useEffect(() => {
    if (!draftOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busyRef.current) {
        e.preventDefault();
        void actRef.current("confirm");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draftOpen]);
  async function act(
    action:
      "send" | "confirm" | "cancel" | "edit" | "select" | "transfer" | "new",
    ticketId?: string,
    quick?: string,
  ) {
    if (busy) return;
    const content = quick || text;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setProgress([]);
    setStreamed("");
    if (action === "send") {
      setPendingText(content);
      lastSend.current = content;
      setText("");
    }
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ action, text: content, ticketId }),
      });
      if (
        !res.ok ||
        !res.headers.get("content-type")?.includes("event-stream")
      ) {
        const j = await res.json().catch(() => ({}));
        if (res.status === 401) return onSessionLost();
        throw Object.assign(new Error(j.error || "Falha na requisição."), {
          api: true,
        });
      }
      let done = false;
      await readSse(res, ({ event, data }) => {
        if (event === "progress")
          setProgress((p) => [...p, (data as { label: string }).label]);
        else if (event === "token")
          setStreamed((t) => t + (data as { text: string }).text);
        else if (event === "done") {
          done = true;
          const next = data as ChatState;
          if (next.viewer !== user.id) return onSessionLost();
          setState(next);
        } else if (event === "error")
          throw Object.assign(
            new Error((data as { message: string }).message),
            {
              api: true,
            },
          );
      });
      if (!done)
        throw new Error("A conexão caiu antes de a resposta terminar.");
      lastSend.current = null;
    } catch (e) {
      if ((e as { api?: boolean }).api) {
        // Erro de regra (limite, mensagem inválida): a mensagem não foi enviada.
        if (action === "send") setText(content);
        setError((e as Error).message);
      } else {
        // Queda de conexão: não dá para saber se o servidor recebeu. Mostra o
        // estado de erro com "Tentar de novo", que confere o que chegou.
        setOffline({ lost: action === "send" ? content : null });
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setPendingText(null);
      setProgress([]);
      setStreamed("");
    }
  }
  useEffect(() => {
    actRef.current = act;
  });
  /** "Tentar de novo": reconecta, confere o que chegou e só reenvia o que faltou. */
  async function retry() {
    const lost = offline?.lost ?? null;
    setOffline(null);
    setAttempt((n) => n + 1);
    try {
      const next = await api<ChatState>("/api/chat");
      setState(next);
      const delivered =
        lost &&
        next.messages
          .slice(-4)
          .some((m) => m.sender === "employee" && m.body === lost);
      if (lost && !delivered) await act("send", undefined, lost);
    } catch {
      setOffline({ lost });
    }
  }
  const c = state?.conversation;
  const currentDraft =
    c?.draft && c.draft !== "__processing__" ? c.draft : null;
  return (
    <Shell user={user} onLogout={onLogout} view={view} onView={setView}>
      {view === "profile" ? (
        <Profile user={user} />
      ) : (
        <div className="flex h-screen flex-col bg-white">
          <header className="flex h-16 shrink-0 items-center justify-between border-b border-[#E6E8EC] px-5 md:px-8">
            <div className="text-[13px] text-[#5B6472]">
              Service desk de TI <span className="px-2">›</span>
              <strong className="font-medium text-[#1B2431]">
                Atendimento
              </strong>
            </div>
            <div className="flex items-center gap-3">
              {state?.demo && (
                <span
                  className="rounded-md bg-[#F5A50018] px-2 py-1 text-[11px] text-[#946300]"
                  title="Classificação determinística. Configure OPENAI_API_KEY para usar Mastra com OpenAI."
                >
                  Modo demo · sem LLM
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] ${c?.status === "agent" ? "bg-[#00BD6C14] text-[#00804A]" : "bg-[#F5A50018] text-[#946300]"}`}
              >
                <span
                  className={`size-[7px] rounded-full ${c?.status === "agent" ? "bg-[#00BD6C]" : "bg-[#F5A500]"}`}
                />
                {c?.status === "agent"
                  ? "Assistente online"
                  : c?.status === "waiting"
                    ? "Aguardando analista"
                    : "Analista atendendo"}
              </span>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-4 pt-7 lg:px-[clamp(24px,14vw,200px)]">
              {!state && (
                <p className="text-[14px] text-[#5B6472]">
                  Carregando conversa...
                </p>
              )}
              {state?.messages.length === 0 && !pendingText && (
                <div className="mx-auto max-w-[600px] pt-16">
                  <div className="font-display text-[32px]">
                    Como posso ajudar, {user.name.split(" ")[0]}?
                  </div>
                  <p className="mt-2 text-[14px] text-[#5B6472]">
                    Descreva sua dúvida ou problema de TI.
                  </p>
                  <div className="mt-6 flex flex-wrap gap-2">
                    {[
                      [
                        "Consultar meus chamados",
                        "Quero consultar meus chamados",
                      ],
                      ["Abrir chamado", "Quero abrir um chamado de TI"],
                      ["Ajuda com VPN", "Minha VPN não conecta"],
                      ["Falar com analista", "Quero falar com um analista"],
                    ].map(([label, q]) => (
                      <Button
                        key={label}
                        variant="outline"
                        size="sm"
                        onClick={() => act("send", undefined, q)}
                        disabled={busy}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {state?.messages.map((m, idx, all) => {
                const trace = traceOf(m.trace),
                  draft = trace.draft as DraftView | null,
                  ticket = trace.ticket as TicketData | undefined;
                const active = !!(
                  draft &&
                  currentDraft &&
                  JSON.stringify(draft) === currentDraft &&
                  c?.status === "agent"
                );
                return (
                  <div key={m.id}>
                    <Message m={m} />
                    {m.sender === "agent" &&
                      Array.isArray(trace.listed) &&
                      trace.listed.length > 0 &&
                      !ticket && (
                        <TicketSelector
                          tickets={state.tickets.filter((x) =>
                            (trace.listed as string[]).includes(x.id),
                          )}
                          onSelect={
                            c?.status === "agent"
                              ? (id) => act("select", id)
                              : undefined
                          }
                        />
                      )}{" "}
                    {m.sender === "agent" && ticket && (
                      <TicketDetail
                        ticket={ticket}
                        onTransfer={
                          c?.status === "agent" && !trace.quick
                            ? () => act("transfer")
                            : undefined
                        }
                        onAddInfo={
                          trace.quick
                            ? undefined
                            : () => {
                                setText(`Atualizar chamado ${ticket.id}: `);
                                inputRef.current?.focus();
                              }
                        }
                      />
                    )}
                    {m.sender === "agent" &&
                      m.id === state.messages.at(-1)?.id &&
                      c?.status === "agent" &&
                      Array.isArray(trace.quick) && (
                        <div className="mt-2 flex max-w-[600px] flex-wrap gap-2">
                          {(trace.quick as string[]).map((q) => (
                            <Button
                              key={q}
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                /^falar com (um )?analista$/i.test(q)
                                  ? act("transfer")
                                  : act("send", undefined, q)
                              }
                            >
                              {q}
                            </Button>
                          ))}
                        </div>
                      )}
                    {m.sender === "agent" && draft && (
                      <DraftCard
                        draft={draft}
                        priority={trace.priority}
                        due={trace.dueAt as number | undefined}
                        active={active}
                        outcome={draftOutcome(all, idx)}
                        onConfirm={() => act("confirm")}
                        onEdit={() => act("edit")}
                        onCancel={() => act("cancel")}
                        shortcut={mac ? "⌘↵" : "Ctrl+↵"}
                      />
                    )}
                  </div>
                );
              })}
              {c?.status === "agent" && c?.messageCount === 30 && !c.draft && (
                <div className="max-w-[600px] rounded-[10px] border border-[#E6E8EC] p-4 text-[13px]">
                  Esta conversa chegou ao limite de 30 mensagens.{" "}
                  <Button
                    size="sm"
                    className="ml-2"
                    onClick={() => act("new")}
                    disabled={busy}
                  >
                    Nova conversa
                  </Button>
                </div>
              )}
              {pendingText && (
                <div className="flex justify-end">
                  <div className="max-w-[600px]">
                    <div className="mb-1 text-right text-[12px] text-[#5B6472]">
                      Você · agora
                    </div>
                    <div className="whitespace-pre-line rounded-[10px] bg-[#1B2431] px-4 py-3 text-[14.5px] leading-[1.5] text-white">
                      {pendingText}
                    </div>
                  </div>
                </div>
              )}
              {busy && (
                <div className="max-w-[600px]" aria-live="polite">
                  <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-[#5B6472]">
                    <span className="font-semibold text-[#1B2431]">
                      Nexo Assist
                    </span>
                    {progress.map((label, i) => (
                      <span key={i} className="inline-flex items-center gap-1">
                        {i < progress.length - 1 || streamed ? (
                          <Check size={12} />
                        ) : (
                          <span className="size-1.5 animate-pulse rounded-full bg-[#0285F7]" />
                        )}
                        {label.replace(/…$/, "")}
                      </span>
                    ))}
                  </div>
                  {streamed ? (
                    <div className="whitespace-pre-line rounded-[10px] border border-[#E6E8EC] bg-white px-4 py-3 text-[14.5px] leading-[1.5]">
                      {streamed}
                      <span className="ml-0.5 inline-block h-[14px] w-[2px] translate-y-[2px] animate-pulse bg-[#1B2431]" />
                    </div>
                  ) : (
                    <div
                      className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#E6E8EC] bg-white px-4 py-3 text-[13px] text-[#5B6472]"
                      role="status"
                    >
                      digitando
                      <span className="flex gap-1">
                        {[0, 150, 300].map((d) => (
                          <span
                            key={d}
                            className="size-1.5 animate-bounce rounded-full bg-[#8E8E8E]"
                            style={{ animationDelay: `${d}ms` }}
                          />
                        ))}
                      </span>
                    </div>
                  )}
                </div>
              )}
              <div ref={bottom} />
            </div>
            <div className="shrink-0 border-t border-[#E6E8EC] bg-white px-5 pb-[18px] pt-[10px] lg:px-[clamp(24px,14vw,200px)]">
              {offline && (
                <div
                  role="alert"
                  className="mb-2 flex items-center gap-3 rounded-[9px] border border-[#F5C2C4] bg-[#FDF0F0] px-3 py-2 text-[13px] text-[#8A1C21]"
                >
                  <span className="flex-1">
                    Conexão perdida.{" "}
                    {offline.lost
                      ? "Sua última mensagem pode não ter sido enviada."
                      : "As atualizações em tempo real pararam."}
                  </span>
                  <Button variant="outline" size="sm" onClick={retry}>
                    Tentar de novo
                  </Button>
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) act("send");
                }}
                className="flex h-12 items-center gap-2 rounded-[10px] border border-[#E6E8EC] bg-white px-1.5 pl-4"
              >
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  disabled={
                    busy ||
                    (c?.status === "agent" && (c?.messageCount || 0) >= 30)
                  }
                  placeholder={
                    c?.status === "agent"
                      ? "Escreva para o Nexo…"
                      : "Mensagem para o analista…"
                  }
                  className="min-w-0 flex-1 border-0 bg-transparent text-[14.5px] shadow-none!"
                />
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    !text.trim() ||
                    (c?.status === "agent" && (c?.messageCount || 0) >= 30)
                  }
                  className="h-9 rounded-[7px] bg-[#0062C4] px-3 text-[13.5px]"
                >
                  <Send size={14} /> Enviar
                </Button>
              </form>
              <div className="mt-1.5 flex justify-between text-[12px] text-[#5B6472]">
                <span className="text-[#C4161D]" role="alert">
                  {error}
                </span>
                <span>
                  {c?.status === "agent"
                    ? `${c.messageCount}/30 mensagens nesta sessão`
                    : "Atendimento humano"}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}
function Analyst({
  user,
  onLogout,
  onSessionLost,
}: {
  user: User;
  onLogout: () => void;
  onSessionLost: () => void;
}) {
  const [list, setList] = useState<ListItem[]>([]),
    [id, setId] = useState<string | null>(null),
    [detail, setDetail] = useState<
      (ChatState & { conversation: ListItem }) | null
    >(null),
    [filter, setFilter] = useState("all"),
    [queueFilter, setQueueFilter] = useState<"all" | "N1" | "N2">("all"),
    [team, setTeam] = useState<string | null>(null),
    [search, setSearch] = useState(""),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const v = await api<{
        team: string | null;
        viewer: string;
        conversations: ListItem[];
        conversation: ListItem;
        messages: Msg[];
        tickets: TicketData[];
      }>(`/api/analyst${id ? "?id=" + id : ""}`);
      if (v.viewer !== user.id) return onSessionLost();
      setList(v.conversations);
      setTeam(v.team);
      if (id) setDetail(v as typeof detail);
    } catch (e) {
      if ((e as { status?: number }).status === 401) return onSessionLost();
      setError((e as Error).message);
    }
  }, [id, user.id, onSessionLost]);
  useEffect(() => {
    const start = setTimeout(load, 0),
      i = setInterval(load, 4000);
    return () => {
      clearTimeout(start);
      clearInterval(i);
    };
  }, [load]);
  async function act(action: "assume" | "reply" | "return" | "close") {
    if (!id) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/analyst", "POST", { conversationId: id, action, text });
      setText("");
      await load();
    } catch (e) {
      if ((e as { status?: number }).status === 401) return onSessionLost();
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const thread = useRef<HTMLDivElement>(null),
    lastShown = useRef<{ id: string | null; n: number }>({ id: null, n: 0 });
  useEffect(() => {
    const n = detail?.messages.length || 0,
      el = thread.current;
    if (!el || !n || detail?.conversation.id !== id) return;
    const opened = lastShown.current.id !== id;
    if (opened || n !== lastShown.current.n)
      el.scrollTo({
        top: el.scrollHeight,
        behavior: opened ? "auto" : "smooth",
      });
    lastShown.current = { id, n };
  }, [detail?.messages.length, detail?.conversation.id, id]);
  const [now, setNow] = useState(() => Date.now()),
    [showAll, setShowAll] = useState(false);
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(i);
  }, []);
  const count = {
    waiting: list.filter((c) => c.status === "waiting").length,
    agent: list.filter((c) => c.status === "agent").length,
    mine: list.filter((c) => c.analystId === user.id).length,
  };
  const waiting = count.waiting;
  const filtered = list.filter(
    (c) =>
      (filter === "all" ||
        (filter === "mine" && c.analystId === user.id) ||
        filter === c.status) &&
      (queueFilter === "all" || c.handoff?.queue === queueFilter) &&
      (!search ||
        c.employee.toLowerCase().includes(search.toLowerCase()) ||
        c.id.toLowerCase().includes(search.toLowerCase())),
  );
  const current = detail?.conversation,
    tickets = detail?.tickets || [];
  const summary = detail?.messages
    .filter((m) => traceOf(m.trace).kind === "handoff")
    .at(-1);
  const handoff = current?.handoff;
  const closedStatus = (st: string) => ["Resolvido", "Fechado"].includes(st);
  const related =
    tickets.find((t) => t.id === handoff?.ticketId) ??
    tickets.filter((t) => !closedStatus(t.status)).at(-1) ??
    null;
  const others = tickets
    .filter((t) => t.id !== related?.id)
    .sort(
      (x, y) => Number(closedStatus(x.status)) - Number(closedStatus(y.status)),
    );
  const firstName = current?.employee.split(" ")[0] ?? "";
  const dueLabel = (due?: number | null) => {
    if (!due) return "";
    const min = Math.round((due - now) / 60000);
    if (min <= 0) return "contato atrasado";
    return min < 60
      ? `contato em ${min} min`
      : `contato em ${Math.round(min / 60)} h`;
  };
  const initials = (n: string) =>
    n
      .split(" ")
      .map((x) => x[0])
      .slice(0, 2)
      .join("");
  const statusLine = (c: ListItem) => {
    if (c.status === "waiting") {
      if (c.handoff?.confidence != null)
        return {
          cls: "text-[#946300]",
          text: `Agent pediu ajuda · confiança ${Math.round(c.handoff.confidence * 100)}%`,
        };
      return {
        cls: "text-[#C4161D]",
        text: [
          "Transferida",
          c.handoff?.ticketId ??
            (c.handoff?.reason && !/solicita/.test(c.handoff.reason)
              ? c.handoff.reason
              : null),
          dueLabel(c.handoff?.dueAt),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    if (c.status === "analyst")
      return {
        cls: "text-[#0069C7]",
        text:
          c.analystId === user.id ? "Você está atendendo" : "Em atendimento",
      };
    if (c.status === "agent")
      return { cls: "text-[#5B6472]", text: "Agent atendendo" };
    return { cls: "text-[#5B6472]", text: "Encerrada" };
  };
  return (
    <div className="flex h-screen bg-[#F6F7F9] text-[#1B2431]">
      <aside className="hidden w-16 shrink-0 flex-col items-center gap-2 border-r border-[#E6E8EC] bg-[#F6F7F9] pb-4 pt-4 sm:flex">
        <div className="flex size-10 items-center justify-center">
          <NexoMark size={24} />
        </div>
        <button
          title="Conversas"
          className="relative flex size-10 items-center justify-center rounded-[10px] bg-white text-[#1B2431]"
        >
          <MessageCircle size={19} />
          {waiting > 0 && (
            <span className="absolute -right-1 -top-1 rounded-full bg-[#0062C4] px-1 text-[10px] text-white">
              {waiting}
            </span>
          )}
        </button>
        <div className="flex-1" />
        <div
          className="flex size-9 items-center justify-center rounded-full bg-[#0285F712] text-[12px] font-semibold text-[#0069C7]"
          title={user.name}
        >
          {user.name
            .split(" ")
            .map((x) => x[0])
            .slice(0, 2)
            .join("")}
        </div>
        <button
          onClick={onLogout}
          title="Sair"
          aria-label="Sair"
          className="mt-1 flex size-9 items-center justify-center text-[#5B6472]"
        >
          <LogOut size={17} />
        </button>
      </aside>
      <aside
        className={`w-full shrink-0 border-r border-[#E6E8EC] bg-white lg:w-[380px] ${id ? "hidden lg:flex" : "flex"} flex-col`}
      >
        <div className="border-b border-[#E6E8EC] px-4 pb-[12px] pt-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[20px] font-semibold">Conversas</h1>
            <span className="rounded-full bg-[#00BD6C14] px-2.5 py-1 text-[11px] text-[#00804A]">
              ● Disponível{team ? ` · ${team}` : ""}
            </span>
          </div>
          <div className="relative mt-3">
            <Search
              className="absolute left-3 top-2.5 text-[#5B6472]"
              size={15}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar conversa ou chamado"
              className="h-9 w-full rounded-[8px] bg-[#F6F7F9] pl-9 pr-3 text-[13px]"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[
              ["all", "Todas", 0],
              ["waiting", "Para você", count.waiting],
              ["agent", "Com o agent", count.agent],
              ["mine", "Minhas", count.mine],
            ].map(([value, label, n]) => (
              <button
                key={String(value)}
                onClick={() => setFilter(String(value))}
                className={`inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-[12px] ${filter === value ? "bg-[#0285F712] font-semibold text-[#0069C7]" : "bg-[#F6F7F9] text-[#3D4656]"}`}
              >
                {label}
                {Number(n) > 0 && <span className="text-[11px]">{n}</span>}
              </button>
            ))}
          </div>
          <div
            className="mt-2 flex items-center gap-1.5 text-[11.5px] text-[#5B6472]"
            role="group"
            aria-label="Fila"
          >
            Fila
            {(["all", "N1", "N2"] as const).map((q) => (
              <button
                key={q}
                onClick={() => setQueueFilter(q)}
                className={`rounded-[6px] px-2 py-1 ${queueFilter === q ? "bg-[#1B2431] font-semibold text-white" : "bg-[#F6F7F9] text-[#3D4656]"}`}
              >
                {q === "all" ? "Todas" : `Suporte ${q}`}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          {filtered.length === 0 && (
            <p className="p-4 text-[13px] text-[#5B6472]">
              Nenhuma conversa neste filtro.
            </p>
          )}
          {filtered.map((c) => {
            const st = statusLine(c);
            return (
              <button
                key={c.id}
                onClick={() => setId(c.id)}
                className={`flex w-full gap-3 rounded-[10px] border-b border-[#EEF0F3] p-2.5 text-left hover:bg-[#F6F7F9] ${id === c.id ? "bg-[#F6F7F9]" : ""}`}
              >
                <span className="relative flex size-[46px] shrink-0 items-center justify-center rounded-full bg-[#DCE9F7] text-[13px] font-semibold text-[#0062C4]">
                  {initials(c.employee)}
                  {c.online && (
                    <span
                      className="absolute bottom-0 right-0 size-3 rounded-full border-2 border-white bg-[#00BD6C]"
                      title="Ativo agora"
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex justify-between gap-2">
                    <strong className="truncate text-[14px]">
                      {c.employee}
                    </strong>
                    <small
                      className={`shrink-0 text-[11px] ${c.unread ? "font-semibold text-[#0062C4]" : "text-[#8E8E8E]"}`}
                    >
                      {clock(c.updatedAt)}
                    </small>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="block min-w-0 truncate text-[12.5px] text-[#5B6472]">
                      {c.preview || "Conversa iniciada"}
                    </span>
                    {!!c.unread && (
                      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[#0062C4] text-[10.5px] font-semibold text-white">
                        {c.unread}
                      </span>
                    )}
                  </span>
                  <span
                    className={`mt-1 flex items-center gap-1.5 truncate text-[11.5px] ${st.cls}`}
                  >
                    <span className="truncate">● {st.text}</span>
                    {c.handoff?.queue && c.status === "waiting" && (
                      <span className="shrink-0 rounded bg-[#1B243110] px-1.5 py-px text-[10.5px] font-semibold text-[#1B2431]">
                        {c.handoff.queue}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>
      <section
        className={`min-w-0 flex-1 flex-col bg-[#EEF1F5] ${id ? "flex" : "hidden lg:flex"}`}
      >
        {current ? (
          <>
            <header className="flex h-16 shrink-0 items-center gap-3 border-b border-[#E6E8EC] bg-white px-5">
              <button
                onClick={() => setId(null)}
                className="lg:hidden"
                aria-label="Voltar"
              >
                <ArrowLeft size={18} />
              </button>
              <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-[#DCE9F7] text-[12px] font-semibold text-[#0062C4]">
                {initials(current.employee)}
                {current.online && (
                  <span className="absolute bottom-0 right-0 size-3 rounded-full border-2 border-white bg-[#00BD6C]" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold">
                  {current.employee}
                </div>
                <div className="truncate text-[12px] text-[#5B6472]">
                  {current.status === "waiting"
                    ? "aguardando atendimento"
                    : current.status === "analyst"
                      ? "atendimento humano"
                      : current.status === "closed"
                        ? "encerrada"
                        : "com o agent"}
                  {handoff?.ticketId ? ` · ${handoff.ticketId}` : ""}
                  {handoff?.queue ? ` · Suporte ${handoff.queue}` : ""}
                </div>
              </div>
              {current.status === "analyst" &&
                current.analystId === user.id && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => act("return")}
                      disabled={busy}
                    >
                      Devolver ao agent
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => act("close")}
                      disabled={busy}
                    >
                      Encerrar atendimento
                    </Button>
                  </>
                )}
            </header>
            <div
              ref={thread}
              className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 lg:px-10"
            >
              {summary && <HandoffSummary m={summary} />}
              {detail?.messages.map((m) => (
                <Message key={m.id} m={m} analyst />
              ))}
            </div>
            <div className="shrink-0 border-t border-[#E6E8EC] bg-white px-5 py-3 lg:px-5">
              {current.status === "waiting" && (
                <div className="mb-2 flex items-center gap-3 rounded-[9px] bg-[#F5A50018] p-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F5A50030]">
                    <Headphones size={18} className="text-[#946300]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold">
                      {firstName} espera um atendente
                    </div>
                    <div className="truncate text-[12px] text-[#5B6472]">
                      Agent pausado
                      {handoff?.dueAt ? ` · até ${clock(handoff.dueAt)}` : ""}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => act("assume")}
                    disabled={busy}
                  >
                    <Headphones size={14} /> Assumir atendimento
                  </Button>
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) act("reply");
                }}
                className="flex h-11 gap-2"
              >
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  disabled={
                    current.status !== "analyst" ||
                    current.analystId !== user.id ||
                    busy
                  }
                  placeholder={
                    current.status === "analyst"
                      ? "Escreva uma resposta…"
                      : "Assuma o atendimento para responder…"
                  }
                  className="min-w-0 flex-1 rounded-[9px] border border-[#E6E8EC] bg-[#F6F7F9] px-3 text-[13px]"
                />
                <Button
                  type="submit"
                  size="icon"
                  disabled={
                    !text.trim() ||
                    busy ||
                    current.status !== "analyst" ||
                    current.analystId !== user.id
                  }
                  aria-label="Enviar resposta"
                >
                  <Send size={16} />
                </Button>
              </form>
              {error && (
                <p role="alert" className="mt-1 text-xs text-[#C4161D]">
                  {error}
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-[14px] text-[#5B6472]">
            Selecione uma conversa para começar.
          </div>
        )}
      </section>
      <aside className="hidden w-[340px] shrink-0 flex-col border-l border-[#E6E8EC] bg-white xl:flex">
        <div className="flex h-16 shrink-0 flex-col justify-center border-b border-[#E6E8EC] px-5">
          <h2 className="text-[14px] font-semibold">
            Chamados {current ? `de ${firstName}` : "do funcionário"}
          </h2>
          <p className="text-[12px] text-[#5B6472]">
            {tickets.filter((t) => !closedStatus(t.status)).length} abertos ·{" "}
            {tickets.filter((t) => closedStatus(t.status)).length} encerrados
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
          {related && (
            <>
              <h3 className="mb-3 text-[12px] text-[#5B6472]">
                Desta conversa
              </h3>
              <TicketCard ticket={related} />
            </>
          )}
          {others.length > 0 && (
            <>
              <h3 className="mb-1 mt-8 text-[12px] text-[#5B6472]">
                Outros chamados
              </h3>
              {(showAll ? others : others.slice(0, 4)).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center gap-3 border-b border-[#E6E8EC] py-3"
                >
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${closedStatus(t.status) ? "bg-[#C7CDD5]" : t.status === "Aprovado" ? "bg-[#00BD6C]" : "bg-[#0285F7]"}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">
                      {t.title}
                    </div>
                    <div className="text-[12px] text-[#5B6472]">
                      {t.id} · {t.status}
                    </div>
                  </div>
                  <ChevronRight size={15} className="text-[#8E8E8E]" />
                </div>
              ))}
            </>
          )}
          {tickets.length === 0 && (
            <p className="text-[13px] text-[#5B6472]">
              Nenhum chamado para esta conversa.
            </p>
          )}
        </div>
        {current && tickets.length > 0 && (
          <div className="shrink-0 px-5 pb-4">
            <button
              onClick={() => setShowAll((v) => !v)}
              className="flex h-10 w-full items-center justify-center gap-1.5 rounded-[9px] border border-[#E6E8EC] text-[13px] hover:bg-[#F6F7F9]"
            >
              {showAll
                ? "Mostrar menos"
                : `Ver todos os chamados ${firstName.endsWith("a") ? "da" : "do"} ${firstName}`}
              {!showAll && <ArrowUpRight size={14} />}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
export default function App() {
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    api<{ user: User | null }>("/api/auth")
      .then((x) => setUser(x.user))
      .finally(() => setLoading(false));
  }, []);
  async function logout() {
    try {
      await api("/api/auth", "DELETE");
    } finally {
      setUser(null);
    }
  }
  // O cookie é compartilhado entre abas: reconfere quem está logado de fato.
  const syncSession = useCallback(async () => {
    try {
      setUser((await api<{ user: User | null }>("/api/auth")).user);
    } catch {
      setUser(null);
    }
  }, []);
  useEffect(() => {
    const onVisible = () =>
      document.visibilityState === "visible" && syncSession();
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncSession]);
  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-500">
        Carregando Nexo Assist...
      </div>
    );
  if (!user) return <Login onLogin={setUser} />;
  return user.role === "analyst" ? (
    <Analyst
      key={user.id}
      user={user}
      onLogout={logout}
      onSessionLost={syncSession}
    />
  ) : (
    <Employee
      key={user.id}
      user={user}
      onLogout={logout}
      onSessionLost={syncSession}
    />
  );
}
