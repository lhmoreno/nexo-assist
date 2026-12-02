import { desc, eq } from "drizzle-orm";
import { requireUser } from "../../../../lib/auth";
import {
  conversationState,
  getConversation,
} from "../../../../lib/conversation";
import { db } from "../../../../lib/db";
import { messages } from "../../../../lib/schema";
import { sse, wait } from "../../../../lib/sse";

// Canal ao vivo do funcionário: empurra o estado da conversa quando algo muda
// (resposta do analista, aviso do sistema, outra aba). Substitui o polling.
// Na Vercel a função vive até maxDuration; o cliente reconecta sozinho.
export const maxDuration = 60;
const LIFETIME_MS = 50_000;
const TICK_MS = 1_200;

async function signature(userId: string) {
  const c = await getConversation(userId);
  const [last] = await db
    .select({ at: messages.createdAt })
    .from(messages)
    .where(eq(messages.conversationId, c.id))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return `${c.id}|${c.status}|${c.updatedAt}|${c.draft ? 1 : 0}|${last?.at ?? 0}`;
}
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser("employee");
  } catch {
    return Response.json(
      { error: "Acesso não autorizado." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const u = user;
  return sse(async (send, closed) => {
    const started = Date.now();
    let seen = "";
    let beat = 0;
    while (!closed() && Date.now() - started < LIFETIME_MS) {
      const sig = await signature(u.id);
      if (sig !== seen) {
        seen = sig;
        send("state", {
          ...(await conversationState(u.id)),
          viewer: u.id,
          demo: process.env.DEMO_MODE === "true",
        });
      } else if (++beat % 10 === 0) send("ping", { t: Date.now() });
      await wait(TICK_MS);
    }
    send("bye", {});
  }, req.signal);
}
