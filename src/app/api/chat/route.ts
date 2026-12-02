import { NextResponse } from "next/server";
import { z } from "zod";
import { blockBots, noStore, requireUser } from "@/lib/auth";
import { conversationState, handleChat } from "@/lib/conversation";
import { withProgress } from "@/lib/progress";
import { chunks, sse, wait } from "@/lib/sse";

export const maxDuration = 60;
const body = z.object({
  action: z.enum([
    "send",
    "confirm",
    "cancel",
    "edit",
    "select",
    "transfer",
    "new",
  ]),
  text: z.string().optional(),
  ticketId: z.string().optional(),
});
export async function GET() {
  try {
    const u = await requireUser("employee");
    return NextResponse.json(
      {
        ...(await conversationState(u.id)),
        viewer: u.id,
        demo: process.env.DEMO_MODE === "true",
      },
      noStore,
    );
  } catch {
    return NextResponse.json(
      { error: "Acesso não autorizado." },
      { status: 401, ...noStore },
    );
  }
}
export async function POST(req: Request) {
  const bot = await blockBots();
  if (bot) return bot;
  const streaming = req.headers.get("accept")?.includes("text/event-stream");
  try {
    const u = await requireUser("employee");
    const input = body.parse(await req.json());
    if (!streaming)
      return NextResponse.json(
        { ...(await handleChat(u.id, input)), viewer: u.id },
        noStore,
      );
    // Mesmo canal para tudo: progresso enquanto trabalha, depois o texto em
    // pedaços e o estado final. Respostas sem modelo chegam rápido, pelo mesmo caminho.
    return sse(async (send, closed) => {
      const before = Date.now();
      const state = await withProgress(
        (label) => send("progress", { label }),
        () => handleChat(u.id, input),
      );
      const reply = [...state.messages]
        .reverse()
        .find((m) => m.sender === "agent" && m.createdAt >= before);
      if (reply) {
        for (const piece of chunks(reply.body)) {
          if (closed()) return;
          send("token", { text: piece });
          await wait(14);
        }
      }
      send("done", {
        ...state,
        viewer: u.id,
        demo: process.env.DEMO_MODE === "true",
      });
    }, req.signal);
  } catch (e) {
    const status = /autorizado/.test(String(e)) ? 401 : 400;
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Erro no chat." },
      { status, ...noStore },
    );
  }
}
