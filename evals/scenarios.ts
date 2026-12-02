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
const base: Scenario[] = [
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
              /^Problema:[\s\S]*Desde quando: ontem[\s\S]*Sistema operacional: Windows 11[\s\S]*Afetados:/,
            priority: "Média",
          },
          says: ["prazo até"],
          custom: (r) => {
            const d = String(r.draft?.description);
            if (/Já tentou|não informado|nada informado|Compromisso/.test(d))
              throw new Error(`campo vazio na descrição: ${d}`);
          },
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

  // ---------------------------------------------------------------------------
  // Central de ajuda: cada artigo do seed, e mensagens sem artigo aplicável.
  // ---------------------------------------------------------------------------
  {
    id: "artigo-senha",
    title: "Dúvida de senha usa o artigo 'Redefinir senha corporativa'",
    steps: [
      {
        say: "Como redefino minha senha corporativa?",
        expect: {
          intent: "knowledge",
          article: "senha",
          next: "answer",
          says: ["portal de identidade"],
          noTools: ["ticketService.list"],
        },
      },
    ],
  },
  {
    id: "artigo-email-outlook",
    title:
      "Caso real 1: Outlook com erro de autenticação não recebe o artigo de VPN nem pergunta o SO",
    steps: [
      {
        say: "O Outlook do meu notebook parou de enviar e-mails hoje de manhã, aparece erro de autenticação.",
        expect: {
          article: ["email", "mfa", null],
          never: [/VPN/, /sistema operacional/i, /Windows/],
          next: ["answer", "ask:affected", "ask:urgency", "draft"],
          maxLlmCalls: 1,
        },
      },
    ],
  },
  {
    id: "artigo-wifi",
    title: "Dúvida de Wi-Fi usa o artigo de Wi-Fi",
    steps: [
      {
        say: "Como conecto no Wi-Fi corporativo?",
        expect: {
          intent: "knowledge",
          article: "wifi",
          next: "answer",
          says: ["Nexo-Corp"],
        },
      },
    ],
  },
  {
    id: "artigo-software",
    title:
      "Como instalar software aprovado usa o artigo (artigo de pedido, pergunta informativa)",
    steps: [
      {
        say: "Como instalo um software aprovado?",
        expect: {
          intent: "knowledge",
          article: "software",
          next: "answer",
          says: ["portal de softwares"],
        },
      },
    ],
  },
  {
    id: "artigo-monitor",
    title: "Como solicitar um monitor usa o artigo 'Solicitar monitor'",
    steps: [
      {
        say: "Como solicito um monitor?",
        expect: {
          intent: "knowledge",
          article: "monitor",
          next: "answer",
          says: ["service desk"],
        },
      },
    ],
  },
  {
    id: "artigo-mfa",
    title: "Problema com MFA usa o artigo de autenticação em dois fatores",
    steps: [
      {
        say: "Perdi o token do MFA e não consigo autenticar",
        expect: {
          article: ["mfa", null],
          next: ["answer", "ask:affected"],
          never: [/VPN/, /Windows/],
        },
      },
    ],
  },
  {
    id: "pedido-figma",
    title:
      "Caso real 2: pedido de acesso ao Figma não usa 'Redefinir senha' e vai para rascunho de requisição",
    steps: [
      {
        say: "Preciso de acesso ao Figma para um projeto novo, sem pressa.",
        expect: {
          intent: "create",
          article: null,
          type: "REQ",
          category: "Acesso",
          priority: "Baixa",
          next: "draft",
          never: [/redefin/i, /portal de identidade/i],
          draft: {
            action: "create",
            type: "REQ",
            category: "Acesso",
            priority: "Baixa",
            description: /^Pedido: /,
          },
          custom: (r) => {
            const d = String(r.draft?.description);
            if (
              /Problema:|Sistema operacional|Já tentou|Compromisso|não informado/.test(
                d,
              )
            )
              throw new Error(
                `requisição com campo de incidente ou vazio: ${d}`,
              );
          },
          maxLlmCalls: 1,
        },
      },
    ],
  },
  {
    id: "pedido-licenca-software",
    title:
      "Pedido de licença de software sem artigo específico vai para rascunho (Software, REQ, Baixa)",
    steps: [
      {
        say: "Preciso de uma licença do Photoshop para o time de design, sem pressa.",
        expect: {
          article: null,
          type: "REQ",
          category: "Software",
          priority: "Baixa",
          next: "draft",
          draft: { action: "create", type: "REQ" },
        },
      },
    ],
  },
  {
    id: "pedido-monitor",
    title:
      "Pedido de monitor: há artigo específico do pedido, então ele responde e oferece abrir chamado",
    steps: [
      {
        say: "Preciso de um segundo monitor para home office, sem pressa.",
        expect: {
          article: "monitor",
          next: "answer",
          quick: ["Abrir chamado"],
          says: ["service desk"],
        },
      },
    ],
  },
  {
    id: "pedido-urgente",
    title: "Pedido com compromisso hoje sobe para Alta",
    steps: [
      {
        say: "Preciso hoje do acesso ao Figma para a entrega de hoje.",
        expect: {
          article: null,
          type: "REQ",
          category: "Acesso",
          priority: "Alta",
          next: "draft",
        },
      },
    ],
  },
  {
    id: "pedido-email-caixa",
    title:
      "Pedido de caixa de e-mail compartilhada não usa o artigo de e-mail (E-mail, REQ, Baixa)",
    steps: [
      {
        say: "Preciso de uma caixa de e-mail compartilhada para o time de vendas, sem pressa.",
        expect: {
          article: null,
          type: "REQ",
          category: "E-mail",
          priority: "Baixa",
          next: "draft",
        },
      },
    ],
  },
  {
    id: "incidente-outros",
    title:
      "Incidente fora das categorias técnicas (ramal mudo): sem artigo, coleta de dados e rascunho",
    steps: [
      {
        say: "O ramal do meu telefone IP está mudo desde ontem. Só eu fui afetado.",
        expect: {
          article: null,
          type: "INC",
          category: ["Outros", "Hardware"],
          next: "ask:urgency",
        },
      },
      {
        say: "Posso esperar",
        expect: {
          article: null,
          type: "INC",
          category: ["Outros", "Hardware"],

          next: ["draft", "ask:os"],
        },
      },
    ],
  },
  {
    id: "incidente-software-excel",
    title:
      "Incidente de Software sem artigo: coleta afetados, urgência, SO e tentativas e monta o rascunho",
    steps: [
      {
        say: "O Excel fecha sozinho quando abro planilhas grandes.",
        expect: {
          article: null,
          type: "INC",
          category: "Software",
          next: "ask:affected",
        },
      },
      { say: "Só eu", expect: { next: "ask:urgency" } },
      { say: "Posso esperar", expect: { next: "ask:os" } },
      { say: "Windows 11", expect: { next: "ask:tried" } },
      {
        say: "Ainda não",
        expect: {
          type: "INC",
          category: "Software",
          priority: "Média",
          next: "draft",
          draft: { action: "create" },
        },
      },
    ],
  },
  {
    id: "incidente-rede-cabo",
    title:
      "Incidente de rede cabeada sem artigo (Rede e VPN): não usa o artigo de Wi-Fi",
    steps: [
      {
        say: "A internet cabeada da minha mesa não funciona desde segunda. Só eu fui afetado.",
        expect: {
          article: null,
          type: "INC",
          category: "Rede e VPN",
          next: ["ask:urgency", "draft"],
          never: [/Nexo-Corp/],
        },
      },
    ],
  },
  {
    id: "incidente-hardware-impressora",
    title: "Incidente de impressora (Hardware): sem artigo, coleta de dados",
    steps: [
      {
        say: "A impressora do andar não imprime nada desde hoje cedo.",
        expect: {
          article: null,
          type: "INC",
          category: "Hardware",
          next: "ask:affected",
        },
      },
    ],
  },
  {
    id: "incidente-acesso-sharepoint",
    title:
      "Incidente de acesso a pasta (Acesso): sem artigo de senha, coleta de dados",
    user: "carla",
    steps: [
      {
        say: "Não consigo abrir a pasta do Financeiro no SharePoint, aparece acesso negado.",
        expect: {
          article: null,
          type: "INC",
          category: "Acesso",
          next: "ask:affected",
          never: [/portal de identidade/i],
        },
      },
    ],
  },
  {
    id: "incidente-email-critico",
    title:
      "Empresa inteira sem e-mail: crítico, rascunho direto, sem perguntas opcionais",
    user: "diego",
    steps: [
      {
        say: "Toda a empresa está sem e-mail desde cedo.",
        expect: {
          article: null,
          type: "INC",
          category: "E-mail",
          priority: "Crítica",
          next: "draft",
          draft: { action: "create", priority: "Crítica", impact: "empresa" },
        },
      },
    ],
  },
  {
    id: "incidente-acesso-alta",
    title: "Impedimento de trabalhar eleva a Alta (Acesso, INC)",
    user: "gabi",
    steps: [
      {
        say: "Estou sem acesso ao SAP e não consigo trabalhar. Só eu fui afetado.",
        expect: {
          article: null,
          type: "INC",
          category: "Acesso",
          priority: "Alta",
          next: "draft",
          draft: { action: "create", priority: "Alta" },
        },
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // Mensagens ambíguas.
  // ---------------------------------------------------------------------------
  {
    id: "ambigua-ininteligivel",
    title:
      "Mensagem incompreensível: baixa confiança, transfere ao N2 sem consultar artigo",
    steps: [
      {
        say: "zzz qqq",
        expect: {
          intent: "unclear",
          article: null,
          next: "transfer",
          status: "waiting",
          says: ["Suporte N2"],
          custom: async (_r, w) => {
            const h = (await w.db.select().from(w.schema.messages))
              .filter((m) => m.body.startsWith("Resumo para o analista"))
              .at(-1)!;
            if (!/Fila: Suporte N2 · baixa confiança/.test(h.body))
              throw new Error("fila não é N2 por baixa confiança");
          },
        },
      },
    ],
  },
  {
    id: "ambigua-vaga",
    title:
      "Pedido vago de ajuda: responde convidando a detalhar ou transfere, nunca inventa artigo",
    steps: [
      {
        say: "preciso de ajuda",
        expect: {
          article: null,
          next: ["converse", "transfer"],
          never: [/VPN/, /Windows/],
          draft: null,
        },
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // Anexo A: uma regra por cenário (as demais estão acima).
  // ---------------------------------------------------------------------------
  {
    id: "anexoA-prazo-ultima-atualizacao",
    title:
      "Prazo corre da última atualização: chamado antigo mas atualizado hoje não está vencido",
    setup: async (w) => {
      const { slaDue } = await import("../src/lib/rules");
      const now = Date.now();
      await w.db
        .update(w.schema.tickets)
        .set({
          updatedAt: now,
          dueAt: slaDue(now - 7 * 86400000, now, "Média"),
        })
        .where(w.eq(w.schema.tickets.id, "INC-20311"));
    },
    steps: [
      {
        say: "Quero consultar o status dos meus chamados",
        expect: {
          intent: "list",
          next: "list",
          says: ["3 chamados abertos"],
          never: [/vencido/],
        },
      },
    ],
  },
  {
    id: "fila-n1-padrao",
    title:
      "Transferência pedida pelo funcionário sem outros sinais vai para o Suporte N1",
    user: "carla",
    steps: [
      {
        action: "transfer",
        expect: {
          status: "waiting",
          next: "transfer",
          says: ["Suporte N1"],
          custom: async (_r, w) => {
            const h = (await w.db.select().from(w.schema.messages))
              .filter((m) => m.body.startsWith("Resumo para o analista"))
              .at(-1)!;
            if (!/Fila: Suporte N1 · atendimento padrão/.test(h.body))
              throw new Error("fila não é N1");
          },
        },
      },
    ],
  },
  {
    id: "fila-n2-segunda-transferencia",
    title: "Segunda transferência da mesma conversa vai para o Suporte N2",
    user: "carla",
    steps: [
      { action: "transfer", expect: { says: ["Suporte N1"] } },
      {
        // O analista devolve a conversa ao agente; a pessoa pede analista de novo.
        say: "Alguma novidade?",
        expect: {
          status: "waiting",
          custom: async (_r, w) => {
            const c = (await w.db.select().from(w.schema.conversations))
              .filter((x) => x.userId === "u-carla" && x.status !== "closed")
              .at(-1)!;
            await w.db
              .update(w.schema.conversations)
              .set({ status: "agent" })
              .where(w.eq(w.schema.conversations.id, c.id));
          },
        },
      },
      {
        action: "transfer",
        expect: { says: ["Suporte N2"], status: "waiting", next: "transfer" },
      },
    ],
  },
  {
    id: "anexoA-limite-30-mensagens",
    title:
      "Limite de 30 mensagens por sessão: a 31ª é recusada e a sessão só recomeça por ação explícita",
    demoOnly: true,
    steps: [
      ...Array.from({ length: 30 }, (_, i) => ({
        say: i % 2 ? "tudo bem?" : "oi",
        expect: { status: "agent" as const, article: null },
      })),
      { say: "mais uma", expect: {}, expectError: /Limite de 30 mensagens/ },
    ],
  },
];

/** Categoria e tipo em foco de cada cenário, para o resumo por categoria. */
const TAGS: Record<string, [string, "INC" | "REQ" | "-"]> = {
  "vpn-windows11": ["Rede e VPN", "INC"],
  "vpn-windows10": ["Rede e VPN", "INC"],
  "correcao-so": ["Rede e VPN", "INC"],
  "chamado-aberto-mesmo-assunto": ["Rede e VPN", "INC"],
  "dedup-atualiza": ["Rede e VPN", "INC"],
  "titulo-descricao": ["Hardware", "INC"],
  "vencido-selecao": ["Hardware", "INC"],
  "vencido-atualizar": ["Hardware", "INC"],
  critico: ["Rede e VPN", "INC"],
  "critico-nao-funde": ["Rede e VPN", "INC"],
  privacidade: ["Acesso", "-"],
  "contagem-consistente": ["Acesso", "-"],
  "reabertura-ate-7-dias": ["Acesso", "INC"],
  "reabertura-apos-7-dias": ["E-mail", "INC"],
  "fora-de-escopo": ["Outros", "-"],
  saudacao: ["Outros", "-"],
  "duvida-pura": ["Outros", "-"],
  "agente-pausado": ["Outros", "-"],
  "editar-rascunho": ["Hardware", "INC"],
  "artigo-senha": ["Acesso", "-"],
  "artigo-email-outlook": ["E-mail", "INC"],
  "artigo-wifi": ["Rede e VPN", "-"],
  "artigo-software": ["Software", "-"],
  "artigo-monitor": ["Hardware", "-"],
  "artigo-mfa": ["Acesso", "INC"],
  "pedido-figma": ["Acesso", "REQ"],
  "pedido-licenca-software": ["Software", "REQ"],
  "pedido-monitor": ["Hardware", "REQ"],
  "pedido-urgente": ["Acesso", "REQ"],
  "pedido-email-caixa": ["E-mail", "REQ"],
  "incidente-outros": ["Outros", "INC"],
  "incidente-software-excel": ["Software", "INC"],
  "incidente-rede-cabo": ["Rede e VPN", "INC"],
  "incidente-hardware-impressora": ["Hardware", "INC"],
  "incidente-acesso-sharepoint": ["Acesso", "INC"],
  "incidente-email-critico": ["E-mail", "INC"],
  "incidente-acesso-alta": ["Acesso", "INC"],
  "ambigua-ininteligivel": ["Outros", "-"],
  "ambigua-vaga": ["Outros", "-"],
  "anexoA-prazo-ultima-atualizacao": ["Hardware", "INC"],
  "fila-n1-padrao": ["Outros", "-"],
  "fila-n2-segunda-transferencia": ["Outros", "-"],
  "anexoA-limite-30-mensagens": ["Outros", "-"],
};
export const scenarios: Scenario[] = base.map((sc) => {
  const [cat, kind] =
    TAGS[sc.id] ??
    (sc.id.startsWith("rascunho-") ? ["Hardware", "INC"] : ["Outros", "-"]);
  return { cat, kind, ...sc };
});
