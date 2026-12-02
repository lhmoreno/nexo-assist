import {
  createWorld,
  runScenario,
  stats,
  type Scenario,
} from "../evals/harness";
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
  const results: { sc: Scenario; ok: boolean }[] = [];
  // O módulo do banco é um singleton: um banco para a execução, reposto a cada cenário.
  const w = await createWorld(!llm);
  console.log(
    `Evals de conversa · ${llm ? "LLM real" : "modo determinístico"} · ${picked.length} cenários\n`,
  );
  for (const sc of picked) {
    if (sc.demoOnly && llm) {
      console.log(`– ${sc.id}: pulado (só sem LLM)`);
      continue;
    }
    if (sc.llmOnly && !llm) {
      console.log(`– ${sc.id}: pulado (só com --llm)`);
      continue;
    }
    try {
      await w.reset();
      const fails = await runScenario(w, sc);
      results.push({ sc, ok: !fails.length });
      if (fails.length) {
        failed++;
        console.log(`✗ ${sc.id} — ${sc.title}`);
        for (const f of fails) console.log("    " + f);
      } else console.log(`✓ ${sc.id} — ${sc.title}`);
    } catch (e) {
      failed++;
      results.push({ sc, ok: false });
      console.log(`✗ ${sc.id}: ${(e as Error).message}`);
    }
  }
  w.cleanup();
  console.log(
    `\n${results.filter((r) => r.ok).length}/${results.length} cenários passaram`,
  );
  // Resultado por categoria e por tipo de chamado.
  const group = (
    key: (s: Scenario) => string,
    names: string[],
    title: string,
  ) => {
    console.log(`\n${title}`);
    for (const n of names) {
      const rs = results.filter((r) => key(r.sc) === n);
      if (rs.length)
        console.log(
          `  ${n.padEnd(12)} ${rs.filter((r) => r.ok).length}/${rs.length}`,
        );
    }
  };
  group(
    (s) => s.cat ?? "Outros",
    ["Acesso", "Rede e VPN", "Hardware", "Software", "E-mail", "Outros"],
    "Por categoria",
  );
  group(
    (s) => (s.kind === "-" ? "sem chamado" : (s.kind ?? "sem chamado")),
    ["INC", "REQ", "sem chamado"],
    "Por tipo",
  );
  const pct = (xs: number[], q: number) => {
    const v = [...xs].sort((a, b) => a - b);
    return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : 0;
  };
  console.log(
    `\nLatência por resposta: todas p50 ${pct(stats.all, 0.5)} ms · p95 ${pct(stats.all, 0.95)} ms (${stats.all.length}) · com modelo p50 ${pct(stats.llm, 0.5)} ms · p95 ${pct(stats.llm, 0.95)} ms (${stats.llm.length})`,
  );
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
