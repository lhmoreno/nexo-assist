import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Canal de progresso da resposta em andamento. O endpoint SSE registra um
 * ouvinte; qualquer parte do fluxo (consulta, modelo, rascunho, transferência)
 * chama `say("consultando seus chamados…")` sem precisar receber o canal por
 * parâmetro. Sem ouvinte (testes, JSON), `say` não faz nada.
 */
const store = new AsyncLocalStorage<(label: string) => void>();
export const withProgress = <T>(
  listener: (label: string) => void,
  fn: () => Promise<T>,
) => store.run(listener, fn);
export const say = (label: string) => store.getStore()?.(label);
