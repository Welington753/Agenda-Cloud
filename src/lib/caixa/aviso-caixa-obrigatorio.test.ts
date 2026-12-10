import { describe, expect, it } from "vitest";
import { avisoDoCaixaObrigatorio, dataDaTransicao, dataParaExibir, type EntradaDoAviso } from "./aviso-caixa-obrigatorio";

const base: EntradaDoAviso = { data: "2027-01-15", hoje: "2027-01-01", donoComPdv: true, controleAtivo: false, tela: "a-receber" };

describe("dataDaTransicao", () => {
  it("sem variável, vazia ou inválida: nenhuma data (nenhum aviso)", () => {
    for (const v of [undefined, null, "", "  ", "15/01/2027", "2027-1-15", "2027-02-30", "2027-13-01", "amanhã"]) {
      expect(dataDaTransicao(v)).toBeNull();
    }
  });
  it("AAAA-MM-DD válida, com espaços em volta", () => {
    expect(dataDaTransicao("2027-01-15")).toBe("2027-01-15");
    expect(dataDaTransicao(" 2028-02-29 ")).toBe("2028-02-29");
  });
  it("exibe como DD/MM/AAAA", () => {
    expect(dataParaExibir("2027-01-15")).toBe("15/01/2027");
  });
});

describe("avisoDoCaixaObrigatorio", () => {
  it("sem data configurada, nada aparece em nenhuma tela", () => {
    for (const tela of ["configuracoes-caixa", "a-receber", "balcao"] as const) {
      for (const controleAtivo of [false, true]) {
        expect(avisoDoCaixaObrigatorio({ ...base, data: null, tela, controleAtivo })).toBeNull();
      }
    }
  });

  it("controle desligado: o texto aprovado completo, nas três telas, até o dia da data", () => {
    for (const tela of ["configuracoes-caixa", "a-receber", "balcao"] as const) {
      for (const hoje of ["2027-01-01", "2027-01-15"]) {
        expect(avisoDoCaixaObrigatorio({ ...base, tela, hoje })).toEqual({
          tipo: "completo",
          paragrafos: [
            "A partir de 15/01/2027, receber e estornar vendas pelo PDV exigirá o controle de caixa ativo e o caixa aberto de quem executar a operação. Registrar vendas continuará permitido sem caixa aberto. Com PDV contratado, o controle não poderá mais ser desligado após essa data.",
            "Ao ativar o controle, os recebimentos e estornos da Agenda também passarão a exigir caixa aberto. Em Configurações > Caixa, confira quem poderá operar caixa. Cada pessoa que receber ou estornar deverá abrir o próprio caixa.",
          ],
        });
      }
    }
  });

  it("controle ativo: só a linha resumida, só em Configurações > Caixa", () => {
    expect(avisoDoCaixaObrigatorio({ ...base, controleAtivo: true, tela: "configuracoes-caixa" })).toEqual({
      tipo: "resumido",
      paragrafos: ["A partir de 15/01/2027, com o PDV contratado, o controle de caixa não poderá mais ser desligado."],
    });
    expect(avisoDoCaixaObrigatorio({ ...base, controleAtivo: true, tela: "a-receber" })).toBeNull();
    expect(avisoDoCaixaObrigatorio({ ...base, controleAtivo: true, tela: "balcao" })).toBeNull();
  });

  it("depois da data, some", () => {
    expect(avisoDoCaixaObrigatorio({ ...base, hoje: "2027-01-16" })).toBeNull();
    expect(avisoDoCaixaObrigatorio({ ...base, hoje: "2027-01-16", controleAtivo: true, tela: "configuracoes-caixa" })).toBeNull();
  });

  it("quem não é dono com PDV contratado não vê", () => {
    expect(avisoDoCaixaObrigatorio({ ...base, donoComPdv: false })).toBeNull();
    expect(avisoDoCaixaObrigatorio({ ...base, donoComPdv: false, controleAtivo: true, tela: "configuracoes-caixa" })).toBeNull();
  });
});
