const enc = new TextEncoder();
export type Send = (event: string, data: unknown) => void;
const headers = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};
/** Resposta Server-Sent Events: `run` recebe `send(evento, dados)` e encerra o fluxo ao terminar. */
export function sse(
  run: (send: Send, closed: () => boolean) => Promise<void>,
  signal?: AbortSignal,
): Response {
  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send: Send = (event, data) => {
        if (closed) return;
        try {
          controller.enqueue(
            enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        } catch {
          closed = true;
        }
      };
      signal?.addEventListener("abort", () => (closed = true));
      try {
        await run(send, () => closed);
      } catch (e) {
        send("error", {
          message: e instanceof Error ? e.message : "Erro na conexão.",
        });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(stream, { headers });
}
/** Quebra a resposta em pedaços de palavras para exibi-la aos poucos. */
export function chunks(text: string): string[] {
  const words = text.match(/\S+\s*/g) ?? [text];
  const size = Math.max(1, Math.ceil(words.length / 40));
  const out: string[] = [];
  for (let i = 0; i < words.length; i += size)
    out.push(words.slice(i, i + size).join(""));
  return out;
}
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
