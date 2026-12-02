/** Equipe de cada analista, mostrada no selo das mensagens no console. */
export const analystTeams: Record<string, string> = {
  "a-joao": "Suporte N1",
  "a-marina": "Suporte N2",
};
export type Queue = "N1" | "N2";
export const queueLabel: Record<Queue, string> = {
  N1: "Suporte N1",
  N2: "Suporte N2",
};
/**
 * Roteamento da transferência, em código: N1 por padrão; N2 para chamado
 * crítico, chamado vencido, segunda transferência da mesma conversa ou
 * classificação com baixa confiança. Devolve também o motivo do roteamento.
 */
export function routeQueue(s: {
  priority?: string | null;
  overdue?: boolean;
  previousTransfers: number;
  confidence?: number | null;
}): { queue: Queue; why: string } {
  if (s.priority === "Crítica") return { queue: "N2", why: "chamado crítico" };
  if (s.overdue) return { queue: "N2", why: "chamado vencido" };
  if (s.previousTransfers >= 1)
    return { queue: "N2", why: "segunda transferência da conversa" };
  if (s.confidence != null && s.confidence < 0.55)
    return { queue: "N2", why: "baixa confiança do agente" };
  return { queue: "N1", why: "atendimento padrão" };
}
