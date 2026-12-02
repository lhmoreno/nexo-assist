import { describe, expect, it } from "vitest";
import { ARTICLES } from "../src/lib/seed-data";
import {
  chooseArticle,
  isRelevant,
  rankArticles,
  type Article,
} from "../src/lib/knowledge";

const all: Article[] = ARTICLES.map(
  ([id, title, body, keywords, condition]) => ({
    id,
    title,
    body,
    keywords,
    condition,
  }),
);
const pick = (
  msg: string,
  o: { type?: "INC" | "REQ" | null; reportsProblem?: boolean } = {},
) => chooseArticle(rankArticles(msg, all), o);

describe("relevância do artigo (o bug do Outlook e do Figma)", () => {
  it("Outlook com erro de autenticação não vira o artigo de VPN", () => {
    const msg =
      "O Outlook do meu notebook parou de enviar e-mails hoje de manhã, aparece erro de autenticação.";
    const ranked = rankArticles(msg, all);
    // "erro" e "notebook" não são assunto: o artigo de VPN nem é candidato.
    expect(ranked.map((c) => c.article.id)).not.toContain("vpn");
    const c = pick(msg, { type: "INC", reportsProblem: true });
    expect(["email", "mfa"]).toContain(c.chosen?.article.id);
    expect(c.chosen?.article.id).toBe("email");
  });
  it("pedido de acesso ao Figma não usa 'Redefinir senha corporativa'", () => {
    const msg = "Preciso de acesso ao Figma para um projeto novo, sem pressa.";
    expect(rankArticles(msg, all)).toEqual([]);
    const c = pick(msg, { type: "REQ" });
    expect(c.chosen).toBeNull();
    expect(c.reason).toMatch(/Nenhum artigo/);
  });
  it("uma palavra genérica sozinha ('erro', 'acesso') nunca basta", () => {
    expect(pick("deu erro aqui").chosen).toBeNull();
    expect(pick("não tenho acesso a nada").chosen).toBeNull();
  });
  it("cada artigo do seed é encontrado pela pergunta que o trata", () => {
    const cases: [string, string][] = [
      ["Minha VPN não conecta, erro 809", "vpn"],
      ["Qual o horário do service desk?", "horario"],
      ["Como redefino minha senha corporativa?", "senha"],
      ["Meu e-mail não sincroniza no Outlook", "email"],
      ["Como conecto no Wi-Fi corporativo?", "wifi"],
      ["Como instalo um software aprovado?", "software"],
      ["Como solicito um monitor?", "monitor"],
      ["Perdi o token do MFA e não consigo autenticar", "mfa"],
    ];
    for (const [msg, id] of cases)
      expect(pick(msg).chosen?.article.id, msg).toBe(id);
  });
  it("pedido (REQ) só usa artigo de pedido; problema nunca usa artigo de pedido", () => {
    expect(
      pick("Preciso de um segundo monitor para home office", { type: "REQ" })
        .chosen?.article.id,
    ).toBe("monitor");
    // monitor piscando é incidente: "Solicitar monitor" não trata disso.
    const inc = pick("o monitor externo pisca desde ontem", {
      type: "INC",
      reportsProblem: true,
    });
    expect(inc.chosen).toBeNull();
    expect(inc.reason).toMatch(/pedido/);
    // e-mail novo é pedido: o artigo de e-mail (incidente) não serve.
    expect(
      pick("Preciso de uma caixa de e-mail compartilhada para vendas", {
        type: "REQ",
      }).chosen,
    ).toBeNull();
  });
  it("o modelo pode recusar todos os candidatos, e só escolhe entre os aceitos", () => {
    const ranked = rankArticles("Minha VPN não conecta, erro 809", all);
    expect(
      chooseArticle(ranked, { type: "INC", reportsProblem: true, pick: null })
        .chosen,
    ).toBeNull();
    expect(chooseArticle(ranked, { pick: "senha" }).chosen).toBeNull();
    const ok = chooseArticle(ranked, { pick: "vpn" });
    expect(ok.chosen?.article.id).toBe("vpn");
    expect(ok.reason).toMatch(/confirmado pelo modelo/);
  });
  it("o limiar exige 2 assuntos em comum, ou 1 que esteja no título", () => {
    const [c] = rankArticles("minha senha", all);
    expect(isRelevant(c)).toBe(true); // 1 termo, no título
    const weak = {
      ...c,
      titleHit: false,
    };
    expect(isRelevant(weak)).toBe(false);
  });
});
