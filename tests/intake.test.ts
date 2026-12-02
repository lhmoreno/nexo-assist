import { describe, expect, it } from "vitest";
import {
  buildDescription,
  commitmentNote,
  isCommitment,
} from "../src/lib/intake";

describe("descrição do chamado: só campos com valor", () => {
  it("incidente omite SO e 'já tentou' vazios e não confunde urgência com compromisso", () => {
    const d = buildDescription({
      type: "INC",
      problem: "o monitor externo ficou sem imagem",
      tried: [],
      os: null,
      since: "desde ontem",
      impact: "pessoa",
      urgency: "hoje",
      deadline: "hoje",
    });
    expect(d).toBe(
      "Problema: O monitor externo ficou sem imagem.\nDesde quando: ontem.\nAfetados: Só a própria pessoa.",
    );
    expect(d).not.toMatch(/não informado|nada informado|Compromisso/);
  });
  it("incidente completo lista tudo o que a pessoa disse", () => {
    const d = buildDescription({
      type: "INC",
      problem: "VPN não conecta",
      tried: ["Reinstalou o cliente de VPN"],
      os: "Windows 11",
      impact: "pessoa",
      deadline: "reunião às 15h",
    });
    expect(d).toContain("Sistema operacional: Windows 11.");
    expect(d).toContain("Já tentou: Reinstalou o cliente de VPN.");
    expect(d).toContain("Compromisso: reunião às 15h.");
  });
  it("requisição usa 'Pedido' e não tem campos de incidente", () => {
    const d = buildDescription({
      type: "REQ",
      problem: "acesso ao Figma para um projeto novo",
      tried: ["Reiniciou o computador"],
      os: "Windows 11",
      since: "desde ontem",
      impact: "pessoa",
      urgency: "baixa",
    });
    expect(d).toBe("Pedido: Acesso ao Figma para um projeto novo.");
  });
  it("só 'Compromisso' real: hoje e urgente são urgência", () => {
    expect(isCommitment("hoje")).toBe(false);
    expect(isCommitment("urgente")).toBe(false);
    expect(isCommitment("enviar proposta até 18h")).toBe(true);
    expect(isCommitment("entrega hoje")).toBe(true);
  });
});

describe("prazo frente ao compromisso", () => {
  // 2026-12-02 09:00 em Brasília (UTC-3).
  const now = Date.UTC(2026, 11, 2, 12, 0);
  const at = (h: number, m = 0) => Date.UTC(2026, 11, 2, h + 3, m);
  it("diz se a resposta chega antes ou depois do prazo da pessoa", () => {
    expect(commitmentNote("reunião às 14h", at(11), now)).toEqual({
      before: true,
      label: "14h",
    });
    expect(commitmentNote("proposta até 10h30", at(11), now)).toEqual({
      before: false,
      label: "10h30",
    });
  });
  it("sem horário, ou com horário que já passou hoje, não comenta", () => {
    expect(commitmentNote("entrega hoje", at(11), now)).toBeNull();
    expect(commitmentNote("reunião às 8h", at(11), now)).toBeNull();
  });
});
