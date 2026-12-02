import { z } from "zod";
import { legacyService } from "../../../../lib/legacy-service";
import { respond } from "../../../../lib/legacy-http";

// Sistema de chamados legado (simulado), separado do agente: o agente só o
// alcança por HTTP, via src/lib/ticket-client.ts, com token de serviço.
const create = z.object({
  ownerId: z.string(),
  type: z.enum(["INC", "REQ"]),
  title: z.string().min(1),
  description: z.string().min(1),
  category: z.string(),
  impact: z.enum(["empresa", "equipe", "pessoa", "baixo"]),
  urgency: z.enum(["imediata", "hoje", "normal", "baixa"]),
  key: z.string().min(1),
});
export function GET(req: Request) {
  return respond(req, async () => {
    const ownerId = new URL(req.url).searchParams.get("ownerId");
    if (!ownerId) throw new Error("ownerId obrigatório");
    return legacyService.list(ownerId);
  });
}
export async function POST(req: Request) {
  return respond(req, async () =>
    legacyService.create(create.parse(await req.json())),
  );
}
