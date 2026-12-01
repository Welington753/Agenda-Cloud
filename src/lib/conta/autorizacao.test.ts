import { describe, expect, it } from "vitest";
import { aprovacaoPronta, caminhoDosAutorizadores, ehListaDeAutorizadores, mensagemDaAutorizacao } from "./autorizacao";

describe("autorização pontual na tela de quem executa", () => {
  it("só envia com alguém escolhido e a senha digitada", () => {
    expect(aprovacaoPronta({ autorizador: "", senha: "x" })).toBeNull();
    expect(aprovacaoPronta({ autorizador: "m1", senha: "" })).toBeNull();
    expect(aprovacaoPronta({ autorizador: "m1", senha: "segredo" })).toEqual({ approverMembershipId: "m1", password: "segredo" });
  });

  it("a lista de quem autoriza traz só nome e vínculo", () => {
    expect(ehListaDeAutorizadores({ approvers: [{ membershipId: "m1", name: "Gil" }] })).toBe(true);
    expect(ehListaDeAutorizadores({ approvers: [{ membershipId: "m1" }] })).toBe(false);
    expect(ehListaDeAutorizadores({ approvers: null })).toBe(false);
    expect(caminhoDosAutorizadores("t 1", "VENDAS_CANCELAR")).toBe("/tenants/t%201/approvals/approvers?action=VENDAS_CANCELAR");
  });

  it("a recusa não adivinha o motivo", () => {
    expect(mensagemDaAutorizacao({ tipo: "proibido", codigo: "AUTORIZACAO_INVALIDA", mensagem: "x" })).toMatch(/Autorização não aceita/);
    expect(mensagemDaAutorizacao({ tipo: "limite" })).toMatch(/Aguarde/);
    expect(mensagemDaAutorizacao({ tipo: "conflito", codigo: "AUTORIZACAO_NAO_SE_APLICA", mensagem: "x", dados: null })).toMatch(/Atualize/);
    expect(mensagemDaAutorizacao({ tipo: "nao-encontrado", mensagem: "Venda não encontrada." })).toBe("Venda não encontrada.");
  });
});
