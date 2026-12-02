import { NextResponse } from "next/server";
import { z } from "zod";
import { blockBots, noStore, requireUser } from "@/lib/auth";
import { conversationState, handleChat } from "@/lib/conversation";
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
  try {
    const u = await requireUser("employee");
    const input = body.parse(await req.json());
    return NextResponse.json(
      { ...(await handleChat(u.id, input)), viewer: u.id },
      noStore,
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Erro no chat." },
      { status: 400 },
    );
  }
}
