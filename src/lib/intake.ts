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
  type?: "INC" | "REQ" | null;
  problem: string;
  tried: string[];
  os?: string | null;
  since?: string | null;
  deadline?: string | null;
  impact?: Impact | "desconhecido" | null;
  urgency?: Urgency | null;
};

/** Compromisso real ("proposta até 18h", "reunião às 15h"); "hoje" ou "urgente" são urgência, não compromisso. */
export const isCommitment = (d?: string | null) =>
  !!d &&
  /(reuni|entrega|apresenta|fechamento|prazo|proposta|vence|at[eé]\s|\d{1,2}\s?h)/i.test(
    d,
  );

/**
 * Descrição estruturada, para o analista não precisar perguntar de novo. Só entram
 * campos com valor. Pedido (REQ) usa "Pedido:" e não tem campos de incidente
 * (sistema operacional, o que já tentou).
 */
export function buildDescription(f: IntakeFields): string {
  const req = f.type === "REQ";
  const lines = [
    `${req ? "Pedido" : "Problema"}: ${cap(f.problem.trim().replace(/[.\s]+$/, ""))}.`,
  ];
  if (!req && f.since?.trim())
    lines.push(`Desde quando: ${f.since.trim().replace(/^desde\s+/i, "")}.`);
  if (!req && f.os && f.os !== "desconhecido")
    lines.push(`Sistema operacional: ${f.os.trim()}.`);
  if (!req && f.tried.length)
    lines.push(
      `Já tentou: ${f.tried.map((x) => x.trim().replace(/[.\s]+$/, "")).join("; ")}.`,
    );
  // Em pedido, "só a pessoa" é o padrão e não vale registrar.
  if (
    f.impact &&
    f.impact !== "desconhecido" &&
    !(req && f.impact === "pessoa")
  )
    lines.push(`Afetados: ${impactLabel[f.impact]}.`);
  if (isCommitment(f.deadline))
    lines.push(`Compromisso: ${f.deadline!.trim().replace(/[.\s]+$/, "")}.`);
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

/**
 * Liga o prazo ao compromisso citado ("reunião às 14h"): diz se a resposta chega
 * antes. Devolve null se não há horário ou se o horário de hoje já passou.
 */
export function commitmentNote(
  deadline: string | null | undefined,
  dueMs: number,
  now = Date.now(),
): { before: boolean; label: string } | null {
  const m = deadline?.match(/(\d{1,2})\s?h(?:\s?(\d{2}))?/i);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
  if (h > 23) return null;
  const sp = new Date(now - 3 * 3600000); // Brasília é UTC-3, sem horário de verão
  const target = Date.UTC(
    sp.getUTCFullYear(),
    sp.getUTCMonth(),
    sp.getUTCDate(),
    h + 3,
    min,
  );
  if (target <= now) return null;
  return {
    before: dueMs <= target,
    label: min ? `${h}h${String(min).padStart(2, "0")}` : `${h}h`,
  };
}

/** Subcategoria exibida no card ("Hardware › Notebook"), deduzida do texto do chamado. */
export function subcategory(category: string, text: string): string | null {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const rules: Record<string, [RegExp, string][]> = {
    Hardware: [
      [/notebook|laptop/, "Notebook"],
      [/monitor/, "Monitor"],
      [/impressora/, "Impressora"],
      [/mouse|teclado|headset/, "Periféricos"],
    ],
    "Rede e VPN": [
      [/vpn/, "VPN"],
      [/wi-?fi/, "Wi-Fi"],
      [/rede|internet/, "Rede cabeada"],
    ],
    Acesso: [
      [/sap/, "SAP"],
      [/senha/, "Senha"],
      [/pasta|sharepoint/, "Pasta compartilhada"],
      [/mfa|token|autentica/, "MFA"],
    ],
    "E-mail": [
      [/outlook/, "Outlook"],
      [/sincroni/, "Sincronização"],
    ],
    Software: [[/instal|aplicativo|software/, "Instalação"]],
  };
  return rules[category]?.find(([re]) => re.test(t))?.[1] ?? null;
}
/** "16 out" ou, com hora, "16 out, 14:20" (fuso de Brasília). */
export function shortDate(ms: number, withTime = false): string {
  const tz = "America/Sao_Paulo";
  const d = new Date(ms)
    .toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      timeZone: tz,
    })
    .replace(" de ", " ")
    .replace(".", "");
  if (!withTime) return d;
  const hm = new Date(ms).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
  return `${d}, ${hm}`;
}
