import type { Impact, Urgency } from "./rules";

export const impactLabel: Record<Impact, string> = {
  empresa: "Toda a empresa",
  equipe: "Equipe",
  pessoa: "Só a própria pessoa",
  baixo: "Sem impacto relevante",
};
export const urgencyLabel: Record<Urgency, string> = {
  imediata: "Imediata (trabalho parado)",
  hoje: "Hoje",
  normal: "Normal",
  baixa: "Baixa",
};

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Título curto: sem prefixo de pedido, com inicial maiúscula. */
export function cleanTitle(raw: string, max = 70): string {
  let t = raw
    .replace(
      /^\s*(?:oi|olá|ola)[,!. ]*|^\s*(?:quero|preciso|gostaria de|queria)\s+(?:de\s+)?(?:abrir|criar)\s+(?:um\s+)?chamado(?:\s+de\s+ti)?\s*[:\-–]?\s*/gi,
      "",
    )
    .replace(/^\s*(?:abrir|criar)\s+chamado(?:\s+de\s+ti)?\s*[:\-–]?\s*/i, "")
    .replace(/^[\s:,\-–]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  t = cap(t.replace(/[.!\s]+$/, ""));
  if (t.length > max) {
    const cut = t.slice(0, max - 1);
    t =
      cut.slice(0, cut.lastIndexOf(" ") > 30 ? cut.lastIndexOf(" ") : max - 1) +
      "…";
  }
  return t;
}

export type IntakeFields = {
  problem: string;
  tried: string[];
  os?: string | null;
  since?: string | null;
  deadline?: string | null;
  impact?: Impact | "desconhecido" | null;
  urgency?: Urgency | null;
};

/** Descrição estruturada, para o analista não precisar perguntar de novo. */
export function buildDescription(f: IntakeFields): string {
  const lines = [`Problema: ${cap(f.problem.trim().replace(/[.\s]+$/, ""))}.`];
  if (f.since?.trim())
    lines.push(`Desde quando: ${f.since.trim().replace(/^desde\s+/i, "")}.`);
  lines.push(
    `Sistema operacional: ${f.os && f.os !== "desconhecido" ? f.os.trim() : "não informado"}.`,
  );
  lines.push(
    f.tried.length
      ? `Já tentou: ${f.tried.map((x) => x.trim().replace(/[.\s]+$/, "")).join("; ")}.`
      : "Já tentou: nada informado.",
  );
  if (f.impact)
    lines.push(
      `Afetados: ${f.impact === "desconhecido" ? "não informado" : impactLabel[f.impact]}.`,
    );
  lines.push(
    `Compromisso: ${f.deadline?.trim() || (f.urgency ? urgencyLabel[f.urgency] : "sem compromisso informado")}.`,
  );
  return lines.join("\n");
}

export function formatDue(ms: number): string {
  return new Date(ms).toLocaleString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}

export const typeLabel = { INC: "Incidente (INC)", REQ: "Requisição (REQ)" };

/** "14:30" se for hoje, senão "seg., 12/10, 14:30" (fuso de Brasília). */
export function formatClock(ms: number, now = Date.now()): string {
  const tz = "America/Sao_Paulo";
  const day = (x: number) =>
    new Date(x).toLocaleDateString("pt-BR", { timeZone: tz });
  const hm = new Date(ms).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
  return day(ms) === day(now) ? hm : `${formatDue(ms)}`;
}
