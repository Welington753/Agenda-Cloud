import { describe, expect, it } from "vitest";
import { ehAbertura, ehCentralDeMensagens, falhaDaCentral } from "./whatsapp-manual-api";

const mensagem = {
  id: "j1",
  tipo: "CONFIRMATION",
  grupo: "PENDENTES",
  cliente: "Bia Souza",
  inicio: "2026-12-15T13:00:00.000Z",
  programadaPara: "2026-12-14T12:00:00.000Z",
  prazo: "2026-12-15T13:00:00.000Z",
  reserva: null,
  alerta: null,
  declarada: null,
};

const central = {
  agora: "2026-12-14T12:30:00.000Z",
  fusoHorario: "America/Sao_Paulo",
  pendentes: [mensagem],
  proximas: [],
  enviadas: [],
  vencidas: [],
  minhasAberturas: [],
};

describe("central de mensagens: forma da resposta", () => {
  it("aceita só a forma da rota", () => {
    expect(ehCentralDeMensagens(central)).toBe(true);
    expect(
      ehCentralDeMensagens({
        ...central,
        pendentes: [
          {
            ...mensagem,
            reserva: { por: "Ana", desde: central.agora, expiraEm: central.agora, tentativaId: null, minha: false },
            alerta: { tipo: "SEM_CONFIRMACAO", por: "Ana", em: central.agora },
          },
        ],
      }),
    ).toBe(true);
    expect(ehCentralDeMensagens({ ...central, pendentes: [{ ...mensagem, tipo: "OUTRO" }] })).toBe(false);
    expect(ehCentralDeMensagens({ ...central, pendentes: [{ ...mensagem, alerta: { tipo: "X", por: "a", em: "b" } }] })).toBe(false);
    expect(ehCentralDeMensagens({ ...central, minhasAberturas: undefined })).toBe(false);
  });

  it("a lista nunca traz telefone; a abertura traz", () => {
    const abertura = {
      tentativaId: "t1",
      expiraEm: central.agora,
      telefone: "5511900000000",
      tipo: "REMINDER_2H",
      cliente: "Bia",
      estabelecimento: "Barbearia Teste",
      inicio: mensagem.inicio,
      fusoHorario: "America/Sao_Paulo",
      conferidoEm: central.agora,
      substituida: null,
    };
    expect(ehAbertura(abertura)).toBe(true);
    expect(ehAbertura({ ...abertura, telefone: "" })).toBe(false);
    expect(ehAbertura({ ...abertura, conferidoEm: undefined })).toBe(false);
  });
});

describe("falhaDaCentral", () => {
  it("classifica pelo status", () => {
    expect(falhaDaCentral(401, {})).toEqual({ tipo: "nao_autenticado" });
    expect(falhaDaCentral(403, {})).toEqual({ tipo: "sem_permissao" });
    expect(falhaDaCentral(404, {})).toEqual({ tipo: "sem_acesso" });
    expect(falhaDaCentral(500, {})).toEqual({ tipo: "indisponivel" });
    expect(falhaDaCentral(409, { message: "x" })).toEqual({ tipo: "conflito", mensagem: "x" });
  });

  it("409 com code conhecido vira recusa com os dados da tela", () => {
    const f = falhaDaCentral(409, { code: "EM_ENVIO_POR_OUTRA_PESSOA", message: "m", por: "Ana", desde: "2026-12-14T12:00:00.000Z" });
    expect(f).toEqual({
      tipo: "recusa",
      recusa: {
        code: "EM_ENVIO_POR_OUTRA_PESSOA",
        mensagem: "m",
        por: "Ana",
        desde: "2026-12-14T12:00:00.000Z",
        tentativaId: null,
        alerta: null,
        registrada: false,
      },
    });
    const g = falhaDaCentral(409, { code: "TELEFONE_ALTERADO", registrada: true });
    expect(g.tipo === "recusa" && g.recusa.registrada).toBe(true);
    for (const code of ["ABERTURA_ENCERRADA", "OUTRA_DECLARACAO_DE_ENVIO"]) {
      expect(falhaDaCentral(409, { code }).tipo).toBe("recusa");
    }
    expect(falhaDaCentral(409, { code: "INVENTADO" }).tipo).toBe("conflito");
  });
});
