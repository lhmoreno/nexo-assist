import { Agent } from "@mastra/core/agent";
import { z } from "zod";
import { db } from "./db";
import { articles } from "./schema";
import { ticketService } from "./ticket-client";
import {
  chooseArticle,
  rankArticles,
  type Article,
  type Candidate,
} from "./knowledge";
import { normalize, type Impact, type Urgency } from "./rules";
import { cleanTitle } from "./intake";
import { articleCondition } from "./knowledge";
import { say } from "./progress";
import { emptyFacts, type Facts } from "./facts";

/**
 * O modelo só CLASSIFICA e EXTRAI fatos (intenção, categoria, o que o usuário
 * disse sobre SO, afetados, urgência, o que já tentou). Prioridade, prazo,
 * duplicidade, privacidade, perguntas de esclarecimento, transferência e
 * confirmação são decididos em código (conversation.ts, rules.ts, facts.ts).
 */
const intentSchema = z.object({
  intent: z.enum([
    "knowledge",
    "list",
    "create",
    "update",
    "reopen",
    "transfer",
    "outside",
    "unclear",
  ]),
  type: z.enum(["INC", "REQ"]).nullable(),
  category: z
    .enum(["Acesso", "Rede e VPN", "Hardware", "Software", "E-mail", "Outros"])
    .nullable(),
  /** Só preencha o que o usuário DISSE; sem menção, null. */
  impact: z.enum(["empresa", "equipe", "pessoa", "baixo"]).nullable(),
  urgency: z.enum(["imediata", "hoje", "normal", "baixa"]).nullable(),
  confidence: z.number().min(0).max(1),
  title: z.string(),
  description: z.string(),
  ticketId: z.string().nullable(),
  answer: z.string(),
  missing: z.array(z.string()),
  tried: z.array(z.string()),
  os: z.string().nullable(),
  since: z.string().nullable(),
  deadline: z.string().nullable(),
  aboutOtherPerson: z.boolean(),
  /** A mensagem relata um problema/falha (e não só uma dúvida informativa). */
  reportsProblem: z.boolean(),
  /**
   * Entre os artigos candidatos do contexto, o id do que TRATA do problema
   * relatado; null se nenhum trata (não force um artigo parecido).
   */
  articleId: z.string().nullable(),
  /** Há um rascunho em edição e a mensagem é de outro assunto (não é correção dele). */
  topicChange: z.boolean(),
});
export type DecideContext = {
  /** Fatos já informados nesta conversa, extraídos de turnos anteriores. */
  facts: Facts;
  /** A última resposta do agente foi um artigo da central de ajuda. */
  knowledgeBefore: boolean;
  /** A última resposta do agente fez uma pergunta de esclarecimento. */
  continuing: boolean;
  /** Mensagens do funcionário que compõem o relato em andamento. */
  thread: string[];
  /** Primeiros nomes de outros funcionários, para detectar consulta de terceiros. */
  otherNames: string[];
  /** Rascunho que o funcionário pediu para editar, quando houver. */
  editing?: string | null;
  /** Artigos da central de ajuda com assunto em comum com a mensagem (busca em código, antes do modelo). */
  candidates?: Candidate[];
};
export type Decision = z.infer<typeof intentSchema>;
export type LlmUsage = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};
export const emptyContext = (): DecideContext => ({
  facts: emptyFacts(),
  knowledgeBefore: false,
  continuing: false,
  thread: [],
  otherNames: [],
  editing: null,
});

export type { Article };
/** Cache por turno: a mesma consulta nunca roda duas vezes na mesma resposta. */
export class TurnCache {
  private kb: Promise<Candidate[]> | null = null;
  private tickets: ReturnType<typeof ticketService.list> | null = null;
  readonly used: string[] = [];
  /**
   * Busca na central de ajuda, uma vez por resposta e em código (sem ferramenta do
   * modelo: cada ida e volta do modelo custava segundos). Só conta como consulta
   * (e só aparece no progresso) se algum artigo tiver assunto em comum.
   */
  knowledge(query: string) {
    if (!this.kb)
      this.kb = loadArticles().then((all) => {
        const found = rankArticles(query, all);
        if (found.length) {
          say("Conferindo a central de ajuda…");
          this.used.push("searchKnowledge");
        }
        return found;
      });
    return this.kb;
  }
  list(ownerId: string) {
    if (!this.tickets) {
      say("Consultando seus chamados…");
      this.used.push("ticketService.list");
      this.tickets = ticketService.list(ownerId);
    }
    return this.tickets;
  }
  get listed() {
    return this.tickets !== null;
  }
}
export const loadArticles = () => db.select().from(articles);
export const DEFAULT_MODEL = "openai/gpt-6-luna";
/**
 * O agente não usa ferramentas: a consulta à central de ajuda e aos chamados é
 * feita em código (ver TurnCache e conversation.ts) e os artigos candidatos
 * chegam no contexto. Cada ferramenta chamada pelo modelo era mais uma ida e
 * volta (uma resposta simples chegou a levar 8,8 s e 2 chamadas).
 */
const makeAgent = (ownerId: string) =>
  new Agent({
    id: "nexo-assist",
    name: "Nexo Assist",
    model: process.env.MASTRA_MODEL || DEFAULT_MODEL,
    instructions: `Você é o agente de service desk de TI da Nexo. Responda em português. Identifique a intenção e extraia fatos, sem inventar. Nunca afirme que criou, atualizou ou reabriu: o backend faz isso somente após confirmação. Pedidos de RH/financeiro/facilities são fora de escopo. Se não souber, marque confiança baixa. Não exponha dados pessoais. O usuário autenticado é ${ownerId}.

USE O CONTEXTO. Você recebe "Fatos já informados" e o histórico. Considere-os: não ignore o que a pessoa já disse e nunca peça de novo um dado que já está nos fatos. Correções valem mais que o dito antes ("na verdade é Windows 11" muda os para "Windows 11"). Em respostas curtas ("Windows 11", "só eu", "hoje"), entenda a que pergunta se referem pelo histórico. Devolva em cada campo o valor ATUAL e completo (os, tried, impact etc.), mesclando o que já se sabia com a mensagem nova.

Intenção:
- Saudações, agradecimentos e conversa social ("oi", "tudo bem?", "obrigado") NÃO são ambíguas: intent "unclear", confiança 0,9, sem transferir; em answer, cumprimente de volta e convide a descrever o problema de TI. Confiança baixa só para mensagens realmente incompreensíveis ou contraditórias.
- "knowledge": dúvida ou problema comum que um artigo da central de ajuda TRATA de fato. Só use se algum candidato listado em "Artigos candidatos" trata do assunto; em articleId devolva o id desse artigo, ou null se nenhum trata. Ter uma palavra em comum NÃO basta: um artigo sobre VPN não trata de Outlook, e "Redefinir senha" não trata de pedido de acesso a uma ferramenta. Se a mensagem anterior foi um artigo e o usuário diz que não resolveu, informa o SO, cita compromisso/prazo ou impedimento, a intenção agora é "create", nunca repetir o artigo.
- "create": quer abrir chamado, relata problema sem artigo aplicável, ou PEDE algo (acesso a uma ferramenta, equipamento, software, licença): pedido é type REQ e vai para chamado, a menos que um candidato marcado [pedido] trate exatamente desse pedido (ex.: instalar software aprovado, solicitar monitor). Reúna o relato de TODO o histórico recente, não só da última mensagem.
- "list": consulta de status/lista dos próprios chamados. "update": acrescentar informação a um chamado. "reopen": reabrir chamado resolvido. "transfer": pede analista/humano.
- Pergunta sobre chamado de outra pessoa (nome ou número que não é do usuário): aboutOtherPerson=true.
- reportsProblem=true quando a mensagem relata algo quebrado ou falhando; false para dúvidas informativas (horário, como solicitar algo) e para pedidos.

Campos:
- type: INC para falha/incidente, REQ para pedido de algo novo (acesso, equipamento, software, licença, conta).
- category: Acesso (contas, senhas, permissões, ferramentas), Rede e VPN, Hardware, Software, E-mail ou Outros (o que não couber nas demais).
- title: curto e objetivo, até 60 caracteres, no formato "Problema — detalhe" (ex.: "VPN não conecta no notebook — erro 809"; pedido: "Acesso ao Figma — projeto novo"). Nunca copie a frase do usuário nem use prefixos como "Abrir chamado".
- description: o problema em 1 ou 2 frases objetivas, reescritas (não a mensagem crua).
- since: desde quando acontece ("desde ontem"), senão null. tried: o que a pessoa já tentou. os: sistema operacional informado, senão null. deadline: compromisso ou prazo citado ("entrega hoje", "reunião às 15h"), senão null.
- impact: SÓ o que a pessoa disse sobre quem é AFETADO pelo problema (empresa, equipe, pessoa). "Para o time de vendas" num pedido de licença ou de caixa de e-mail NÃO é impacto: equipe/empresa só quando o problema (queda, indisponibilidade) atinge várias pessoas. Se não disse, null; não presuma. urgency: SÓ o que ela disse (imediata se não consegue trabalhar; hoje se há compromisso hoje; normal se pode esperar um pouco; baixa se disse "sem pressa"), senão null.
- topicChange: só importa quando há um rascunho em edição. true se a mensagem trata de OUTRO assunto; false se corrige ou complementa o rascunho (título, afetados, urgência, SO, prazo, descrição).
- Perguntas de esclarecimento, prioridade e prazo NÃO são sua tarefa: o backend decide.`,
    tools: {},
  });
const clip = (s: string, n = 280) => (s.length > n ? s.slice(0, n) + "…" : s);
export async function decide(
  ownerId: string,
  input: string,
  history: string[],
  ctx: DecideContext = emptyContext(),
  cache: TurnCache = new TurnCache(),
): Promise<{
  decision: Decision;
  tools: string[];
  mode: "mastra" | "demo";
  llm: LlmUsage | null;
}> {
  say("Entendendo sua mensagem…");
  if (process.env.DEMO_MODE === "true")
    return {
      decision: await demoDecision(input, ctx),
      tools: cache.used,
      mode: "demo",
      llm: null,
    };
  if (!process.env.OPENAI_API_KEY)
    throw new Error("Configure OPENAI_API_KEY ou ative DEMO_MODE=true.");
  const known = JSON.stringify(ctx.facts);
  const cands = (ctx.candidates ?? [])
    .map((c) => {
      const cond = articleCondition(c.article);
      return `- ${c.article.id}: ${c.article.title}${cond.request ? " [pedido]" : ""}${cond.os ? ` [o backend confere o SO (${cond.os.join(", ")}); não use isso para recusar o artigo]` : ""} — ${c.article.body.slice(0, 110)}`;
    })
    .join("\n");
  const result = await makeAgent(ownerId).generate(
    `Fatos já informados nesta conversa (JSON): ${known}\n\n${cands ? `Artigos candidatos da central de ajuda (a busca achou assunto em comum; confirme em articleId se algum trata do problema):\n${cands}\n\n` : "Artigos candidatos da central de ajuda: nenhum com assunto em comum.\n\n"}Histórico recente:\n${history
      .slice(-8)
      .map((h) => clip(h))
      .join(
        "\n",
      )}\n\n${ctx.knowledgeBefore ? "A última resposta do agente foi um artigo da central de ajuda.\n" : ""}${ctx.continuing ? "A última resposta do agente foi uma pergunta de esclarecimento sobre um chamado em preparo.\n" : ""}${ctx.editing ? `O funcionário pediu para EDITAR este rascunho; aplique a correção dele e mantenha o resto (não chame ferramentas neste turno): ${ctx.editing}\n` : ""}Mensagem atual: ${input}`,
    { structuredOutput: { schema: intentSchema } },
  );
  const usage = result.totalUsage;
  return {
    decision: intentSchema.parse(result.object),
    tools: cache.used,
    mode: "mastra",
    llm: {
      calls: Math.max(1, result.steps?.length ?? 1),
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      totalTokens: usage?.totalTokens ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Modo determinístico (DEMO_MODE=true): sem LLM, usado em testes e evals.
// ---------------------------------------------------------------------------
const plain = (x: string) =>
  ` ${x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()} `;
const followUp =
  /\b(hoje|entrega|urgente|prazo|parado|nao resolv|continua|ainda nao|preciso|reuniao|apresentacao)\b/;
const CORRECTION =
  /\b(equipe|empresa|titulo|urgente|urgencia|hoje|amanha|reuniao|entrega|windows|macos|muda\w*|troca\w*|altera\w*|corrig\w*|na verdade|prioridade|categoria|desde|tentei|reinstal\w*|reinici\w*|posso esperar|so eu|apenas eu|nao consigo trabalhar|descricao)\b/;
const PROBLEM =
  /\b(nao (conecta|abre|funciona|consigo|sincroniza|carrega|liga|toca|recebe|envia|imprime|reconhece|entrega)|erro|falha|falhando|problema|trav\w*|lent[oa]|pisca\w*|piscando|sem (acesso|e-?mail|internet|rede|sistema|energia|imagem)|bloquead\w*|parou|caiu|caindo|quebr\w*|sumiu|mudo|fecha\w*|congel\w*|desconect\w+|fora do ar)\b/;
export function osFrom(text: string): string | null {
  const m = text.match(
    /windows\s*(10|11)|\bwin\s*(10|11)\b|macos|mac os|linux|ubuntu|android|\bios\b/i,
  );
  if (!m) return null;
  const v = m[0].toLowerCase().replace(/\s+/g, " ");
  const num = v.match(/(10|11)/)?.[0];
  if (num) return `Windows ${num}`;
  return /mac/.test(v) ? "macOS" : m[0];
}
function demoTitle(s: string, story: string, os: string | null) {
  const code = s.match(/erro\s*(\d{3,})/)?.[1];
  if (/vpn/.test(s))
    return `VPN não conecta${/notebook/.test(s) ? " no notebook" : ""}${code ? ` — erro ${code}` : ""}`;
  if (/monitor/.test(s) && /pisca|piscando/.test(s))
    return "Monitor externo piscando";
  if (
    /(sem acesso|nao consigo acessar).*(rede|internet)|rede.*(caiu|fora)/.test(
      s,
    )
  )
    return /equipe|empresa/.test(s)
      ? "Sem acesso à rede — equipe afetada"
      : "Sem acesso à rede";
  if (/email|outlook/.test(s) && /sincron/.test(s))
    return "E-mail não sincroniza";
  if (/senha/.test(s) && /bloquead/.test(s)) return "Senha bloqueada";
  if (/lent/.test(s) && /notebook|computador/.test(s))
    return `Notebook lento${/atualiza/.test(s) ? " após atualização" : ""}${os ? ` (${os})` : ""}`;
  const first = story
    .split(/[.;,]|\s+(?:e|mas|desde)\s+/i)[0]
    .replace(/^\s*(?:meu|minha|o|a|os|as)\s+/i, "");
  return cleanTitle(first, 60);
}
const reply = (kind: "greeting") =>
  kind === "greeting"
    ? "Olá! Sou o assistente de TI da Nexo. Descreva seu problema ou dúvida, ou escolha uma opção rápida."
    : "";
export async function demoDecision(
  rawInput: string,
  ctx: DecideContext = emptyContext(),
): Promise<Decision> {
  const input = rawInput,
    t = normalize(input),
    raw = plain(input),
    id = input.match(/(?:INC|REQ)-\d+/i)?.[0]?.toUpperCase() || null;
  const other = ctx.otherNames.some((n) => raw.includes(plain(n)));
  const reports = PROBLEM.test(raw);
  // Pedido de algo novo (acesso, licença, equipamento, software): tipo REQ.
  const isRequest =
    !reports &&
    /\b(preciso|precisamos|quero|queremos|solicit\w+|gostaria de|pedir|pedido|liberar)\b.*\b(acesso|licenca|conta|monitor|mouse|teclado|headset|adaptador|software|programa|aplicativo|figma|ferramenta|caixa|notebook novo|equipamento|usb)/.test(
      raw,
    );
  // Artigo da central de ajuda só se tratar do assunto (limiar + tipo da mensagem).
  const picked = chooseArticle(ctx.candidates ?? [], {
    type: isRequest ? "REQ" : reports ? "INC" : null,
    reportsProblem: reports,
  });
  const hasArticle = !!picked.chosen;
  const groupHit = /(equipe|time inteiro|setor|empresa|todos)/.test(raw);
  const baseIntent =
    t.includes("analista") || t.includes("humano") || t.includes("atendente")
      ? "transfer"
      : /\b(rh|ferias|salario|holerite|beneficio|beneficios)\b/.test(raw)
        ? "outside"
        : t.includes("reabr")
          ? "reopen"
          : t.split(" ").includes("atualizar") ||
              t.includes("complementar") ||
              t.includes("acrescentar")
            ? "update"
            : (t.includes("chamado") &&
                  (t.includes("status") ||
                    t.includes("consulta") ||
                    t.includes("meus") ||
                    other)) ||
                (id &&
                  t
                    .replace(/(inc|req) ?\d+/g, "")
                    .trim()
                    .split(" ").length < 3)
              ? "list"
              : t.includes("abrir") || t.includes("criar")
                ? "create"
                : reports && groupHit
                  ? "create"
                  : hasArticle
                    ? "knowledge"
                    : reports || isRequest
                      ? "create"
                      : "unclear";
  const greeting =
    baseIntent === "unclear" &&
    /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|obrigad[oa]|valeu|hey|e ai)\b/.test(
      raw.trim(),
    );
  const sticky = ["knowledge", "unclear", "create"].includes(baseIntent);
  // "Na verdade é Windows 11": complementa o relato em andamento, não é um assunto novo.
  const correction =
    !!osFrom(input) &&
    !!ctx.facts.problem &&
    baseIntent === "unclear" &&
    !followUp.test(raw);
  const intent: Decision["intent"] = correction
    ? "knowledge"
    : sticky && (ctx.continuing || (ctx.knowledgeBefore && followUp.test(raw)))
      ? "create"
      : baseIntent;
  // O relato inclui as mensagens anteriores do mesmo atendimento.
  const story = (
    intent === "create" || intent === "knowledge"
      ? [...ctx.thread.filter((m) => m !== input), input]
      : [input]
  ).join(". ");
  const s = plain(story);
  const category = /vpn|wi-?fi|\brede\b|internet|cabeada/.test(s)
    ? "Rede e VPN"
    : /e-?mail|outlook|caixa de/.test(s)
      ? "E-mail"
      : /senha|acesso|login|permiss|figma|conta\b/.test(s)
        ? "Acesso"
        : /notebook|monitor|mouse|teclado|impressora|headset|computador|adaptador|usb/.test(
              s,
            )
          ? "Hardware"
          : /software|aplicativo|programa|licenc|instal|excel|photoshop/.test(s)
            ? "Software"
            : "Outros";
  // Só o que a pessoa disse nesta mensagem; o resto vem dos fatos já guardados.
  const impact: Impact | null =
    /(toda a empresa|empresa inteira|todos os funcionarios|todo mundo|empresa)/.test(
      raw,
    )
      ? "empresa"
      : /(equipe|time inteiro|setor|todos aqui)/.test(raw)
        ? "equipe"
        : /(so eu|apenas eu|somente eu|so comigo|so eu fui|so afeta eu)/.test(
              raw,
            )
          ? "pessoa"
          : null;
  const urgency: Urgency | null =
    /(sem pressa|sem urgencia|nao e urgente|nao tem urgencia)/.test(raw)
      ? "baixa"
      : /(nao consigo trabalhar|parado|sem acesso|impedid|nao consigo acessar)/.test(
            raw,
          )
        ? "imediata"
        : /\bhoje\b|entrega|urgente|reuniao|apresentacao/.test(raw)
          ? "hoje"
          : /(posso esperar)/.test(raw)
            ? "normal"
            : null;
  const os = osFrom(input);
  const titleOverride = input
    .match(/t[ií]tulo\s*(?:para|:|=)\s*["“]?([^"”\n]+?)["”]?\s*$/i)?.[1]
    ?.trim();
  const since = input.match(/\bdesde\s+[^,.;]+/i)?.[0].trim() ?? null;
  const deadline =
    input.match(
      /(?:reuni[aã]o|entrega|apresenta[cç][aã]o|fechamento|prazo)[^,.;]*?\d{1,2}\s?h(?:\s?\d{2})?/i,
    )?.[0] ||
    story.match(
      /(?:entrega|reuni[aã]o|apresenta[cç][aã]o|fechamento|prazo)[^,.;]*?(?:hoje|amanh[aã])/i,
    )?.[0] ||
    (/\bhoje\b/.test(raw) ? "hoje" : /urgente/.test(raw) ? "urgente" : null);
  const subject = /vpn/.test(s) ? "o cliente de VPN" : "o equipamento";
  const tried: string[] = [];
  if (/ja reinstal|reinstalei/.test(s)) tried.push(`Reinstalou ${subject}`);
  if (/reinici|reboot/.test(s)) tried.push("Reiniciou o computador");
  if (/outra rede|rede diferente/.test(s)) tried.push("Testou em outra rede");
  // Primeira oração do relato, sem respostas curtas, como descrição do problema.
  const problemSentence =
    story
      .split(/\.\s/)
      .filter(
        (x) =>
          normalize(x) && !/^(sim|nao|n[aã]o|ainda|windows)\b/i.test(x.trim()),
      )
      .map((x) =>
        x.replace(/^\s*(?:abrir chamado|quero abrir um chamado)[:\s-]*/i, ""),
      )
      .find((x) => x.trim().length > 3) || "";
  const problem = problemSentence
    .replace(/\s+e\s+(?:tenho|preciso|tenho que)\b.*$/i, "")
    .replace(/^(?:[eé]\s+)/i, "")
    .trim();
  const sentence = problem
    ? problem[0].toUpperCase() + problem.slice(1).replace(/[.!\s]+$/, "") + "."
    : "";
  return {
    intent,
    type: intent === "create" ? (isRequest ? "REQ" : "INC") : null,
    articleId: picked.chosen?.article.id ?? null,
    category,
    impact,
    urgency,
    confidence: intent === "unclear" && !greeting ? 0.4 : 0.85,
    title: titleOverride || demoTitle(s, problem || input, os ?? ctx.facts.os),
    description: sentence || input,
    ticketId: id,
    answer: greeting ? reply("greeting") : "",
    missing: /^(abrir|criar) chamado( de ti)?$/.test(t)
      ? ["descrição do problema"]
      : [],
    tried,
    os,
    since,
    deadline,
    aboutOtherPerson: other && !t.includes("meus"),
    reportsProblem: reports,
    topicChange: !!ctx.editing && !CORRECTION.test(raw),
  };
}
