import { eq } from "drizzle-orm";
import { db } from "./db";
import { articles, conversations, messages, tickets, users } from "./schema";
import { slaDue } from "./rules";
import { emptyFacts } from "./facts";
export { analystTeams } from "./teams";

const USERS = [
  ["u-ana", "Ana Paula", "ana.paula@nexo.com", "employee"],
  ["u-bruno", "Bruno Lima", "bruno.lima@nexo.com", "employee"],
  ["u-carla", "Carla Souza", "carla.souza@nexo.com", "employee"],
  ["u-diego", "Diego Ramos", "diego.ramos@nexo.com", "employee"],
  ["u-elisa", "Elisa Prado", "elisa.prado@nexo.com", "employee"],
  ["u-fabio", "Fábio Nunes", "fabio.nunes@nexo.com", "employee"],
  ["u-gabi", "Gabriela Rocha", "gabriela.rocha@nexo.com", "employee"],
  ["a-joao", "João Martins", "joao.martins@nexo.com", "analyst"],
  ["a-marina", "Marina Costa", "marina.costa@nexo.com", "analyst"],
] as const;

type T = {
  id: string;
  owner: string;
  type: "INC" | "REQ";
  title: string;
  description: string;
  category: string;
  impact?: string;
  priority: "Crítica" | "Alta" | "Média" | "Baixa";
  status: string;
  /** Dias desde a abertura. */
  created: number;
  /** Dias desde a última atualização. */
  updated: number;
  /** Dias desde a resolução (só resolvidos). */
  resolved?: number;
};
/**
 * Cobertura do Anexo B: aberto, vencido (INC-20311, INC-20880), resolvido
 * recentemente e reabrível (INC-20150, 4 dias), resolvido antigo (INC-19877,
 * INC-19410) e chamados de outros funcionários.
 */
const TICKETS: T[] = [
  {
    id: "INC-20311",
    owner: "u-ana",
    type: "INC",
    title: "Notebook lento após atualização do Windows",
    description:
      "Problema: Lentidão geral desde a atualização de 15/10. Reiniciar e rodar o diagnóstico da central não resolveu.\nSistema operacional: Windows 11.\nJá tentou: reiniciar; diagnóstico da central.\nAfetados: Só a própria pessoa.\nCompromisso: Normal.",
    category: "Hardware",
    priority: "Média",
    status: "Aguardando analista",
    created: 7,
    updated: 5,
  },
  {
    id: "INC-20298",
    owner: "u-ana",
    type: "INC",
    title: "Acesso à pasta Financeiro no SharePoint",
    description:
      "Problema: Sem permissão para abrir a pasta Financeiro no SharePoint.\nSistema operacional: não informado.\nJá tentou: sair e entrar novamente.\nAfetados: Só a própria pessoa.\nCompromisso: Normal.",
    category: "Acesso",
    priority: "Média",
    status: "Em andamento",
    created: 1,
    updated: 0,
  },
  {
    id: "REQ-10442",
    owner: "u-ana",
    type: "REQ",
    title: "Segundo monitor para home office",
    description:
      "Problema: Pedido de um segundo monitor para trabalho remoto.\nAfetados: Só a própria pessoa.\nCompromisso: sem compromisso informado.",
    category: "Hardware",
    priority: "Baixa",
    status: "Aprovado",
    created: 7,
    updated: 2,
  },
  {
    id: "INC-20150",
    owner: "u-ana",
    type: "INC",
    title: "Senha do SAP bloqueada",
    description:
      "Problema: Senha do SAP bloqueada após tentativas de acesso.\nSistema operacional: Windows 11.\nJá tentou: redefinir pelo portal.\nAfetados: Só a própria pessoa.\nCompromisso: Normal.",
    category: "Acesso",
    priority: "Média",
    status: "Resolvido",
    created: 5,
    updated: 4,
    resolved: 4,
  },
  {
    id: "INC-19877",
    owner: "u-ana",
    type: "INC",
    title: "Outlook não sincroniza no celular",
    description:
      "Problema: Outlook parou de sincronizar no celular.\nJá tentou: reinstalar o aplicativo.",
    category: "E-mail",
    priority: "Média",
    status: "Resolvido",
    created: 95,
    updated: 90,
    resolved: 90,
  },
  {
    id: "INC-19410",
    owner: "u-ana",
    type: "INC",
    title: "Troca de senha da rede",
    description: "Problema: Troca de senha da rede corporativa.",
    category: "Acesso",
    priority: "Baixa",
    status: "Resolvido",
    created: 140,
    updated: 140,
    resolved: 140,
  },
  {
    id: "INC-20880",
    owner: "u-bruno",
    type: "INC",
    title: "VPN não conecta — erro 809",
    description:
      "Problema: VPN não conecta e mostra o erro 809.\nSistema operacional: Windows 11.\nJá tentou: reinstalar o cliente de VPN.\nAfetados: Só a própria pessoa.\nCompromisso: hoje.",
    category: "Rede e VPN",
    priority: "Alta",
    status: "Aberto",
    created: 2,
    updated: 1,
  },
  {
    id: "INC-20901",
    owner: "u-carla",
    type: "INC",
    title: "E-mail sem sincronização",
    description:
      "Problema: O e-mail não sincroniza desde ontem.\nSistema operacional: Windows 10.\nJá tentou: reiniciar o aplicativo.",
    category: "E-mail",
    priority: "Média",
    status: "Aberto",
    created: 1,
    updated: 0,
  },
  {
    id: "REQ-10510",
    owner: "u-diego",
    type: "REQ",
    title: "Instalar software de modelagem aprovado",
    description: "Problema: Instalação do software de modelagem do portal.",
    category: "Software",
    priority: "Baixa",
    status: "Aprovado",
    created: 3,
    updated: 1,
  },
  {
    id: "INC-20519",
    owner: "u-elisa",
    type: "INC",
    title: "Sem acesso à rede — equipe afetada",
    description:
      "Problema: A equipe inteira ficou sem acesso à rede.\nAfetados: Equipe.\nCompromisso: Imediata (trabalho parado).",
    category: "Rede e VPN",
    priority: "Crítica",
    status: "Aguardando analista",
    created: 0,
    updated: 0,
  },
  {
    id: "INC-20102",
    owner: "u-fabio",
    type: "INC",
    title: "Acesso à VPN liberado",
    description: "Problema: Acesso à VPN para trabalho remoto.",
    category: "Rede e VPN",
    priority: "Média",
    status: "Resolvido",
    created: 25,
    updated: 20,
    resolved: 20,
  },
  {
    id: "INC-20733",
    owner: "u-gabi",
    type: "INC",
    title: "Acesso a pasta compartilhada",
    description: "Problema: Sem acesso à pasta compartilhada da equipe.",
    category: "Acesso",
    priority: "Média",
    status: "Em andamento",
    created: 1,
    updated: 0,
  },
];

export const ARTICLES = [
  [
    "vpn",
    "VPN com erro 809",
    "No Windows 10, reinstale o cliente de VPN pelo portal de softwares e reinicie o computador. Se o erro 809 continuar, abra um chamado.",
    "vpn 809 rede",
    '{"os":["Windows 10"]}',
  ],
  [
    "horario",
    "Horário do service desk",
    "Atendimento de segunda a sexta, das 8h às 18h. Chamados críticos têm plantão 24 horas.",
    "horario atendimento suporte",
    null,
  ],
  [
    "senha",
    "Redefinir senha corporativa",
    "Use o portal de identidade e confirme com o segundo fator. Se não tiver acesso, solicite apoio.",
    "senha acesso login",
    null,
  ],
  [
    "email",
    "E-mail sem sincronizar",
    "Verifique a conexão, reinicie o aplicativo e confira se a caixa está cheia.",
    "email outlook sincronizacao",
    null,
  ],
  [
    "wifi",
    "Conectar ao Wi-Fi corporativo",
    "Selecione Nexo-Corp, entre com suas credenciais corporativas e aceite o certificado.",
    "wifi rede conexao",
    null,
  ],
  [
    "software",
    "Instalar software aprovado",
    "Abra o portal de softwares e selecione o aplicativo aprovado. Para software novo, abra uma requisição.",
    "software instalar aplicativo",
    '{"request":true}',
  ],
  [
    "monitor",
    "Solicitar monitor",
    "Peça um monitor pelo service desk e informe local de entrega e justificativa.",
    "monitor hardware equipamento",
    '{"request":true}',
  ],
  [
    "mfa",
    "Problemas com autenticação em dois fatores",
    "Use um código de recuperação ou solicite redefinição do MFA ao service desk.",
    "mfa autenticacao token",
    null,
  ],
] as const;

type Msg = {
  sender: "employee" | "agent" | "analyst" | "system";
  body: string;
  /** Minutos atrás. */
  ago: number;
  trace?: Record<string, unknown>;
};
const agentTrace = (intent: string, extra: Record<string, unknown> = {}) => ({
  intent,
  tools: [],
  rules: [],
  reason: "Conversa de exemplo.",
  facts: emptyFacts(),
  done: false,
  confidence: 1,
  ...extra,
});
const handoff = (
  reason: string,
  summary: string[],
  extra: Record<string, unknown> = {},
  dueMin = 25,
) => ({
  body: ["Resumo para o analista", ...summary].join("\n"),
  trace: {
    kind: "handoff",
    reason,
    dueAt: Date.now() + dueMin * 60000,
    ...extra,
  },
});

/**
 * Cria (ou atualiza) os dados de exemplo. Idempotente: chamados reais não são
 * sobrescritos; as conversas `c-demo-*` são fixtures e voltam ao estado inicial.
 */
export async function seedDatabase() {
  const now = Date.now(),
    days = (n: number) => now - n * 86400000;
  for (const [id, name, email, role] of USERS)
    await db
      .insert(users)
      .values({ id, name, email, role })
      .onConflictDoNothing();
  for (const t of TICKETS) {
    const created = days(t.created);
    await db
      .insert(tickets)
      .values({
        id: t.id,
        ownerId: t.owner,
        type: t.type,
        title: t.title,
        description: t.description,
        category: t.category,
        impact: t.impact ?? (t.priority === "Crítica" ? "equipe" : "pessoa"),
        urgency: t.priority === "Crítica" ? "imediata" : "normal",
        priority: t.priority,
        status: t.status,
        dueAt: slaDue(created, days(t.updated), t.priority),
        resolvedAt: t.resolved === undefined ? null : days(t.resolved),
        createdAt: created,
        updatedAt: days(t.updated),
      })
      .onConflictDoNothing();
  }
  for (const [id, title, body, keywords, condition] of ARTICLES)
    await db
      .insert(articles)
      .values({ id, title, body, keywords, condition })
      .onConflictDoUpdate({
        target: articles.id,
        set: { title, body, keywords, condition },
      });
  const convs: {
    id: string;
    user: string;
    status: "agent" | "waiting" | "analyst" | "closed";
    analyst?: string;
    msgs: (Msg | ReturnType<typeof handoff>)[];
  }[] = [
    {
      id: "c-demo-carla",
      user: "u-carla",
      status: "waiting",
      msgs: [
        {
          sender: "employee",
          body: "Preciso de acesso ao SAP ainda hoje",
          ago: 2,
        },
        {
          sender: "agent",
          body: "Encaminhei sua conversa para o Suporte N1. Motivo: solicitação do funcionário. Um analista fala com você em até 2 h úteis.",
          ago: 2,
          trace: agentTrace("transfer", { done: true }),
        },
        handoff(
          "solicitação do funcionário",
          [
            "Resumo: Carla Souza pediu para falar com um analista.",
            "Fila: Suporte N1 · atendimento padrão",
            "Motivo da transferência: solicitação do funcionário",
            "Chamado: nenhum associado a esta conversa",
            "Problema: Acesso ao SAP necessário hoje",
          ],
          { priority: "Alta", queue: "N1", queueWhy: "atendimento padrão" },
        ),
      ],
    },
    {
      id: "c-demo-bruno",
      user: "u-bruno",
      status: "waiting",
      msgs: [
        {
          sender: "employee",
          body: "A VPN continua com erro 809. Já reinstalei e nada resolve.",
          ago: 4,
        },
        {
          sender: "agent",
          body: "Encaminhei sua conversa para o Suporte N2. Motivo: classificação com baixa confiança. Um analista fala com você em até 2 h úteis.",
          ago: 4,
          trace: agentTrace("unclear", { confidence: 0.41, done: true }),
        },
        handoff(
          "classificação com baixa confiança (41%)",
          [
            "Resumo: Bruno Lima fez um pedido que o agente não conseguiu classificar com segurança.",
            "Fila: Suporte N2 · baixa confiança do agente",
            "Motivo da transferência: classificação com baixa confiança (41%)",
            "Chamado: INC-20880 · VPN não conecta — erro 809 (Aberto)",
            "Problema: VPN com erro 809 persistente",
            "Prioridade: Alta",
            "Já tentado: reinstalou o cliente de VPN",
          ],
          {
            ticketId: "INC-20880",
            priority: "Alta",
            confidence: 0.41,
            queue: "N2",
            queueWhy: "baixa confiança do agente",
          },
          60,
        ),
      ],
    },
    {
      id: "c-demo-diego",
      user: "u-diego",
      status: "analyst",
      analyst: "a-joao",
      msgs: [
        {
          sender: "employee",
          body: "Como instalo o software aprovado?",
          ago: 20,
        },
        {
          sender: "agent",
          body: "Abra o portal de softwares e selecione o aplicativo aprovado. Para software novo, abra uma requisição.\n\nFonte: Instalar software aprovado.",
          ago: 20,
          trace: agentTrace("knowledge", { tools: ["searchKnowledge"] }),
        },
        {
          sender: "employee",
          body: "O software de modelagem não aparece no portal",
          ago: 14,
        },
        {
          sender: "system",
          body: "João Martins assumiu · agent pausado",
          ago: 10,
        },
        {
          sender: "analyst",
          body: "Oi, Diego! Vou liberar o software de modelagem no seu perfil agora. Pode fechar e abrir o portal em um minuto?",
          ago: 9,
          trace: { analystId: "a-joao" },
        },
      ],
    },
    {
      id: "c-demo-elisa",
      user: "u-elisa",
      status: "waiting",
      msgs: [
        {
          sender: "employee",
          body: "A equipe inteira ficou sem acesso à rede.",
          ago: 3,
        },
        {
          sender: "agent",
          body: "Isso afeta a equipe e é crítico: abri o chamado INC-20519 com prioridade Crítica e prazo em 1 h. Atendimento crítico: encaminhei sua conversa para o Suporte N2; um analista fala com você em até 15 min.",
          ago: 3,
          trace: agentTrace("create", {
            ticket: { id: "INC-20519" },
            priority: "Crítica",
            rules: ["Chamado crítico: transferência após confirmar"],
            done: true,
          }),
        },
        handoff(
          "chamado crítico",
          [
            "Resumo: Elisa Prado abriu um chamado crítico: a queda afeta a equipe.",
            "Fila: Suporte N2 · chamado crítico",
            "Motivo da transferência: chamado crítico",
            "Chamado: INC-20519 · Sem acesso à rede — equipe afetada (Aguardando analista)",
            "Problema: A equipe inteira ficou sem acesso à rede",
            "Prioridade: Crítica",
          ],
          {
            ticketId: "INC-20519",
            priority: "Crítica",
            queue: "N2",
            queueWhy: "chamado crítico",
          },
          12,
        ),
      ],
    },
    {
      id: "c-demo-fabio",
      user: "u-fabio",
      status: "closed",
      msgs: [
        {
          sender: "employee",
          body: "Como conecto no Wi-Fi corporativo?",
          ago: 60 * 5,
        },
        {
          sender: "agent",
          body: "Selecione Nexo-Corp, entre com suas credenciais corporativas e aceite o certificado.\n\nFonte: Conectar ao Wi-Fi corporativo.",
          ago: 60 * 5,
          trace: agentTrace("knowledge", {
            tools: ["searchKnowledge"],
            done: true,
          }),
        },
        { sender: "employee", body: "Isso resolveu", ago: 60 * 5 - 1 },
        { sender: "system", body: "Atendimento encerrado.", ago: 60 * 5 - 2 },
      ],
    },
    {
      id: "c-demo-gabi",
      user: "u-gabi",
      status: "agent",
      msgs: [
        {
          sender: "employee",
          body: "Preciso de acesso a uma pasta compartilhada.",
          ago: 30,
        },
        {
          sender: "agent",
          body: "Você já tem o chamado INC-20733 aberto sobre isso (Em andamento). Quer acrescentar alguma informação a ele?",
          ago: 30,
          trace: agentTrace("knowledge", { tools: ["ticketService.list"] }),
        },
      ],
    },
  ];
  for (const c of convs) {
    const last = Math.min(...c.msgs.map((m) => ("sender" in m ? m.ago : 1)));
    const ts = now - last * 60000;
    await db.delete(messages).where(eq(messages.conversationId, c.id));
    await db.delete(conversations).where(eq(conversations.id, c.id));
    await db.insert(conversations).values({
      id: c.id,
      userId: c.user,
      status: c.status,
      analystId: c.analyst ?? null,
      draft: null,
      messageCount: c.msgs.filter(
        (m) => "sender" in m && m.sender === "employee",
      ).length,
      createdAt: ts,
      updatedAt: ts,
    });
    let n = 0;
    for (const m of c.msgs) {
      const ago = "sender" in m ? m.ago : 1;
      await db.insert(messages).values({
        id: `m-${c.id}-${n++}`,
        conversationId: c.id,
        sender: "sender" in m ? m.sender : "system",
        body: m.body,
        trace: m.trace ? JSON.stringify(m.trace) : null,
        createdAt: now - ago * 60000 + n,
      });
    }
  }
}
