import type { Impact, Urgency } from "./rules";

/**
 * Fatos já informados na conversa. Ficam no `trace` de cada resposta do agente,
 * então sobrevivem a reinícios e o agente nunca pergunta de novo o que já sabe.
 */
export type Facts = {
  /** Relato do problema, reescrito (não a frase crua do usuário). */
  problem: string | null;
  title: string | null;
  category: string | null;
  type: "INC" | "REQ" | null;
  /** "Windows 10", "Windows 11", "macOS"... ou "desconhecido" (a pessoa não sabe). */
  os: string | null;
  affected: Impact | "desconhecido" | null;
  urgency: Urgency | null;
  tried: string[];
  /** A pergunta "o que já tentou" já foi respondida (mesmo que com "ainda não"). */
  triedAsked: boolean;
  since: string | null;
  deadline: string | null;
  /** Chamado em discussão (selecionado, citado ou que acabou de ser mencionado). */
  ticketId: string | null;
  /** Resumo do caso para o analista (usado quando a conversa é transferida). */
  summary: string | null;
  /** Já verificamos, nesta conversa, se existe chamado sobre o mesmo assunto. */
  checked: boolean;
  /** Artigo da central de ajuda aceito para este relato (reaproveitado nas correções). */
  articleId: string | null;
};
export const emptyFacts = (): Facts => ({
  problem: null,
  title: null,
  category: null,
  type: null,
  os: null,
  affected: null,
  urgency: null,
  tried: [],
  triedAsked: false,
  since: null,
  deadline: null,
  ticketId: null,
  summary: null,
  checked: false,
  articleId: null,
});
export function mergeFacts(prev: Facts, patch: Partial<Facts>): Facts {
  const out: Facts = { ...prev };
  for (const [k, v] of Object.entries(patch) as [keyof Facts, unknown][]) {
    if (v === undefined || v === null || v === "") continue;
    if (k === "tried") {
      out.tried = [...new Set([...prev.tried, ...(v as string[])])];
    } else if (k === "triedAsked" || k === "checked") {
      out[k] = out[k] || Boolean(v);
    } else (out as Record<string, unknown>)[k] = v;
  }
  return out;
}
export const factsFrom = (raw: unknown): Facts => ({
  ...emptyFacts(),
  ...((raw && typeof raw === "object" ? raw : {}) as Partial<Facts>),
});

export type QuestionKind = "os" | "affected" | "urgency" | "tried";
export type Question = {
  kind: QuestionKind;
  text: string;
  options: string[];
};
export const OS_OPTIONS = ["Windows 10", "Windows 11", "Não sei"];
export const AFFECTED_OPTIONS = [
  "Só eu",
  "Minha equipe",
  "Toda a empresa",
  "Não sei",
];
export const URGENCY_OPTIONS = [
  "Não consigo trabalhar",
  "Preciso resolver hoje",
  "Posso esperar",
];
const AFFECTED_MAP: Record<string, Facts["affected"]> = {
  "Só eu": "pessoa",
  "Minha equipe": "equipe",
  "Toda a empresa": "empresa",
  "Não sei": "desconhecido",
};
const URGENCY_MAP: Record<string, Urgency> = {
  "Não consigo trabalhar": "imediata",
  "Preciso resolver hoje": "hoje",
  "Posso esperar": "normal",
};
const ci = (a: string, b: string) =>
  a.localeCompare(b, "pt-BR", { sensitivity: "base" }) === 0;

/** Interpreta, sem LLM, a resposta a uma opção rápida oferecida pelo agente. */
export function answerFor(
  pending: { kind: QuestionKind; action?: string } | null | undefined,
  text: string,
): Partial<Facts> | null {
  if (!pending) return null;
  const t = text.trim();
  if (pending.kind === "os") {
    const hit = OS_OPTIONS.find((o) => ci(o, t));
    if (!hit) return null;
    return { os: hit === "Não sei" ? "desconhecido" : hit };
  }
  if (pending.kind === "affected") {
    const hit = Object.keys(AFFECTED_MAP).find((o) => ci(o, t));
    return hit ? { affected: AFFECTED_MAP[hit] } : null;
  }
  if (pending.kind === "urgency") {
    const hit = Object.keys(URGENCY_MAP).find((o) => ci(o, t));
    return hit ? { urgency: URGENCY_MAP[hit] } : null;
  }
  if (/^sim\b/i.test(t))
    return {
      triedAsked: true,
      tried: [pending.action || "Já tentou o procedimento básico"],
    };
  if (/^(ainda n[aã]o|n[aã]o sei como fazer|n[aã]o)\b/i.test(t))
    return { triedAsked: true };
  return null;
}

const TECH = ["Rede e VPN", "Software", "Hardware"];
/**
 * Decide, em código, o que perguntar a seguir antes de montar o rascunho.
 * Chamado crítico (equipe/empresa afetada) não faz perguntas opcionais: o
 * analista é acionado primeiro e pergunta depois.
 */
export function nextQuestion(
  f: Facts,
  opts: { skipOs?: boolean } = {},
): Question | null {
  const critical =
    f.type !== "REQ" && (f.affected === "empresa" || f.affected === "equipe");
  // Pedido (REQ): não se pergunta quem é afetado (é quem pede) nem SO ou o que já tentou;
  // só a urgência, se a pessoa ainda não disse nada sobre prazo.
  if (f.type === "REQ") {
    if (f.urgency || f.deadline) return null;
    return {
      kind: "urgency",
      text: "Qual a urgência para você?",
      options: URGENCY_OPTIONS,
    };
  }
  if (!f.affected)
    return {
      kind: "affected",
      text: "Quem está sendo afetado por isso?",
      options: AFFECTED_OPTIONS,
    };
  if (critical) return null;
  if (!f.urgency)
    return {
      kind: "urgency",
      text: "Qual a urgência para você?",
      options: URGENCY_OPTIONS,
    };
  if (!f.os && TECH.includes(f.category || "") && !opts.skipOs)
    return {
      kind: "os",
      text: "Qual sistema operacional você usa?",
      options: OS_OPTIONS,
    };
  if (!f.triedAsked && !f.tried.length && TECH.includes(f.category || "")) {
    const vpn = /vpn/i.test(`${f.problem} ${f.title}`);
    return {
      kind: "tried",
      text: vpn
        ? "Você já reinstalou o cliente de VPN?"
        : "Você já tentou reiniciar o equipamento?",
      options: [
        vpn ? "Sim, já reinstalei" : "Sim, já reiniciei",
        "Ainda não",
        "Não sei como fazer",
      ],
    };
  }
  return null;
}
export const triedAction = (q: Question) =>
  /vpn/i.test(q.text)
    ? "Reinstalou o cliente de VPN"
    : "Reiniciou o equipamento";
