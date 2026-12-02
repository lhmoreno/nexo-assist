import { LegacyUnavailable, TicketError } from "./ticket-types";

/**
 * Autenticação de serviço do sistema legado: só o agente (que conhece o token)
 * chama /api/legacy/*. Em produção o token vem de LEGACY_SERVICE_TOKEN; sem ele
 * o serviço recusa tudo. Fora da Vercel há um token de desenvolvimento.
 */
export function serviceToken(): string {
  return (
    process.env.LEGACY_SERVICE_TOKEN ||
    (process.env.VERCEL ? "" : "nexo-dev-service-token")
  );
}
export function authorized(req: Request): boolean {
  const expected = serviceToken();
  return !!expected && req.headers.get("x-service-token") === expected;
}
const noStore = { "Cache-Control": "no-store" };
/** Traduz erros do serviço em respostas HTTP: 503 transitório, 422 de negócio. */
export async function respond(
  req: Request,
  run: () => Promise<unknown>,
): Promise<Response> {
  if (!authorized(req))
    return Response.json(
      { error: "Serviço não autorizado.", code: "unauthorized" },
      { status: 401, headers: noStore },
    );
  try {
    return Response.json(await run(), { headers: noStore });
  } catch (e) {
    if (e instanceof LegacyUnavailable)
      return Response.json(
        { error: e.message, code: "unavailable" },
        { status: 503, headers: { ...noStore, "Retry-After": "2" } },
      );
    if (e instanceof TicketError)
      return Response.json(
        { error: e.message, code: "business" },
        { status: 422, headers: noStore },
      );
    return Response.json(
      { error: "Erro interno do serviço de chamados.", code: "internal" },
      { status: 500, headers: noStore },
    );
  }
}
