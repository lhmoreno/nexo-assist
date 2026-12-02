import { z } from "zod";
import { legacyService } from "../../../../../lib/legacy-service";
import { respond } from "../../../../../lib/legacy-http";

const patch = z.object({
  ownerId: z.string(),
  action: z.enum(["update", "reopen", "transfer"]),
  note: z.string().optional(),
  opKey: z.string().optional(),
});
type Ctx = { params: Promise<{ id: string }> };
export function GET(req: Request, { params }: Ctx) {
  return respond(req, async () => {
    const ownerId = new URL(req.url).searchParams.get("ownerId");
    if (!ownerId) throw new Error("ownerId obrigatório");
    return legacyService.get(ownerId, (await params).id);
  });
}
export async function PATCH(req: Request, { params }: Ctx) {
  return respond(req, async () => {
    const { id } = await params;
    const b = patch.parse(await req.json());
    if (b.action === "update")
      return legacyService.update(b.ownerId, id, b.note ?? "", b.opKey);
    if (b.action === "reopen")
      return legacyService.reopen(b.ownerId, id, b.opKey);
    return legacyService.transfer(b.ownerId, id);
  });
}
