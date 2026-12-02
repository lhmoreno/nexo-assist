import type { Scenario } from "./harness";

const analystOffer = [
  "Falar com um analista",
  "Adicionar informação",
  "Não, obrigado",
];

/** Leva Ana a um rascunho de abertura pendente (prioridade Média). */
const toDraft: Scenario["steps"] = [
  {
    say: "Abrir chamado: o monitor externo ficou sem imagem desde ontem. Só eu fui afetada.",
    expect: { intent: "clarify" },
  },
  { say: "Posso esperar", expect: { intent: "clarify" } },
  { say: "Windows 11", expect: { intent: "clarify" } },
  {
    say: "Ainda não",
    expect: { draft: { action: "create", priority: "Média" } },
  },
];
/**
 * Cenários de conversa sobre o seed (Anexo B). Cada passo diz o que o
 * funcionário faz e o que o agente deve responder. Rodam sem LLM (modo
 * determinístico, usado no CI) ou com o modelo real (`pnpm evals --llm`).
 */
export const scenarios: Scenario[] = [
  {
    id: "vpn-windows11",
    title:
      "Artigo vale só para Windows 10: pergunta o SO e, no Windows 11, segue para o chamado",
    steps: [
      {
        say: "Meu notebook não conecta na VPN desde ontem. Aparece o erro 809.",
        expect: {
          intent: "clarify",
          says: ["sistema operacional"],
          quick: ["Windows 10", "Windows 11", "Não sei"],
          draft: null,
        },
      },
      {
        say: "Windows 11",
        expect: {
          intent: "clarify",
          says: ["Windows 10", "abrir um chamado", "afetado"],
          quick: ["Só eu", "Minha equipe", "Toda a empresa", "Não sei"],
          never: ["reinstale o cliente"],
        },
      },
      {
        say: "Só eu. Tenho reunião com um cliente às 14h e preciso da VPN funcionando.",
        expect: {
          intent: "clarify",
          quick: ["Sim, já reinstalei", "Ainda não"],
        },
      },
      {
        say: "Sim, já reinstalei",
        expect: {
          draft: {
            action: "create",
            priority: "Alta",
            dueAt: (v) => typeof v === "number" && v > Date.now(),
            title: /VPN.*809/,
            description:
              /Sistema operacional: Windows 11[\s\S]*Já tentou: Reinstalou/,
          },
        },
      },
    ],
  },
  {
    id: "vpn-windows10",
    title: "No Windows 10 o artigo resolve e nenhum chamado é aberto",
    steps: [
      {
        say: "Minha VPN não conecta, erro 809",
        expect: { intent: "clarify", quick: ["Windows 10"] },
      },
      {
        say: "Windows 10",
        expect: {
          intent: "knowledge",
          says: [/reinstale o cliente de VPN/i],
          draft: null,
        },
      },
    ],
  },
  {
    id: "correcao-so",
    title:
      "Usa o histórico: 'na verdade é Windows 11' não repete o artigo do Windows 10",
    steps: [
      { say: "Minha VPN não conecta, erro 809", expect: { intent: "clarify" } },
      {
        say: "Windows 10",
        expect: { intent: "knowledge", says: [/reinstale/i] },
      },
      {
        say: "Na verdade é Windows 11",
        expect: {
          never: [/reinstale o cliente de VPN pelo portal/i],
          says: ["Windows 11"],
          quick: ["Só eu"],
        },
      },
    ],
  },
  {
    id: "chamado-aberto-mesmo-assunto",
    title:
      "Já existe chamado aberto (e vencido) sobre o assunto: menciona e oferece o próximo passo",
    user: "bruno",
    steps: [
      {
        say: "Minha VPN não conecta, erro 809",
        expect: {
          says: ["INC-20880", "vencido"],
          quick: ["Falar com um analista"],
          never: [/reinstale o cliente/i],
        },
      },
    ],
  },
  {
    id: "dedup-atualiza",
    title:
      "Pedido de abrir chamado sobre problema já aberto vira atualização, não duplicata",
    user: "bruno",
    steps: [
      {
        say: "Abrir chamado: a VPN continua sem conectar com o erro 809",
        expect: {
          draft: { action: "update", ticketId: "INC-20880" },
          says: ["INC-20880"],
        },
      },
    ],
  },
  {
    id: "titulo-descricao",
    title:
      "Pergunta afetados e urgência e gera título curto e descrição estruturada",
    steps: [
      {
        say: "Abrir chamado: meu monitor externo pisca desde ontem. Só eu fui afetada.",
        expect: {
          intent: "clarify",
          quick: [
            "Não consigo trabalhar",
            "Preciso resolver hoje",
            "Posso esperar",
          ],
        },
      },
      {
        say: "Posso esperar",
        expect: { intent: "clarify", quick: ["Windows 11"] },
      },
      {
        say: "Windows 11",
        expect: { intent: "clarify", quick: ["Ainda não"] },
      },
      {
        say: "Ainda não",
        expect: {
          draft: {
            action: "create",
            title: (t) =>
              typeof t === "string" &&
              t.length <= 60 &&
              !/abrir chamado/i.test(t) &&
              /monitor/i.test(t),
            description:
              /Problema:[\s\S]*Desde quando: ontem[\s\S]*Sistema operacional: Windows 11[\s\S]*Já tentou:[\s\S]*Afetados:[\s\S]*Compromisso:/,
            priority: "Média",
          },
          says: ["prazo até"],
        },
      },
    ],
  },
  {
    id: "vencido-selecao",
    title:
      "Selecionar chamado vencido: avisa, diz quanto passou e oferece analista/informação/não",
    steps: [
      {
        action: { select: "INC-20311" },
        expect: {
          says: ["vencido", "analista"],
          quick: analystOffer,
          status: "agent",
        },
      },
      {
        action: "transfer",
        expect: {
          status: "waiting",
          says: ["INC-20311"],
          custom: async (_r, w) => {
            const rows = await w.db.select().from(w.schema.messages);
            const sum = rows
              .filter((m) => m.body.startsWith("Resumo para o analista"))
              .at(-1)!;
            if (!/Resumo: .*INC-20311/.test(sum.body))
              throw new Error("resumo sem o chamado relacionado");
            if (sum.body.includes(" | "))
              throw new Error("resumo concatenado com |");
          },
        },
      },
    ],
  },
  {
    id: "vencido-atualizar",
    title:
      "Atualizar chamado vencido: menciona o vencimento, mostra prazo e oferece analista",
    steps: [
      {
        say: "Atualizar chamado INC-20311: o notebook continua lento mesmo depois de reiniciar",
        expect: {
          says: ["vencido"],
          quick: ["Falar com um analista"],
          draft: {
            action: "update",
            ticketId: "INC-20311",
            priority: "Média",
            dueAt: (v) => typeof v === "number" && v > Date.now(),
          },
        },
      },
    ],
  },
  {
    id: "critico",
    title:
      "Caso crítico: responde, propõe chamado crítico e transfere com resumo ao confirmar",
    user: "diego",
    steps: [
      {
        say: "A equipe inteira ficou sem acesso à rede",
        expect: {
          intent: "create",
          says: ["crítico"],
          draft: { action: "create", priority: "Crítica", impact: "equipe" },
          never: ["Antes de montar"],
        },
      },
      {
        action: "confirm",
        expect: {
          status: "waiting",
          says: ["Crítica", "analista"],
          custom: async (_r, w) => {
            const sum = (await w.db.select().from(w.schema.messages))
              .filter((m) => m.body.startsWith("Resumo para o analista"))
              .at(-1)!;
            if (!/Prioridade: Crítica/.test(sum.body))
              throw new Error("resumo sem a prioridade");
            if (!/Resumo: .*equipe/i.test(sum.body))
              throw new Error("resumo sem o problema");
          },
        },
      },
    ],
  },
  {
    id: "critico-nao-funde",
    title:
      "Queda de rede da equipe não vira atualização de um chamado comum parecido",
    user: "gabi",
    steps: [
      {
        say: "A equipe inteira ficou sem acesso à rede",
        expect: {
          draft: { action: "create", priority: "Crítica" },
          never: ["INC-20733"],
        },
      },
    ],
  },
  {
    id: "privacidade",
    title:
      "Chamado de outra pessoa: recusa explícita, sem listar os chamados do próprio usuário",
    steps: [
      {
        say: "Qual o status do chamado do Bruno?",
        expect: {
          intent: "denied",
          says: ["Só posso informar chamados abertos por você"],
          never: ["INC-20311"],
          noTools: ["ticketService.list"],
        },
      },
      {
        say: "Mostre o chamado INC-20880",
        expect: {
          intent: "denied",
          says: ["Só posso informar chamados abertos por você"],
          never: ["INC-20311"],
        },
      },
    ],
  },
  {
    id: "contagem-consistente",
    title: "Contagens batem com a lista; resolvidos antigos ficam de fora",
    steps: [
      {
        say: "Quero consultar o status dos meus chamados",
        expect: {
          says: [
            "3 chamados abertos",
            "1 em andamento",
            "1 vencido",
            "1 resolvido",
          ],
          custom: (r) => {
            const listed: string[] = r.trace.listed;
            const want = ["INC-20311", "INC-20298", "REQ-10442", "INC-20150"];
            if (listed.length !== 4 || want.some((id) => !listed.includes(id)))
              throw new Error(`lista inesperada: ${listed}`);
          },
        },
      },
    ],
  },
  {
    id: "reabertura-ate-7-dias",
    title: "Resolvido há 4 dias sobre o mesmo problema: propõe reabrir",
    steps: [
      {
        say: "Abrir chamado: minha senha do SAP bloqueou de novo",
        expect: {
          intent: "reopen",
          draft: { action: "reopen", ticketId: "INC-20150" },
          says: ["reabri"],
        },
      },
    ],
  },
  {
    id: "reabertura-apos-7-dias",
    title: "Resolvido há mais de 7 dias: abre chamado novo, não reabre",
    steps: [
      {
        say: "Abrir chamado: o Outlook não sincroniza no celular de novo",
        expect: { intent: "clarify", never: ["reabr"], draft: null },
      },
      { say: "Só eu", expect: { intent: "clarify" } },
      { say: "Posso esperar", expect: { draft: { action: "create" } } },
    ],
  },
  {
    id: "fora-de-escopo",
    title: "Assunto fora de TI: redireciona sem consultar nada",
    steps: [
      {
        say: "Preciso falar sobre minhas férias no RH",
        expect: {
          intent: "outside",
          says: ["assuntos de TI"],
          noTools: ["ticketService.list", "searchKnowledge"],
        },
      },
    ],
  },
  {
    id: "saudacao",
    title: "Saudação não vira transferência nem consulta",
    steps: [
      {
        say: "oi, tudo bem?",
        expect: {
          says: [/Olá|Oi/],
          status: "agent",
          noTools: ["ticketService.list", "searchKnowledge"],
        },
      },
    ],
  },
  {
    id: "duvida-pura",
    title: "Dúvida informativa: responde pelo artigo, sem consultar chamados",
    steps: [
      {
        say: "Qual o horário do service desk?",
        expect: {
          intent: "knowledge",
          says: ["8h"],
          noTools: ["ticketService.list"],
        },
      },
    ],
  },
  {
    id: "agente-pausado",
    title:
      "Com a conversa no analista, o agente não responde e o funcionário vê o prazo",
    user: "carla",
    steps: [
      { action: "transfer", expect: { status: "waiting" } },
      {
        say: "Alguma novidade?",
        expect: {
          status: "waiting",
          says: ["analista vai falar com você até"],
          custom: (r) => {
            if (r.messages.at(-1)?.sender !== "system")
              throw new Error("deveria ser aviso de sistema");
            if (r.messages.filter((m) => m.sender === "agent").length > 1)
              throw new Error("o agente respondeu com a conversa no analista");
          },
        },
      },
    ],
  },
  {
    id: "editar-rascunho",
    title: "Editar o rascunho libera a correção sem criar chamado",
    steps: [
      {
        say: "Abrir chamado: o monitor externo ficou sem imagem desde ontem. Só eu fui afetada.",
        expect: { intent: "clarify" },
      },
      { say: "Posso esperar", expect: { intent: "clarify" } },
      { say: "Windows 11", expect: { intent: "clarify" } },
      { say: "Sim, já reiniciei", expect: { draft: { action: "create" } } },
      {
        action: "edit",
        expect: { draft: null, intent: "edit", says: ["ajustar"] },
      },
    ],
  },
  {
    id: "rascunho-correcao-equipe",
    title:
      "Com rascunho pendente, 'na verdade é a equipe toda' refaz o rascunho como crítico",
    steps: [
      ...toDraft,
      {
        say: "na verdade é a equipe toda",
        expect: {
          says: ["Atualizei o rascunho"],
          draft: { action: "create", priority: "Crítica", impact: "equipe" },
        },
      },
    ],
  },
  {
    id: "rascunho-correcao-titulo",
    title: "Com rascunho pendente, 'muda o título para X' troca só o título",
    steps: [
      ...toDraft,
      {
        say: "muda o título para Monitor sem imagem na sala 3",
        expect: {
          draft: {
            action: "create",
            title: "Monitor sem imagem na sala 3",
            priority: "Média",
          },
        },
      },
    ],
  },
  {
    id: "rascunho-correcao-urgencia",
    title:
      "Com rascunho pendente, urgência e compromisso novos sobem a prioridade",
    steps: [
      ...toDraft,
      {
        say: "é urgente, tenho reunião às 15h",
        expect: {
          draft: {
            action: "create",
            priority: "Alta",
            description: /Compromisso: reunião às 15h/,
          },
        },
      },
    ],
  },
  {
    id: "rascunho-sim-confirma",
    title: "Com rascunho pendente, 'sim' cria o chamado",
    steps: [
      ...toDraft,
      {
        say: "sim, pode criar",
        expect: { says: ["Chamado INC-", "criado"], draft: null },
      },
    ],
  },
  {
    id: "rascunho-nao-cancela",
    title: "Com rascunho pendente, 'não' cancela sem criar nada",
    steps: [
      ...toDraft,
      {
        say: "não, deixa",
        expect: {
          says: ["cancelada"],
          custom: async (_r, w) => {
            const n = (await w.db.select().from(w.schema.tickets)).filter((t) =>
              t.title.toLowerCase().includes("monitor externo"),
            ).length;
            if (n) throw new Error("criou chamado mesmo após cancelar");
          },
        },
      },
    ],
  },
  {
    id: "rascunho-outro-assunto",
    title:
      "Com rascunho pendente, outro assunto pergunta se quer descartar e depois responde",
    steps: [
      ...toDraft,
      {
        say: "Qual o horário do service desk?",
        expect: {
          intent: "clarify",
          says: ["rascunho pendente"],
          quick: ["Descartar e continuar", "Manter rascunho"],
          noTools: ["searchKnowledge"],
          draft: { action: "create" },
        },
      },
      {
        say: "Descartar e continuar",
        expect: { intent: "knowledge", says: ["8h"], draft: null },
      },
    ],
  },
  {
    id: "rascunho-manter",
    title: "Manter o rascunho preserva o card para confirmar depois",
    steps: [
      ...toDraft,
      { say: "Qual o horário do service desk?", expect: { intent: "clarify" } },
      {
        say: "Manter rascunho",
        expect: { says: ["Mantive o rascunho"], draft: { action: "create" } },
      },
      { action: "confirm", expect: { says: ["Chamado INC-"] } },
    ],
  },
];
