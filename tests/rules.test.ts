import { describe, it, expect } from "vitest";
import {
  addBusinessHours,
  canReopen,
  dueAt,
  duplicateOf,
  handoffDueAt,
  humanElapsed,
  isOpenStatus,
  isOverdue,
  priorityFor,
  reopenCandidate,
} from "../src/lib/rules";
describe("regras do service desk", () => {
  it("prioriza impacto e urgência", () => {
    expect(priorityFor("equipe", "normal", "INC")).toBe("Crítica");
    expect(priorityFor("pessoa", "hoje", "INC")).toBe("Alta");
    expect(priorityFor("pessoa", "normal", "INC")).toBe("Média");
    expect(priorityFor("baixo", "baixa", "REQ")).toBe("Baixa");
  });
  it("calcula SLA útil e plantão crítico", () => {
    const friday = new Date(2026, 9, 23, 17, 0);
    expect(dueAt(friday, "Alta").getDay()).toBe(1);
    expect(dueAt(friday, "Alta").getHours()).toBe(11);
    expect(dueAt(friday, "Crítica").getHours()).toBe(18);
    expect(addBusinessHours(friday, 30).getDay()).toBe(3);
  });
  it("detecta vencimento e prazo de reabertura", () => {
    const now = Date.now();
    expect(isOverdue(now - 1, "Aberto", now)).toBe(true);
    expect(isOverdue(now - 1, "Resolvido", now)).toBe(false);
    expect(canReopen(now - 7 * 86400000, now)).toBe(true);
    expect(canReopen(now - 8 * 86400000, now)).toBe(false);
  });
  it("reconhece chamado duplicado ativo sem bloquear resolvido", () => {
    const rows = [
      {
        id: "1",
        title: "Notebook lento após atualização",
        description: "Windows",
        status: "Aberto",
      },
    ];
    expect(
      duplicateOf("Notebook lento após atualização do Windows", rows),
    ).toBe("1");
    expect(
      duplicateOf("Notebook lento após atualização do Windows", [
        { ...rows[0], status: "Resolvido" },
      ]),
    ).toBe(null);
  });
});

describe("duplicidade", () => {
  const open = (
    id: string,
    title: string,
    description: string,
    category = "Rede e VPN",
    status = "Aberto",
  ) => ({ id, title, description, status, category });
  it("reconhece o mesmo problema com outras palavras", () => {
    const existing = [
      open(
        "INC-1",
        "Notebook lento após atualização do Windows",
        "Notebook lento após atualização do Windows",
        "Hardware",
      ),
      open(
        "INC-2",
        "VPN não conecta (Windows 11)",
        "Problema: Não consigo conectar à VPN no Windows 11.\nJá tentou: Reinstalou o cliente VPN.\nPrazo: entrega hoje.",
      ),
    ];
    expect(
      duplicateOf("A VPN não conecta no Windows 11", existing, "Rede e VPN"),
    ).toBe("INC-2");
    expect(
      duplicateOf("Sem conexão com a VPN desde cedo", existing, "Rede e VPN"),
    ).toBe("INC-2");
    expect(
      duplicateOf(
        "Meu notebook está travando depois da atualização",
        existing,
        "Hardware",
      ),
    ).toBe("INC-1");
  });
  it("não confunde problemas diferentes nem usa chamados encerrados", () => {
    const existing = [
      open(
        "INC-2",
        "VPN não conecta (Windows 11)",
        "Problema: VPN não conecta.",
      ),
      open(
        "INC-3",
        "Senha do SAP bloqueada",
        "Senha do SAP bloqueada",
        "Acesso",
        "Resolvido",
      ),
    ];
    expect(
      duplicateOf("Impressora do andar não imprime", existing, "Hardware"),
    ).toBeNull();
    expect(
      duplicateOf("Wi-Fi do escritório está caindo", existing, "Rede e VPN"),
    ).toBeNull();
    expect(
      duplicateOf("Senha do SAP bloqueada de novo", existing, "Acesso"),
    ).toBeNull();
  });
});

describe("Anexo A: prazos, vencimento e reabertura", () => {
  it("horas úteis contam só de segunda a sexta, das 8h às 18h", () => {
    // Sexta 17h + 4 h úteis = segunda 11h (1 h na sexta, 3 h na segunda).
    const friday = new Date(2026, 9, 23, 17, 0);
    const due = addBusinessHours(friday, 4);
    expect([due.getDay(), due.getHours()]).toEqual([1, 11]);
    // Sábado conta como segunda de manhã.
    const saturday = new Date(2026, 9, 24, 10, 0);
    expect(addBusinessHours(saturday, 1).getDay()).toBe(1);
    expect(addBusinessHours(saturday, 1).getHours()).toBe(9);
  });
  it("prazos por prioridade: crítica 1 h corrida, alta 4 h, média 30 h, baixa 50 h úteis", () => {
    const monday = new Date(2026, 9, 19, 9, 0);
    expect(dueAt(monday, "Crítica").getTime() - monday.getTime()).toBe(3600000);
    expect(dueAt(monday, "Alta").getTime()).toBe(
      addBusinessHours(monday, 4).getTime(),
    );
    expect(dueAt(monday, "Média").getTime()).toBe(
      addBusinessHours(monday, 30).getTime(),
    );
    expect(dueAt(monday, "Baixa").getTime()).toBe(
      addBusinessHours(monday, 50).getTime(),
    );
  });
  it("equipe ou empresa afetada por um incidente é crítico; pedido 'para o time' não é queda", () => {
    expect(priorityFor("equipe", "normal", "INC")).toBe("Crítica");
    expect(priorityFor("empresa", "baixa", "INC")).toBe("Crítica");
    // Licença ou caixa de e-mail para o time: atende várias pessoas, mas não é uma queda.
    expect(priorityFor("equipe", "baixa", "REQ")).toBe("Média");
    expect(priorityFor("pessoa", "baixa", "REQ")).toBe("Baixa");
    expect(priorityFor("pessoa", "normal", "REQ")).toBe("Baixa");
    expect(priorityFor("pessoa", "hoje", "REQ")).toBe("Alta");
  });
  it("requisição aprovada conta como aberta, resolvido e fechado não", () => {
    expect(isOpenStatus("Aprovado")).toBe(true);
    expect(isOpenStatus("Em andamento")).toBe(true);
    expect(isOpenStatus("Resolvido")).toBe(false);
    expect(isOpenStatus("Fechado")).toBe(false);
  });
  it("candidato a reabertura: mesmo problema resolvido há até 7 dias", () => {
    const now = Date.now();
    const rows = [
      {
        id: "INC-1",
        title: "Senha do SAP bloqueada",
        description: "Problema: Senha do SAP bloqueada.",
        status: "Resolvido",
        resolvedAt: now - 4 * 86400000,
        category: "Acesso",
      },
      {
        id: "INC-2",
        title: "Senha do SAP bloqueada",
        description: "Problema: Senha do SAP bloqueada.",
        status: "Resolvido",
        resolvedAt: now - 9 * 86400000,
        category: "Acesso",
      },
    ];
    expect(
      reopenCandidate(
        "Minha senha do SAP bloqueou de novo",
        rows,
        now,
        "Acesso",
      ),
    ).toBe("INC-1");
    // Passou de 7 dias: não é candidato a reabertura.
    expect(
      reopenCandidate("Minha senha do SAP bloqueou de novo", [rows[1]], now),
    ).toBeNull();
    // Assunto diferente não casa.
    expect(reopenCandidate("Monitor piscando", rows, now)).toBeNull();
  });
  it("prazo do primeiro contato humano: 15 min no crítico, 2 h úteis nos demais", () => {
    const monday = new Date(2026, 9, 19, 9, 0);
    expect(handoffDueAt("Crítica", monday).getTime() - monday.getTime()).toBe(
      15 * 60000,
    );
    expect(handoffDueAt("Média", monday).getHours()).toBe(11);
  });
  it("descreve o atraso em minutos, horas ou dias", () => {
    expect(humanElapsed(10 * 60000)).toBe("10 min");
    expect(humanElapsed(5 * 3600000)).toBe("5 h");
    expect(humanElapsed(5 * 86400000)).toBe("5 dias");
  });
});
