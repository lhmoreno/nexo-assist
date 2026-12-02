import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorld, runScenario, type World } from "../evals/harness";
import { scenarios } from "../evals/scenarios";

// Os mesmos cenários de `pnpm evals`, no modo determinístico (sem LLM, sem custo).
describe("cenários de conversa (evals)", () => {
  let world: World;
  beforeAll(async () => {
    world = await createWorld(true);
  });
  afterAll(() => world?.cleanup());
  for (const sc of scenarios.filter((s) => !s.llmOnly))
    it(`${sc.id}: ${sc.title}`, async () => {
      await world.reset();
      const fails = await runScenario(world, sc);
      expect(fails, fails.join("\n")).toEqual([]);
    });
});
