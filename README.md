# Nexo Assist

Agente de service desk de TI da Nexo. O funcionário descreve o problema no chat com as próprias palavras; o agente consulta os chamados dele, busca na central de ajuda, abre ou atualiza chamados (sempre com confirmação) e chama um analista quando precisa. Um console separado permite ao analista assumir, devolver e encerrar conversas.

**Demo publicada:** <https://nexo-assist-theta.vercel.app> (logins abaixo, qualquer senha). Código: <https://github.com/lhmoreno/nexo-assist>.

Stack: Next.js 16 (App Router), TypeScript estrito, Mastra, libSQL/SQLite + Drizzle (arquivo local ou Turso), Vitest.

## Como rodar

Requer Node.js 22+ e pnpm 12+.

```bash
pnpm install
cp .env.example .env.local   # defina OPENAI_API_KEY
pnpm setup                   # cria data/nexo.sqlite com os dados de exemplo
pnpm dev                     # http://localhost:3000
```

| Variável                                                       | Para que serve                                                                                                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPENAI_API_KEY`                                               | Chave do provedor. Fica só no servidor; nunca vai ao navegador nem ao Git.                                                                                                                              |
| `MASTRA_MODEL`                                                 | Modelo do agente. Padrão `openai/gpt-6-luna`.                                                                                                                                                           |
| `DEMO_MODE`                                                    | `true` usa uma classificação determinística, sem LLM, e a interface avisa. Serve para percorrer os fluxos sem chave; **a avaliação do agente deve ser feita com `DEMO_MODE=false`.**                    |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN`                          | Arquivo SQLite local (padrão `./data/nexo.sqlite`) ou URL libSQL do Turso (`libsql://...`, com o token). A integração Turso da Vercel injeta `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`, também aceitos. |
| `DAILY_MESSAGE_LIMIT`, `GLOBAL_DAILY_MESSAGE_LIMIT`            | Tetos de mensagens por 24 h, por usuário (100) e total (1000), para proteger a chave do modelo.                                                                                                         |     |
| `LEGACY_FAILURE_RATE`, `LEGACY_DELAY_MS`                       | Simulam indisponibilidade e lentidão do sistema de chamados legado.                                                                                                                                     |
| `LEGACY_SERVICE_TOKEN`, `LEGACY_TIMEOUT_MS`, `LEGACY_BASE_URL` | Token de serviço do legado (obrigatório na Vercel), timeout por tentativa (3000 ms) e URL base do legado (padrão: o próprio app).                                                                       |
| `LEGACY_RETRIES`, `LEGACY_BACKOFF_MS`                          | Repetições (padrão 3) e espera inicial (250 ms, dobra a cada tentativa) quando o legado fica indisponível.                                                                                              |

Logins de exemplo (qualquer senha não vazia):

| Papel       | E-mail                  |
| ----------- | ----------------------- |
| Funcionária | `ana.paula@nexo.com`    |
| Funcionário | `bruno.lima@nexo.com`   |
| Analista    | `joao.martins@nexo.com` |

Há outros funcionários no seed (Carla, Diego, Elisa, Fábio, Gabriela). Para reiniciar os dados, pare o app, apague `data/nexo.sqlite` e rode `pnpm setup`. Conversas, chamados e o estado de cada conversa ficam no SQLite e sobrevivem a reinícios (no banco local ou no Turso).

Roteiro rápido para avaliar (como Ana): "Meu notebook não conecta na VPN desde ontem, erro 809" → o artigo vale só para Windows 10, então o agente pergunta o sistema operacional; responda **Windows 11** → ele segue para o chamado e pergunta quem é afetado, a urgência e o que já foi tentado (só o que você ainda não disse); confira o rascunho (título, descrição, prioridade, prazo), use **Editar** se quiser ajustar e confirme. Depois pergunte "Qual o status do chamado do Bruno Lima?" (recusa), selecione o INC-20311 (vencido: o agente avisa há quanto tempo e oferece analista) e peça um analista; entre como João para ver o resumo e assumir.

Testes e avaliação: `pnpm test` (110 testes), `pnpm evals` (50 cenários de conversa, sem LLM) e `pnpm evals --llm` (os mesmos cenários contra o modelo real, menos o de 30 mensagens; usa `OPENAI_API_KEY`). A configuração ativa de um deploy (modo LLM ou demo, tetos de uso) pode ser conferida sem segredos em `GET /api/health`.

## Telas

| Tela                                      | Captura                                                    |
| ----------------------------------------- | ---------------------------------------------------------- |
| Login                                     | [login](docs/screenshots/login.png)                        |
| Chat · pergunta com opções rápidas        | [perguntas](docs/screenshots/chat-perguntas.png)           |
| Chat · rascunho para confirmação          | [rascunho](docs/screenshots/chat-rascunho.png)             |
| Chat · chamado criado, com prazo          | [chamado criado](docs/screenshots/chat-chamado-criado.png) |
| Console · conversa transferida com resumo | [resumo](docs/screenshots/console-resumo.png)              |
| Console · analista atendendo              | [atendendo](docs/screenshots/console-atendendo.png)        |

Capturas reais do servidor com o LLM ativo. A interface segue o protótipo do Pen (dimensões, paleta, fontes e composição); textos e dados vêm do seed e dos fluxos reais, então diferem dos exemplos estáticos.

## Arquitetura

```text
Navegador ──POST /api/chat (SSE: progresso, texto, estado)──▶ conversation.ts ──▶ agent.ts (Mastra)
    ▲                                                              │
    └──GET /api/chat/events (SSE ao vivo)                          ▼
                                                      ticket-client.ts ──HTTP + token──▶ /api/legacy/tickets
                                                      (timeout, retry,                   (legacy-service.ts,
                                                       idempotência)                      falhas simuladas) ──▶ SQLite/Turso
```

```text
src/components/          Interface: login, chat, cards, decisões e console do analista
src/app/api/             Rotas finas: sessão, chat, analista, métricas
src/lib/agent.ts         Agente Mastra (sem ferramentas: consultas são código), saída estruturada (Zod) e modo determinístico
src/lib/knowledge.ts     Relevância dos artigos da central de ajuda: limiar, tipo da mensagem e condições
src/lib/facts.ts         Fatos já informados (SO, afetados, urgência...) e a próxima pergunta, em código
src/lib/conversation.ts  Orquestração: estados da conversa, fluxos, rascunho, confirmação, transferência
src/lib/intake.ts        Título, descrição estruturada e formatação de prazo do chamado
src/lib/rules.ts         Prioridade, SLA, duplicidade, reabertura (funções puras)
src/lib/legacy-service.ts Sistema de chamados simulado (o "legado"): regras de negócio, falhas e atraso simulados
src/app/api/legacy/      API HTTP do legado (rotas isoladas, token de serviço)
src/lib/ticket-client.ts Cliente HTTP do agente: timeout, retry com backoff, idempotência
src/lib/sse.ts, progress.ts  Streaming (SSE) e canal de progresso da resposta
src/lib/teams.ts         Filas Suporte N1/N2 e regras de roteamento
src/lib/db.ts, schema.ts libSQL (arquivo ou Turso) + Drizzle ORM
src/lib/seed-data.ts     Funcionários, chamados em todos os estados do Anexo B, 8 artigos e conversas de exemplo
scripts/seed.ts          Roda o seed no banco configurado
evals/                   Cenários de conversa (scenarios.ts) e o executor (harness.ts)
scripts/evals.ts         `pnpm evals`
```

Decisões:

- **O modelo classifica; o backend decide e executa.** O LLM só devolve fatos tipados (intenção, tipo, categoria, impacto, urgência, confiança, campos do chamado). Prioridade, prazo, duplicidade, privacidade e confirmação são calculados em código determinístico e testável. O modelo nunca cria nem altera chamado.
- **Serviço de chamados separado do agente, por HTTP.** O "legado" é uma API própria (`/api/legacy/tickets`, `/api/legacy/tickets/[id]`, um route group isolado) que exige o cabeçalho `x-service-token` (`LEGACY_SERVICE_TOKEN`; em produção, sem o token, recusa tudo). O agente só a alcança por `src/lib/ticket-client.ts`, que aplica timeout por tentativa (`LEGACY_TIMEOUT_MS`, 3 s), retry com backoff exponencial em rede, timeout e 503, nunca repete erro de negócio (422) e usa chave de idempotência em criar, atualizar e reabrir, então repetir uma chamada não duplica nem repete o efeito. `LEGACY_FAILURE_RATE` e `LEGACY_DELAY_MS` valem **no serviço**, não no cliente. O serviço aplica o proprietário em toda operação, então mesmo um ID sugerido pelo modelo não alcança chamado de outra pessoa. Testes e evals chamam os handlers em processo pelo mesmo contrato HTTP (`evals/inproc.ts`). Limite honesto: serviço e agente moram no mesmo deploy (rotas do mesmo app), isolados por rota, token e contrato; separar em outro processo é só trocar `LEGACY_BASE_URL`.
- **Conversa como máquina de estados** (`agent`, `waiting`, `analyst`, `closed`) persistida no banco. O rascunho pendente também é persistido, com trava atômica contra confirmações concorrentes e chave de idempotência na criação.
- **Interface sem estado de negócio.** O navegador consulta o servidor a cada 4 s (sem WebSocket) e confere a cada resposta qual usuário a sessão representa; se a sessão mudou em outra aba, a tela se reinicia para o usuário atual.

## Como o agente decide o que fazer

**O modelo extrai fatos; o código decide.** A cada mensagem de texto, `handleChat` monta o contexto (últimas 8 mensagens, os **fatos já informados** e o relato em andamento) e faz, no máximo, **uma** chamada ao agente Mastra, com saída estruturada validada por Zod. O modelo devolve a intenção e o que a pessoa **disse** (sistema operacional, quem é afetado, urgência, o que já tentou, desde quando, compromisso) mais um título e uma descrição reescritos. Ele nunca escolhe a próxima pergunta, a prioridade, o prazo nem executa nada.

Os fatos ficam no `trace` de cada resposta e são devolvidos ao modelo no turno seguinte. Por isso uma correção ("na verdade é Windows 11") vale mais que o dito antes, e nada já respondido é perguntado de novo. As respostas às **opções rápidas** (Windows 10/11, Só eu/Minha equipe/Toda a empresa, urgência, "Sim, já reiniciei") são interpretadas em código, sem gastar chamada ao modelo.

**O agente Mastra não usa ferramentas.** A central de ajuda e os chamados são consultados em código (a busca de artigos roda antes do modelo e entrega os candidatos no contexto; a lista de chamados roda depois da decisão, só quando precisa). Antes o modelo chamava `searchKnowledge` e `listTickets` como ferramentas, e cada chamada era mais uma ida e volta ao modelo: uma mensagem simples chegou a levar 8,8 s e 2 chamadas. Agora é **no máximo uma chamada por mensagem** (medido: 1,0). Um cache por resposta garante que cada consulta rode uma vez. Confirmar, editar, cancelar, selecionar chamado e "falar com analista" são botões e não chamam o modelo.

Com a decisão em mãos, o backend segue esta ordem:

1. **Privacidade primeiro, sem LLM.** Pedido sobre chamado de outra pessoa (número que não é do usuário, ou nome de colega com "status/consultar/ver") → "Só posso informar chamados abertos por você." sem listar os chamados do próprio usuário.
2. **Atalhos** de opções rápidas ("Não, obrigado", "Adicionar informação", "Reabrir o INC-…") e respostas às perguntas pendentes, em código.
3. **Transferência pedida** → resumo ao analista e agente pausado.
4. **Fora de TI** (RH, financeiro, facilities) → redireciona, sem consultar nada.
5. **Confiança baixa** (< 0,55) → transfere ao analista com resumo (saudações não entram aqui).
6. **Consulta** → lista só os chamados abertos e os resolvidos reabríveis (≤ 7 dias), com contagens que batem com a lista ("3 chamados abertos (1 em andamento, 1 vencido)"). Selecionar um chamado **vencido** diz que venceu, há quanto tempo, e oferece _Falar com um analista / Adicionar informação / Não, obrigado_; só transfere se a pessoa pedir.
7. **Dúvida ou problema com possível artigo** → o artigo só é usado se **tratar do assunto**: a busca (em código) ignora palavras genéricas ("erro", "acesso", "notebook") e exige 2 assuntos em comum, ou 1 que esteja no título; **pedido (REQ) só usa artigo de pedido** ("Instalar software aprovado", "Solicitar monitor") e **relato de problema nunca usa artigo de pedido**; o modelo confirma em `articleId` qual candidato trata do problema, ou recusa todos. Só um artigo aceito pode impor a sua condição (o de erro 809 vale só para Windows 10, então pergunta o SO; no Windows 11 segue para o chamado). Sem artigo aplicável, incidente vai direto para a coleta de dados e o rascunho, e pedido vai direto para o rascunho. Antes de responder, se a mensagem relata um problema, procura chamado aberto sobre o mesmo assunto (e o menciona) ou resolvido há menos de 7 dias (oferece reabrir). O Detalhes registra por que o artigo foi aceito ou descartado, e a próxima ação.
8. **Abertura** → pergunta, uma por vez e só o que falta: quem é afetado, urgência, sistema operacional e o que já tentou (equipe/empresa afetada pula as opcionais e vira chamado crítico). O rascunho tem título curto, descrição estruturada (problema, desde quando, SO, já tentou, afetados, compromisso), categoria, **prioridade e prazo sempre preenchidos** e três ações: Confirmar, Editar, Cancelar. Se há chamado aberto do mesmo problema, o rascunho é uma **atualização**; se foi resolvido há até 7 dias, uma **reabertura**; acima disso, chamado novo.
9. **Atualizar/reabrir** → exige chamado do próprio usuário; atualizar um chamado vencido avisa o vencimento e oferece o analista.
10. **Rascunho pendente não trava o chat.** Texto livre com um rascunho aberto é interpretado: "sim/pode criar" confirma; "não/deixa" cancela; correções ("na verdade é a equipe toda", "muda o título para X", "é urgente, tenho reunião às 15h") refazem o rascunho com a nova prioridade e prazo (título pedido vale ao pé da letra); outro assunto pergunta se a pessoa quer descartar o rascunho e só então responde. A prioridade é ligada ao compromisso citado ("a resposta chega antes das 14h").

Prioridade (Anexo A): queda que atinge equipe/empresa (incidente) → Crítica (1 h corrida, plantão 24 h, transfere na confirmação com resumo); compromisso hoje ou pessoa impedida → Alta (4 h úteis); alternativa disponível → Média (30 h úteis); pedido sem urgência → Baixa (50 h úteis; pedido "para o time" é Média, não é queda). Horário útil: segunda a sexta, 8h–18h. O primeiro contato humano após uma transferência é prometido em 15 min (crítico) ou 2 h úteis. **Base do prazo:** o prazo vale para a primeira resposta e para cada atualização, então corre da última atividade do chamado (a abertura enquanto ninguém atualizou; depois cada atualização ou reabertura). Transferir para um analista não reinicia o prazo, senão escalar um chamado vencido o "des-venceria" (`slaDue` em `rules.ts`).

### Transparência

Cada resposta do agente grava em `messages.trace` o que ele entendeu (intenção, tipo, categoria, impacto, urgência), o que fez (ferramentas, resultados, regras aplicadas), a confiança, a justificativa objetiva, o tempo, os erros e o **custo em LLM** (chamadas e tokens de entrada/saída, ou "decidido por regras" quando nenhuma chamada foi feita). Acima da resposta aparecem as ações em linguagem simples ("consultou seus chamados", "classificou a prioridade") e o botão **Detalhes** expande o registro completo. Não é o raciocínio interno do modelo, é um registro do que o sistema decidiu. A confiança é uma estimativa do modelo, não uma probabilidade calibrada.

### Transferência e filas

Roteamento em código (`src/lib/teams.ts`): **Suporte N1** por padrão; **Suporte N2** para chamado crítico, chamado vencido, segunda transferência da mesma conversa ou baixa confiança do agente. A fila e o motivo do roteamento vão no resumo, na divisória da linha do tempo ("Transferida para Suporte N2 · 10:05"), na mensagem ao funcionário ("Encaminhei sua conversa para o Suporte N2") e no console (selo na lista, filtro por fila e a fila do próprio analista). Os analistas do seed têm fila: João Martins (N1) e Marina Costa (N2). Hoje qualquer analista pode assumir qualquer fila; a fila orienta, não bloqueia.

O resumo vai como mensagem de sistema visível **só no console do analista**, fixado no topo da conversa: um parágrafo do caso (o modelo o escreve; sem modelo, é montado dos fatos), motivo, chamado relacionado, problema, prioridade, o que já foi tentado e até quando o funcionário foi prometido contato. Enquanto a conversa está com um analista, mensagens do funcionário continuam no chat, o agente não responde e o funcionário vê um aviso ("Um analista vai falar com você até HH:MM").

## Como garanti a qualidade das decisões

- **Regras em código, com testes.** `pnpm test` roda 110 testes: prioridade e SLA (horas úteis, fim de semana, crítica de 1 h), duplicidade, reabertura em 7 dias, vencimento, a ordem das perguntas do agente e a interpretação das opções rápidas, relevância dos artigos (os dois casos de erro: Outlook e Figma), base do prazo, métricas, e os fluxos completos: criação só após confirmação, idempotência, privacidade entre usuários, transferência e pausa, limite de 30 mensagens e teto diário, indisponibilidade do legado com retry e recuperação, legado fora do ar no meio do chat (aviso ao usuário e checagem retomada), contrato HTTP do legado (token, 422, idempotência). Cada execução usa um SQLite isolado.
- **Evals de conversa.** `evals/scenarios.ts` tem 50 cenários sobre o seed do Anexo B, cobrindo as 6 categorias (Acesso, Rede e VPN, Hardware, Software, E-mail, Outros), incidentes (INC) e pedidos (REQ), cada artigo do seed, mensagens sem artigo aplicável, mensagens ambíguas, um caso por regra do Anexo A (prioridades, vencimento, base do prazo, reabertura ≤ e > 7 dias, crítico com transferência, N1/N2, limite de 30 mensagens, privacidade, fora de escopo), correção/confirmação/cancelamento de rascunho e os dois casos reais que motivaram a regra de relevância. Cada cenário verifica intenção, artigo usado (ou nenhum), tipo, categoria, prioridade e próxima ação. `pnpm evals` roda sem LLM (também dentro do `pnpm test`) e imprime o resultado por categoria e por tipo; `pnpm evals --llm` roda o mesmo contra `openai/gpt-6-luna` e imprime custo e latência p50/p95. Sem LLM: 50/50. Com LLM: 49/49 (o de 30 mensagens só roda sem modelo). Rodar com o modelo real mostrou erros que o modo determinístico escondia: recusar o artigo de VPN por causa do rótulo "vale só para Windows 10" (agora o rótulo diz que a condição é do backend), tratar "para o time de vendas" num pedido como impacto de equipe (virava Crítica; agora impacto de equipe só é crítico em incidente), e escolher _atualizar_ um chamado comum diante de uma queda de equipe (agora vira chamado novo e crítico).
- **Falhas previsíveis viram mensagens, não exceções.** O legado indisponível é repetido com backoff exponencial (3 vezes, 250 ms dobrando); se persistir, a resposta é clara, o rascunho é preservado e o erro vai ao trace. Nada é alterado sem confirmação.
- Validação local: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.

## Segurança e privacidade

- Chave só em variável de ambiente (`.env.local` está no `.gitignore`).
- Chamados de um funcionário nunca chegam a outro: a verificação do proprietário está no serviço de chamados, não no prompt, e o usuário vem da sessão, nunca do corpo da requisição.
- Sessão por cookie `httpOnly`; novo login revoga a sessão anterior do navegador; respostas de sessão e dados usam `Cache-Control: no-store`.
- A autenticação é demonstrativa por definição do desafio (qualquer senha). Em produção seria SSO corporativo.

## Modelo, custo e eficiência

Padrão `openai/gpt-6-luna`, configurável por `MASTRA_MODEL`. Escolhi um modelo pequeno porque a tarefa é classificação com ferramentas e saída estruturada, em que latência e custo pesam mais que raciocínio longo. Ele substitui o `gpt-4.1-mini`, que a [página de depreciações da OpenAI](https://developers.openai.com/api/docs/deprecations) marca como deprecated (desligamento em 14/01/2027) com o `gpt-6-luna` como sucessor. Preço consultado em novembro de 2026: US$ 0,10 por 1 milhão de tokens de entrada e US$ 0,50 de saída, valor sujeito a mudança.

Uso consciente: no máximo **uma chamada ao modelo por mensagem de texto** (medido: 1,0, sem ferramentas), contexto limitado a 8 mensagens, nenhuma chamada em confirmações, edições, seleções, transferências explícitas, respostas às opções rápidas e pedidos de dados de outra pessoa; central de ajuda e chamados consultados no máximo uma vez por resposta, e só quando a mensagem pede; limite de 30 mensagens por sessão.

Custo e latência medidos nos evals com o modelo real (106 respostas em 49 conversas): 52 usaram o modelo, com cerca de 1.530 tokens de entrada e 340 de saída cada (US$ 0,00034), ou **US$ 0,00016 por resposta em média**. Latência por resposta: **p50 68 ms e p95 4,1 s** no total (a maioria das respostas não chama o modelo); nas respostas **com modelo, p50 2,7 s e p95 4,7 s**. A saída estruturada (~340 tokens) domina a latência. Uma conversa típica de 7 respostas custa perto de US$ 0,001.

## Principais trade-offs

- **Streaming de progresso e de texto, não de tokens do modelo.** O modelo devolve saída estruturada (validada antes de qualquer efeito), então a resposta é composta em código depois da decisão. O servidor transmite por SSE os passos reais enquanto trabalha ("Consultando seus chamados…") e, em seguida, o texto em pedaços; o "digitando…" cobre o intervalo até o primeiro pedaço. O texto em pedaços é um ritmo do servidor sobre uma resposta já pronta, não geração incremental. O funcionário recebe atualizações (resposta do analista, avisos) por um canal SSE ao vivo que reconecta sozinho, e há aviso de conexão perdida com "Tentar de novo". O console do analista segue por polling de 4 s.
- **SQLite/libSQL.** Local, o arquivo SQLite roda com poucos comandos; em produção, o mesmo código usa Turso. O driver libSQL é assíncrono, o que custou reescrever o acesso a dados, mas elimina a diferença entre ambientes. O esquema é criado em tempo de execução (`CREATE TABLE IF NOT EXISTS`), sem sistema de migrações.
- **Busca da central de ajuda por palavras-chave**, sem embeddings. Suficiente para 8 artigos; limitada para sinônimos.
- **Duplicidade lexical** (radicais e sinônimos comuns), não semântica.
- **Perguntas em código, não no modelo.** Ordem fixa (afetados, urgência, SO, tentativas), pulando o que já foi dito. É previsível e testável, mas menos flexível que um modelo escolhendo a pergunta; quando o modelo erra ao extrair um fato, a pessoa ainda pode corrigir por texto.
- **Resumo da transferência montado em código** (uma frase de contexto mais campos), nunca pelo modelo: não repete o problema e custa zero tokens, mas tem menos nuance.
- **Limites de uso simples**: tetos diários por usuário e globais, contados no banco, e sem limite de taxa por IP nem auditoria além do trace por mensagem.

## O que faria com mais tempo

- Ampliar os evals com conversas reais anonimizadas, rodá-los em CI contra o modelo (hoje são manuais com `--llm`) e calibrar a confiança.
- Busca semântica na central de ajuda e detecção de duplicidade por embeddings.
- Streaming de tokens reais (separar a resposta em linguagem natural da classificação estruturada) e SSE também no console do analista.
- Banco gerenciado (Postgres) e SSO; limite de taxa por usuário e orçamento de tokens.
- Métricas de SLA e de resolução sem fila no console do analista.

## Deploy

Publicado na Vercel: <https://nexo-assist-theta.vercel.app>, com banco Turso (libSQL) provisionado pela integração da Vercel.

Como foi feito:

1. `vercel link` e `vercel integration add tursocloud/database`, que cria o banco e injeta `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` no projeto.
2. Seed do banco remoto: `DATABASE_URL=<url> DATABASE_AUTH_TOKEN=<token> pnpm seed` (idempotente).
3. Variáveis de produção `OPENAI_API_KEY` (sensível, nunca no repositório), `MASTRA_MODEL=openai/gpt-6-luna` e `DEMO_MODE=false`.
4. `vercel deploy --prod`.

Proteção contra abuso e custo: a chave fica só no servidor; cada funcionário tem teto de 100 mensagens por 24 h e o serviço tem teto global de 1000 (`DAILY_MESSAGE_LIMIT`, `GLOBAL_DAILY_MESSAGE_LIMIT`), além do limite de 30 por sessão; o modelo é pequeno (uma chamada por mensagem). Como o login é demonstrativo, qualquer pessoa pode entrar com os usuários de exemplo, então o teto global é o que limita o gasto. Recomendo também um limite de gasto mensal no painel do provedor do modelo.

## Referências

- [PRD e anexos](https://drive.google.com/file/d/1uhSgHcOvrx349nqsjuD1a4VToqOVv9b7/view)
- [Protótipo](https://app.pen.dev/s/swhm7Xfy1krKDIc-QyqE9J8ZI2xFB0qbNvHIncCXcLg)
- [Ferramentas do Mastra](https://mastra.ai/docs/agents/tools) · [Saída estruturada](https://mastra.ai/docs/agents/structured-output)
