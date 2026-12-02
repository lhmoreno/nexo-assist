import { describe, expect, it } from "vitest";
import {
  answerFor,
  emptyFacts,
  mergeFacts,
  nextQuestion,
  type Facts,
} from "../src/lib/facts";

const base = (p: Partial<Facts> = {}): Facts => ({
  ...emptyFacts(),
  problem: "VPN não conecta",
  category: "Rede e VPN",
  ...p,
});

describe("o que o agente pergunta a seguir (decidido em código)", () => {
  it("pergunta quem é afetado antes de qualquer outra coisa", () => {
    expect(nextQuestion(base())?.kind).toBe("affected");
  });
  it("depois a urgência, o sistema operacional e o que já tentou, nessa ordem", () => {
    const f = base({ affected: "pessoa" });
    expect(nextQuestion(f)?.kind).toBe("urgency");
    expect(nextQuestion({ ...f, urgency: "hoje" })?.kind).toBe("os");
    expect(
      nextQuestion({ ...f, urgency: "hoje", os: "Windows 11" })?.kind,
    ).toBe("tried");
    expect(
      nextQuestion({
        ...f,
        urgency: "hoje",
        os: "Windows 11",
        triedAsked: true,
      }),
    ).toBeNull();
  });
  it("nunca repete o que a pessoa já disse", () => {
    const f = base({
      affected: "pessoa",
      urgency: "normal",
      os: "Windows 10",
      tried: ["Reiniciou o computador"],
    });
    expect(nextQuestion(f)).toBeNull();
  });
  it("caso crítico não faz perguntas opcionais", () => {
    expect(nextQuestion(base({ affected: "equipe" }))).toBeNull();
    expect(nextQuestion(base({ affected: "empresa" }))).toBeNull();
  });
  it("não pergunta SO nem tentativa fora de categorias técnicas", () => {
    expect(
      nextQuestion(
        base({ category: "Acesso", affected: "pessoa", urgency: "normal" }),
      ),
    ).toBeNull();
  });
});

describe("respostas às opções rápidas são interpretadas sem LLM", () => {
  it("quem é afetado", () => {
    expect(
      answerFor({ kind: "affected", flow: "create" } as never, "Só eu"),
    ).toEqual({
      affected: "pessoa",
    });
    expect(answerFor({ kind: "affected" } as never, "toda a empresa")).toEqual({
      affected: "empresa",
    });
    expect(answerFor({ kind: "affected" } as never, "Não sei")).toEqual({
      affected: "desconhecido",
    });
  });
  it("urgência e sistema operacional", () => {
    expect(answerFor({ kind: "urgency" }, "Não consigo trabalhar")).toEqual({
      urgency: "imediata",
    });
    expect(answerFor({ kind: "os" }, "Windows 11")).toEqual({
      os: "Windows 11",
    });
    expect(answerFor({ kind: "os" }, "Não sei")).toEqual({
      os: "desconhecido",
    });
  });
  it("o que já tentou", () => {
    const p = { kind: "tried" as const, action: "Reinstalou o cliente de VPN" };
    expect(answerFor(p, "Sim, já reinstalei")).toEqual({
      triedAsked: true,
      tried: ["Reinstalou o cliente de VPN"],
    });
    expect(answerFor(p, "Ainda não")).toEqual({ triedAsked: true });
  });
  it("texto livre não é interpretado aqui (vai para o modelo)", () => {
    expect(
      answerFor({ kind: "affected" }, "somos três pessoas na sala"),
    ).toBeNull();
  });
});

describe("mesclagem de fatos", () => {
  it("o dado novo vence o antigo e as tentativas se acumulam", () => {
    const a = mergeFacts(base({ os: "Windows 10", tried: ["Reiniciou"] }), {
      os: "Windows 11",
      tried: ["Reinstalou"],
    });
    expect(a.os).toBe("Windows 11");
    expect(a.tried).toEqual(["Reiniciou", "Reinstalou"]);
  });
  it("valor ausente não apaga o que já se sabia", () => {
    const a = mergeFacts(base({ os: "Windows 11", affected: "pessoa" }), {
      os: null,
      affected: undefined,
    });
    expect(a.os).toBe("Windows 11");
    expect(a.affected).toBe("pessoa");
  });
});
