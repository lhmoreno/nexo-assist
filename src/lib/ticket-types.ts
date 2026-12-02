import type { tickets } from "./schema";

export type Ticket = typeof tickets.$inferSelect;
/** O legado está fora do ar ou lento demais (erro transitório, pode ser repetido). */
export class LegacyUnavailable extends Error {
  constructor() {
    super(
      "O serviço de chamados está temporariamente indisponível. Tente novamente.",
    );
  }
}
/** Erro de negócio do serviço de chamados (nunca repetido). */
export class TicketError extends Error {}
