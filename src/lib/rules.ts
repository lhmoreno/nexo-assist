export type Priority = "Crítica" | "Alta" | "Média" | "Baixa";
export type Impact = "empresa" | "equipe" | "pessoa" | "baixo";
export type Urgency = "imediata" | "hoje" | "normal" | "baixa";
export function priorityFor(
  impact: Impact,
  urgency: Urgency,
  type: "INC" | "REQ",
): Priority {
  // Queda que atinge equipe ou empresa é crítica. Pedido "para o time" não é queda.
  if (type === "INC" && (impact === "empresa" || impact === "equipe"))
    return "Crítica";
  if (urgency === "imediata" || urgency === "hoje") return "Alta";
  // Pedido sem urgência declarada é Baixa (Média se atende várias pessoas); incidente com alternativa é Média.
  if (type === "REQ")
    return impact === "empresa" || impact === "equipe" ? "Média" : "Baixa";
  return "Média";
}
export function addBusinessHours(date: Date, hours: number): Date {
  const d = new Date(date);
  let remaining = hours * 60;
  while (remaining > 0) {
    // O minuto só conta se começa dentro do expediente (seg-sex, 8h às 18h).
    const day = d.getDay(),
      hour = d.getHours();
    const working = day !== 0 && day !== 6 && hour >= 8 && hour < 18;
    d.setMinutes(d.getMinutes() + 1);
    if (working) remaining--;
  }
  return d;
}
export function dueAt(start: Date, priority: Priority): Date {
  if (priority === "Crítica") return new Date(start.getTime() + 3600000);
  return addBusinessHours(
    start,
    priority === "Alta" ? 4 : priority === "Média" ? 30 : 50,
  );
}
export const CLOSED_STATUSES = ["Resolvido", "Fechado"];
/** Aberto para o funcionário: ainda não resolvido nem fechado (inclui requisição aprovada). */
export const isOpenStatus = (status: string) =>
  !CLOSED_STATUSES.includes(status);
/**
 * Prazo para o primeiro contato humano após uma transferência.
 * Crítica: 15 min corridos; demais: 2 h úteis.
 */
export function handoffDueAt(
  priority: string | null | undefined,
  now = new Date(),
): Date {
  return priority === "Crítica"
    ? new Date(now.getTime() + 15 * 60000)
    : addBusinessHours(now, 2);
}
/** "há 2 dias", "há 5 h", "há 12 min" para um intervalo em milissegundos. */
export function humanElapsed(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} dias`;
}
/**
 * Base do prazo (Anexo A): o prazo vale para a primeira resposta e para cada
 * atualização, então corre a partir da ÚLTIMA atividade do chamado — a abertura
 * enquanto ninguém atualizou, depois cada atualização ou reabertura. Transferir
 * para um analista não reinicia o prazo (senão escalar um chamado vencido o
 * "des-venceria").
 */
export function slaDue(
  createdAt: number,
  updatedAt: number,
  priority: Priority,
): number {
  return dueAt(new Date(Math.max(createdAt, updatedAt)), priority).getTime();
}
export function isOverdue(
  due: number,
  status: string,
  now = Date.now(),
): boolean {
  return !["Resolvido", "Fechado", "Aprovado"].includes(status) && due < now;
}
export function canReopen(
  resolvedAt: number | null,
  now = Date.now(),
): boolean {
  return (
    resolvedAt !== null && now - resolvedAt <= 7 * 86400000 && now >= resolvedAt
  );
}
const stop = new Set([
  "de",
  "da",
  "do",
  "para",
  "com",
  "um",
  "uma",
  "no",
  "na",
  "o",
  "a",
  "e",
  "meu",
  "minha",
  "está",
  "não",
]);
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((x) => x.length > 2 && !stop.has(x))
    .sort()
    .join(" ");
}
// "acesso" aparece em metade dos relatos e não diz qual é o problema: não casa duplicidade sozinho.
const generic = new Set([
  "acesso",
  "acessar",
  "acesse",
  "nao",
  "esta",
  "estao",
  "problema",
  "erro",
  "chamado",
  "tenho",
  "quero",
  "preciso",
  "ajuda",
  "hoje",
  "mais",
  "muito",
  "como",
  "que",
  "por",
  "pra",
  "aqui",
  "ainda",
  "depois",
  "apos",
  "quando",
  "esse",
  "essa",
  "meu",
  "minha",
  "fazer",
  "abrir",
  "para",
  "com",
  "uma",
  "dos",
  "das",
  "nos",
  "nas",
]);
const synonyms: [RegExp, string][] = [
  [/^conex\w*|^conect\w*|^logar$|^login$/, "conect"],
  [/^lentid\w*|^lent\w*|^devagar$|^trav\w*|^congel\w*/, "lento"],
  [/^wifi$|^wireless$|^internet$/, "rede"],
  [/^e?mail$|^outlook$|^correio$/, "email"],
  [/^notebook$|^laptop$|^computador$|^pc$|^maquina$/, "notebook"],
  [/^senha\w*|^password$|^bloquead\w*|^bloqueio$/, "senha"],
];
/** Radicais do problema, sem rótulos, ruído nem palavras genéricas. */
function stems(text: string): Set<string> {
  const core = text
    .replace(
      /\n?(Desde quando|Já tentou|Sistema operacional|Compromisso|Prazo|Afetados|Atualização):[\s\S]*$/,
      "",
    )
    .replace(/Problema:|Pedido:/g, " ");
  const out = new Set<string>();
  for (const w of core
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)) {
    if (w.length < 3 || generic.has(w) || stop.has(w)) continue;
    const canon = synonyms.find(([re]) => re.test(w))?.[1] ?? w;
    out.add(canon.length > 5 ? canon.slice(0, 5) : canon);
  }
  return out;
}
export function duplicateOf(
  candidate: string,
  existing: {
    id: string;
    title: string;
    description: string;
    status: string;
    category?: string;
  }[],
  category?: string,
): string | null {
  const a = stems(candidate);
  if (!a.size) return null;
  let best: { id: string; score: number } | null = null;
  for (const t of existing) {
    if (["Resolvido", "Fechado", "Aprovado"].includes(t.status)) continue;
    const b = stems(t.title + " " + t.description);
    const common = [...a].filter((x) => b.has(x)).length;
    const score = common / Math.min(a.size, b.size || 1);
    const sameCategory = !!category && t.category === category;
    // Mesmo assunto: muita sobreposição, ou sobreposição mínima na mesma categoria.
    const dup = score >= 0.6 || (sameCategory && common >= 2 && score >= 0.4);
    if (dup && (!best || score > best.score)) best = { id: t.id, score };
  }
  return best?.id ?? null;
}
/**
 * Chamado resolvido há até 7 dias sobre o mesmo problema: candidato a reabertura.
 * Mais de 7 dias não conta: o correto é abrir um chamado novo.
 */
export function reopenCandidate(
  candidate: string,
  existing: {
    id: string;
    title: string;
    description: string;
    status: string;
    resolvedAt: number | null;
    category?: string;
  }[],
  now = Date.now(),
  category?: string,
): string | null {
  const a = stems(candidate);
  if (!a.size) return null;
  let best: { id: string; score: number } | null = null;
  for (const t of existing) {
    if (!CLOSED_STATUSES.includes(t.status) || !canReopen(t.resolvedAt, now))
      continue;
    const b = stems(t.title + " " + t.description);
    const common = [...a].filter((x) => b.has(x)).length;
    const score = common / Math.min(a.size, b.size || 1);
    const sameCategory = !!category && t.category === category;
    const same = score >= 0.6 || (sameCategory && common >= 2 && score >= 0.4);
    if (same && (!best || score > best.score)) best = { id: t.id, score };
  }
  return best?.id ?? null;
}
