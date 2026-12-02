import type { articles } from "./schema";

export type Article = typeof articles.$inferSelect;
/** Condição de validade de um artigo: {"os":["Windows 10"]} e/ou {"request":true}. */
export type Condition = { os?: string[]; request?: boolean };
export function articleCondition(a: Pick<Article, "condition">): Condition {
  try {
    return a.condition ? JSON.parse(a.condition) : {};
  } catch {
    return {};
  }
}

// Palavras que aparecem em qualquer relato e não dizem sobre o QUE é o problema.
// "erro" e "acesso" casavam com artigos que não tinham nada a ver (VPN, senha).
const STOP = new Set(
  "que com para por uma uns umas dos das nos nas aos aquele esse essa este esta isso seu sua meu minha são foi ser tem tenho mas como onde qual quais quando sem sobre ate até pelo pela".split(
    " ",
  ),
);
const GENERIC = new Set(
  [
    "erro",
    "erros",
    "problema",
    "problemas",
    "acesso",
    "acessar",
    "preciso",
    "precisa",
    "quero",
    "queria",
    "gostaria",
    "ajuda",
    "ajudar",
    "fazer",
    "faco",
    "hoje",
    "manha",
    "tarde",
    "noite",
    "ontem",
    "novo",
    "nova",
    "projeto",
    "pressa",
    "parou",
    "aparece",
    "aparecendo",
    "funciona",
    "funcionando",
    "nao",
    "esta",
    "estao",
    "consigo",
    "desde",
    "usar",
    "uso",
    "pode",
    "ainda",
    "sempre",
    "muito",
    "mais",
    "tela",
    "sistema",
    "computador",
    "notebook",
    "celular",
    "equipe",
    "empresa",
    "time",
    "todos",
    "chamado",
    "abrir",
    "configuro",
    "configurar",
    "posso",
    "tentei",
    "segunda",
    "terca",
    "quarta",
    "quinta",
    "sexta",
  ].map((w) => w.normalize("NFD").replace(/[̀-ͯ]/g, "")),
);
const SYN: [RegExp, string][] = [
  [/^e?mails?$|^emails$/, "email"],
  [/^sincroniz\w*|^sincron\w*/, "sincr"],
  [/^autentic\w*|^autentica\w*/, "autent"],
  [/^senhas?$/, "senha"],
  [/^instal\w*/, "instal"],
  [/^conect\w*|^conex\w*/, "conect"],
  [/^monitor\w*/, "monitor"],
  [/^token\w*/, "token"],
  [/^horarios?$/, "horario"],
];
/** Radicais que dizem sobre o assunto, sem acentos, sem ruído e sem palavras genéricas. */
export function topicStems(text: string): Set<string> {
  const out = new Set<string>();
  const clean = text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/wi-?fi/g, "wifi")
    .replace(/e-mails?/g, "email");
  for (const w of clean.split(/[^a-z0-9]+/)) {
    if (w.length < 3 || STOP.has(w) || GENERIC.has(w)) continue;
    const canon = SYN.find(([re]) => re.test(w))?.[1] ?? w;
    out.add(canon.length > 5 ? canon.slice(0, 5) : canon);
  }
  return out;
}

export type Candidate = {
  article: Article;
  /** Quantos assuntos o relato e o artigo têm em comum. */
  score: number;
  terms: string[];
  /** Algum termo em comum está no título (o artigo é sobre isso, não só cita). */
  titleHit: boolean;
  /** Fração dos assuntos do título que o relato cobre (desempate). */
  coverage: number;
};
/** Limiar de relevância: 2 assuntos em comum, ou 1 que esteja no título. */
export const isRelevant = (c: Candidate) =>
  c.score >= 2 || (c.score >= 1 && c.titleHit);

export function rankArticles(query: string, all: Article[]): Candidate[] {
  const q = topicStems(query);
  return all
    .map((article) => {
      const title = topicStems(article.title);
      const topic = topicStems(`${article.title} ${article.keywords}`);
      const terms = [...q].filter((s) => topic.has(s));
      const hits = terms.filter((s) => title.has(s));
      return {
        article,
        score: terms.length,
        terms,
        titleHit: hits.length > 0,
        coverage: title.size ? hits.length / title.size : 0,
      };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || b.coverage - a.coverage)
    .slice(0, 3);
}

export type Choice = {
  chosen: Candidate | null;
  /** Texto para o Detalhes: por que o artigo foi aceito ou descartado. */
  reason: string;
  candidates: { id: string; title: string; score: number; terms: string[] }[];
};
/**
 * Decide, em código, se algum candidato pode ser usado:
 * - relevância mínima (isRelevant);
 * - pedido (REQ) só usa artigo de pedido; relato de problema nunca usa artigo
 *   de pedido (ex.: "Solicitar monitor" para monitor piscando);
 * - se o modelo indicou o artigo (`pick`), ele tem de ser um dos aceitos; null = nenhum trata do assunto.
 */
export function chooseArticle(
  cands: Candidate[],
  o: {
    type?: "INC" | "REQ" | null;
    reportsProblem?: boolean;
    pick?: string | null | undefined;
  },
): Choice {
  const summary = cands.map((c) => ({
    id: c.article.id,
    title: c.article.title,
    score: c.score,
    terms: c.terms,
  }));
  if (!cands.length)
    return {
      chosen: null,
      reason: "Nenhum artigo tem assunto em comum com a mensagem.",
      candidates: summary,
    };
  const isRequest = (c: Candidate) => !!articleCondition(c.article).request;
  const usable = cands.filter((c) => {
    if (!isRelevant(c)) return false;
    if (o.type === "REQ") return isRequest(c);
    if (o.reportsProblem || o.type === "INC") return !isRequest(c);
    return true;
  });
  const best = cands[0];
  if (!usable.length) {
    const why = !isRelevant(best)
      ? `abaixo do limiar de relevância (${best.score} termo em comum: ${best.terms.join(", ")}; mínimo: 2, ou 1 no título)`
      : o.type === "REQ"
        ? "pedido (REQ) só usa artigo de pedido"
        : "relato de problema não usa artigo de pedido";
    return {
      chosen: null,
      reason: `Descartado: "${best.article.title}" — ${why}.`,
      candidates: summary,
    };
  }
  if (o.pick !== undefined) {
    const picked = usable.find((c) => c.article.id === o.pick);
    if (!picked)
      return {
        chosen: null,
        reason: `Descartado pelo modelo: nenhum dos candidatos trata do problema relatado (melhor pela busca: "${usable[0].article.title}").`,
        candidates: summary,
      };
    return {
      chosen: picked,
      reason: `Aceito: "${picked.article.title}" (${picked.score} termo(s) em comum: ${picked.terms.join(", ")}) e confirmado pelo modelo.`,
      candidates: summary,
    };
  }
  const top = usable[0];
  return {
    chosen: top,
    reason: `Aceito: "${top.article.title}" (${top.score} termo(s) em comum: ${top.terms.join(", ")}).`,
    candidates: summary,
  };
}
