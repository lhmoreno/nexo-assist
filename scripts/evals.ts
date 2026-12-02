import { createWorld, runScenario, stats } from "../evals/harness";
import { scenarios } from "../evals/scenarios";

/**
 * Executa os cenários de conversa. Padrão: modo determinístico (sem LLM, sem custo).
 * `--llm` usa o modelo real (exige OPENAI_API_KEY) e mostra tokens por cenário.
 * `--only <id>` roda um cenário; `-v` mostra as respostas.
 */
const args = process.argv.slice(2);
const llm = args.includes("--llm");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
async function main() {
  const picked = scenarios.filter((s) => !only || s.id === only);
  let failed = 0;
  // O módulo do banco é um singleton: um banco para a execução, reposto a cada cenário.
  const w = await createWorld(!llm);
  console.log(
    `Evals de conversa · ${llm ? "LLM real" : "modo determinístico"} · ${picked.length} cenários\n`,
  );
  for (const sc of picked) {
    if (sc.llmOnly && !llm) {
      console.log(`– ${sc.id}: pulado (só com --llm)`);
      continue;
    }
    try {
      await w.reset();
      const fails = await runScenario(w, sc);
      if (fails.length) {
        failed++;
        console.log(`✗ ${sc.id} — ${sc.title}`);
        for (const f of fails) console.log("    " + f);
      } else console.log(`✓ ${sc.id} — ${sc.title}`);
    } catch (e) {
      failed++;
      console.log(`✗ ${sc.id}: ${(e as Error).message}`);
    }
  }
  w.cleanup();
  console.log(`\n${picked.length - failed}/${picked.length} cenários passaram`);
  if (llm && stats.llmTurns) {
    const per = (n: number) => Math.round(n / stats.llmTurns);
    // Preço de referência do README: US$ 0,10 / 1 M de entrada, US$ 0,50 / 1 M de saída.
    const usd = (stats.input * 0.1 + stats.output * 0.5) / 1e6;
    console.log(
      `Custo: ${stats.turns} respostas, ${stats.llmTurns} com modelo · ${(stats.calls / stats.llmTurns).toFixed(1)} chamadas, ${per(stats.input)} tokens de entrada e ${per(stats.output)} de saída por resposta com modelo · US$ ${(usd / stats.turns).toFixed(5)} por resposta (média geral) · ${Math.round(stats.ms / stats.turns)} ms por resposta`,
    );
  }
  process.exit(failed ? 1 : 0);
}
main();
