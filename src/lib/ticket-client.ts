import { randomUUID } from "node:crypto";
import { serviceToken } from "./legacy-http";
import { LegacyUnavailable, TicketError, type Ticket } from "./ticket-types";
import type { Impact, Urgency } from "./rules";

/**
 * Cliente HTTP do sistema de chamados legado. É a única porta do agente para
 * os chamados: timeout por tentativa, retry com backoff exponencial em falhas
 * transitórias (rede, timeout, 503) e erros de negócio (422) nunca repetidos.
 * Operações que alteram dados levam uma chave de idempotência, reaproveitada
 * nas novas tentativas, então repetir não duplica nem repete o efeito.
 */
export { LegacyUnavailable, TicketError };
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
let transport: Transport = (url, init) => fetch(url, init);
/** Troca o transporte (testes e evals chamam as rotas em processo, sem servidor). */
export const setLegacyTransport = (t: Transport | null) =>
  void (transport = t ?? ((url, init) => fetch(url, init)));

function baseUrl() {
  if (process.env.LEGACY_BASE_URL) return process.env.LEGACY_BASE_URL;
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (process.env.VERCEL_ENV === "production" && prod) return `https://${prod}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return `http://localhost:${process.env.PORT || 3000}`;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function once<T>(path: string, init: RequestInit): Promise<T> {
  const timeout = Number(process.env.LEGACY_TIMEOUT_MS ?? 3000);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res: Response;
  try {
    res = await transport(baseUrl() + path, {
      ...init,
      signal: ctl.signal,
      headers: {
        "content-type": "application/json",
        "x-service-token": serviceToken(),
        ...init.headers,
      },
    });
  } catch {
    throw new LegacyUnavailable();
  } finally {
    clearTimeout(timer);
  }
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  if (res.ok) return body as T;
  if (res.status === 422)
    throw new TicketError(body.error ?? "Erro de negócio.");
  if (res.status === 503 || res.status >= 500) throw new LegacyUnavailable();
  throw new Error(body.error ?? `Serviço de chamados respondeu ${res.status}.`);
}
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const retries = Number(process.env.LEGACY_RETRIES ?? 3),
    base = Number(process.env.LEGACY_BACKOFF_MS ?? 250);
  for (let n = 0; ; n++) {
    try {
      return await once<T>(path, init);
    } catch (e) {
      if (!(e instanceof LegacyUnavailable) || n >= retries) throw e;
      await sleep(base * 2 ** n);
    }
  }
}
const q = (ownerId: string) => `ownerId=${encodeURIComponent(ownerId)}`;
const send = (method: string, body: object): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const ticketService = {
  list: (ownerId: string) =>
    call<Ticket[]>(`/api/legacy/tickets?${q(ownerId)}`),
  get: (ownerId: string, id: string) =>
    call<Ticket | null>(
      `/api/legacy/tickets/${encodeURIComponent(id)}?${q(ownerId)}`,
    ),
  create: (input: {
    ownerId: string;
    type: "INC" | "REQ";
    title: string;
    description: string;
    category: string;
    impact: Impact;
    urgency: Urgency;
    key: string;
  }) =>
    call<{ ticket: Ticket; duplicate: boolean }>(
      "/api/legacy/tickets",
      send("POST", input),
    ),
  update: (ownerId: string, id: string, note: string) =>
    call<Ticket>(
      `/api/legacy/tickets/${encodeURIComponent(id)}`,
      send("PATCH", { ownerId, action: "update", note, opKey: randomUUID() }),
    ),
  reopen: (ownerId: string, id: string) =>
    call<Ticket>(
      `/api/legacy/tickets/${encodeURIComponent(id)}`,
      send("PATCH", { ownerId, action: "reopen", opKey: randomUUID() }),
    ),
  transfer: (ownerId: string, id: string) =>
    call<Ticket>(
      `/api/legacy/tickets/${encodeURIComponent(id)}`,
      send("PATCH", { ownerId, action: "transfer" }),
    ),
};
