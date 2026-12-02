import type { Transport } from "../src/lib/ticket-client";
import * as collection from "../src/app/api/legacy/tickets/route";
import * as item from "../src/app/api/legacy/tickets/[id]/route";

/**
 * Transporte em processo: entrega a requisição do cliente HTTP direto aos
 * handlers de /api/legacy/*, sem subir servidor. Exercita autenticação,
 * validação e a tradução de erros em status HTTP como em produção.
 */
export const inProcess: Transport = async (url, init) => {
  const req = new Request(url, init);
  const path = new URL(url).pathname;
  if (path === "/api/legacy/tickets")
    return req.method === "POST" ? collection.POST(req) : collection.GET(req);
  const id = path.match(/^\/api\/legacy\/tickets\/([^/]+)$/)?.[1];
  if (!id) return new Response("not found", { status: 404 });
  const ctx = { params: Promise.resolve({ id: decodeURIComponent(id) }) };
  return req.method === "PATCH" ? item.PATCH(req, ctx) : item.GET(req, ctx);
};
