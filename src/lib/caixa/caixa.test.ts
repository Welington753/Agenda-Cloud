import { describe, expect, it } from "vitest";
import type { MovimentoDoCaixa, PessoaDaAtivacao, ResumoDoCaixa } from "@/lib/api/caixa-api";
import {
  detalheDoMovimento,
  efeitoNaGaveta,
  escolhasDoCorpo,
  linhasDaGaveta,
  mensagemDeRecebimento,
  mensagemDoCaixa,
  oQueRecebe,
  pendentesDaAtivacao,
  podeOferecerDesativacao,
  resumoDaAtivacao,
  textoDoControleDesativado,
  textoDaDiferenca,
  tomDaDiferenca,
  trocoDoRecebimento,
  valorDoCampo,
} from "./caixa";

const resumo: ResumoDoCaixa = {
  openingCents: 10_000,
  grossCents: 8_000,
  grossCount: 2,
  refundedCents: 0,
  refundedCount: 0,
  netCents: 8_000,
  cashReceivedCents: 3_000,
  cashRefundedCents: 0,
  entriesCents: 2_000,
  entriesCount: 1,
  withdrawalsCents: 4_000,
  withdrawalsCount: 1,
  expectedCashCents: 11_000,
  sales: { count: 2, totalCents: 8_000, receivableCount: 0, receivableCents: 0, averageTicketCents: 4_000 },
  appointments: { grossCents: 0, refundedCents: 0, count: 0 },
  byMethod: [],
};

const movimento = (m: Partial<MovimentoDoCaixa>): MovimentoDoCaixa => ({
  id: "m1",
  kind: "RECEBIMENTO",
  origin: "VENDA",
  amountCents: 3_000,
  method: "DINHEIRO",
  createdAt: "2026-12-01T12:00:00.000Z",
  actor: { name: "Ana" },
  approvedBy: null,
  note: null,
  saleId: "s1",
  appointmentId: null,
  tenderedCents: null,
  changeCents: null,
  refundReason: null,
  ...m,
});

describe("valores e diferença", () => {
  it("valor inicial vazio é zero; valor obrigatório vazio não serve", () => {
    expect(valorDoCampo("", 0)).toEqual({ ok: true, centavos: 0 });
    expect(valorDoCampo("100,00", 0)).toEqual({ ok: true, centavos: 10_000 });
    expect(valorDoCampo("", null)).toMatchObject({ ok: false });
    expect(valorDoCampo("1,234", 0)).toMatchObject({ ok: false });
  });

  it("diferença: falta, sobra, sem diferença e desconhecida", () => {
    expect(textoDaDiferenca(0)).toBe("Sem diferença");
    expect(textoDaDiferenca(-500)).toMatch(/^Falta R\$\s?5,00$/);
    expect(textoDaDiferenca(250)).toMatch(/^Sobra R\$\s?2,50$/);
    expect(textoDaDiferenca(null)).toMatch(/sem conferência/);
    expect([tomDaDiferenca(0), tomDaDiferenca(-1), tomDaDiferenca(1), tomDaDiferenca(null)]).toEqual(["zero", "falta", "sobra", "desconhecida"]);
  });

  it("troco = entregue − total; entregue menor que o total é recusado; vazio não informa", () => {
    expect(trocoDoRecebimento("50,00", 3_250)).toEqual({ ok: true, entregue: 5_000, troco: 1_750 });
    expect(trocoDoRecebimento("", 3_250)).toEqual({ ok: true, entregue: null, troco: null });
    expect(trocoDoRecebimento("30,00", 3_250)).toMatchObject({ ok: false });
  });
});

describe("gaveta e movimentos", () => {
  it("as linhas da gaveta somam ao esperado", () => {
    const linhas = linhasDaGaveta(resumo);
    expect(linhas.map((l) => l.sinal)).toEqual(["", "+", "−", "+", "−", "="]);
    const conta = linhas.slice(0, 5).reduce((t, l) => (l.sinal === "−" ? t - l.valor : t + l.valor), 0);
    expect(conta).toBe(linhas[5].valor);
  });

  it("só dinheiro entra ou sai da gaveta", () => {
    expect(efeitoNaGaveta(movimento({}))).toEqual({ tipo: "mais", valor: 3_000 });
    expect(efeitoNaGaveta(movimento({ method: "PIX" }))).toEqual({ tipo: "fora", valor: 0 });
    expect(efeitoNaGaveta(movimento({ kind: "SANGRIA" }))).toEqual({ tipo: "menos", valor: 3_000 });
    expect(efeitoNaGaveta(movimento({ kind: "ESTORNO" }))).toEqual({ tipo: "menos", valor: 3_000 });
  });

  it("detalhe: troco no recebimento, autorização na sangria e origem atendimento", () => {
    expect(detalheDoMovimento(movimento({ tenderedCents: 5_000, changeCents: 2_000 }))).toMatch(/entregue R\$\s?50,00, troco R\$\s?20,00 · por Ana/);
    expect(detalheDoMovimento(movimento({ kind: "SANGRIA", origin: null, note: "Cofre", approvedBy: { name: "Dono" } }))).toBe("Cofre · por Ana, autorizado por Dono");
    expect(detalheDoMovimento(movimento({ origin: "ATENDIMENTO" }))).toMatch(/^Atendimento/);
  });
});

describe("ativação", () => {
  const pessoa = (membershipId: string, name: string): PessoaDaAtivacao => ({
    membershipId,
    name,
    accessModel: "LEGADO",
    status: "ACTIVE",
    receives: { salesReceive: true, salesRefund: "COM_AUTORIZACAO", appointmentsReceive: false, appointmentsRefund: null },
    current: { granted: [], approval: [] },
    version: "v",
  });
  const pessoas = [pessoa("a", "Ana"), pessoa("b", "Bruno")];

  it("nada vem marcado: sem escolha de todos, não há corpo", () => {
    expect(pendentesDaAtivacao(pessoas, {}).map((p) => p.name)).toEqual(["Ana", "Bruno"]);
    expect(escolhasDoCorpo(pessoas, { a: { escolha: "SEM_CAIXA" } })).toBeNull();
  });

  it("com todas as escolhas, o corpo e o resumo", () => {
    const escolhas = {
      a: { escolha: "CAIXA" as const, fechar: false, entrada: true, sangria: "COM_AUTORIZACAO" as const },
      b: { escolha: "SEM_CAIXA" as const },
    };
    expect(escolhasDoCorpo(pessoas, escolhas)).toEqual([
      { membershipId: "a", choice: "CAIXA", close: false, entry: true, withdrawal: "COM_AUTORIZACAO" },
      { membershipId: "b", choice: "SEM_CAIXA" },
    ]);
    expect(resumoDaAtivacao(pessoas, escolhas)).toEqual({ comCaixa: ["Ana"], semCaixa: ["Bruno"], semFechar: ["Ana"] });
    expect(oQueRecebe(pessoas[0])).toBe("recebe vendas, estorna vendas com autorização");
  });
});

describe("recusas pelo código", () => {
  it("o código decide a mensagem, nunca o texto", () => {
    expect(mensagemDoCaixa({ tipo: "conflito", codigo: "CAIXA_NAO_ABERTO", mensagem: "x", dados: null })).toMatch(/Meu caixa/);
    expect(mensagemDoCaixa({ tipo: "conflito", codigo: "CONFERENCIA_DESATUALIZADA", mensagem: "x", dados: null })).toMatch(/Confira/);
    expect(mensagemDoCaixa({ tipo: "nao-encontrado", mensagem: "x" })).toMatch(/Caixa não encontrado/);
  });
});

describe("recusa sem caixa aberto (recebimentos e estornos)", () => {
  it("CAIXA_NAO_ABERTO explica Meu caixa; o resto segue a mensagem de sempre", () => {
    expect(mensagemDeRecebimento({ tipo: "conflito", codigo: "CAIXA_NAO_ABERTO", mensagem: "x", dados: null })).toMatch(/Meu caixa/);
    expect(mensagemDeRecebimento({ tipo: "conflito", codigo: "JA_QUITADO", mensagem: "Já quitado.", dados: null })).toBe("Já quitado.");
  });

  it("CAIXA_OBRIGATORIO_NO_PDV explica que o dono ativa o controle", () => {
    expect(mensagemDeRecebimento({ tipo: "conflito", codigo: "CAIXA_OBRIGATORIO_NO_PDV", mensagem: "x", dados: null })).toMatch(/Configurações > Caixa/);
  });
});

describe("caixa obrigatório no PDV em Configurações > Caixa", () => {
  it("sem o caixa obrigatório (ou numa API anterior), desativar continua oferecido e o texto é o de sempre", () => {
    expect(podeOferecerDesativacao({ enabled: true })).toBe(true);
    expect(podeOferecerDesativacao({ enabled: true, pdvCashRequired: false })).toBe(true);
    expect(podeOferecerDesativacao({ enabled: false })).toBe(false);
    expect(textoDoControleDesativado(undefined)).toMatch(/funcionam como sempre/);
  });

  it("com o caixa obrigatório, o controle ativo não oferece desativar e o desativado explica o PDV", () => {
    expect(podeOferecerDesativacao({ enabled: true, pdvCashRequired: true })).toBe(false);
    expect(textoDoControleDesativado(true)).toMatch(/exigem o controle de caixa ativo/);
    expect(mensagemDoCaixa({ tipo: "conflito", codigo: "CONTROLE_DE_CAIXA_OBRIGATORIO", mensagem: "x", dados: null })).toMatch(/não pode ser desligado/);
  });
});
