import { describe, expect, it } from "vitest";
import type { CentralDeMensagens, MensagemDaCentral } from "@/lib/api/whatsapp-manual-api";
import {
  aberturasSemResposta,
  agoraEstimado,
  atrasoDoTemporizador,
  contagemDoSelo,
  jaFoiAberta,
  ROTULO_DO_TIPO,
  tempoRestante,
  textoDoTempoRestante,
  textoDaAbertura,
  desvioDoRelogio,
  mensagemDaRecusa,
  podeUsarCentral,
  proximoVencimento,
  reagrupar,
  textoDaDeclaracao,
  textoDaProxima,
  textoDaReserva,
  textoDoAlerta,
} from "./central-de-mensagens";

const TZ = "America/Sao_Paulo";

function msg(p: Partial<MensagemDaCentral>): MensagemDaCentral {
  return {
    id: "j",
    tipo: "CONFIRMATION",
    grupo: "PENDENTES",
    cliente: "Bia",
    inicio: "2026-12-15T13:00:00.000Z",
    programadaPara: "2026-12-14T12:00:00.000Z",
    prazo: "2026-12-15T13:00:00.000Z",
    reserva: null,
    alerta: null,
    declarada: null,
    ...p,
  };
}

function central(p: Partial<CentralDeMensagens>): CentralDeMensagens {
  return {
    agora: "2026-12-14T12:30:00.000Z",
    fusoHorario: TZ,
    pendentes: [],
    proximas: [],
    enviadas: [],
    vencidas: [],
    minhasAberturas: [],
    ...p,
  };
}

describe("reagrupar pelo relógio local", () => {
  it("próxima cujo horário chegou vira pendente; pendente com prazo passado vira vencida", () => {
    const c = central({
      proximas: [msg({ id: "p", grupo: "PROXIMAS", programadaPara: "2026-12-14T13:00:00.000Z" })],
      pendentes: [msg({ id: "v", prazo: "2026-12-14T12:45:00.000Z" })],
    });
    const antes = reagrupar(c, new Date("2026-12-14T12:59:59.000Z"));
    expect(antes.proximas.map((m) => m.id)).toEqual(["p"]);
    expect(antes.pendentes).toEqual([]);
    expect(antes.vencidas.map((m) => m.id)).toEqual(["v"]);

    const depois = reagrupar(c, new Date("2026-12-14T13:00:00.000Z"));
    expect(depois.pendentes.map((m) => [m.id, m.grupo])).toEqual([["p", "PENDENTES"]]);
    expect(depois.proximas).toEqual([]);
  });

  it("reserva expirada some e vira o alerta de abertura sem confirmação; nada é marcado", () => {
    const c = central({
      pendentes: [
        msg({
          reserva: { por: "Ana", desde: "2026-12-14T12:20:00.000Z", expiraEm: "2026-12-14T12:25:00.000Z", tentativaId: null, minha: false },
        }),
      ],
    });
    const r = reagrupar(c, new Date("2026-12-14T12:25:00.000Z"));
    expect(r.pendentes[0].reserva).toBeNull();
    expect(r.pendentes[0].alerta).toEqual({ tipo: "SEM_CONFIRMACAO", por: "Ana", em: "2026-12-14T12:20:00.000Z" });
    expect(r.pendentes[0].declarada).toBeNull();
    expect(r.enviadas).toEqual([]);
    // Antes de expirar, continua reservada.
    expect(reagrupar(c, new Date("2026-12-14T12:24:59.000Z")).pendentes[0].reserva).not.toBeNull();
  });

  it("alerta mais grave do servidor não é trocado pelo da expiração", () => {
    const alerta = { tipo: "NUMERO_ANTERIOR" as const, por: "Caio", em: "2026-12-14T12:00:00.000Z" };
    const c = central({
      pendentes: [
        msg({ alerta, reserva: { por: "Ana", desde: "2026-12-14T12:20:00.000Z", expiraEm: "2026-12-14T12:25:00.000Z", tentativaId: "t", minha: true } }),
      ],
    });
    expect(reagrupar(c, new Date("2026-12-14T12:30:00.000Z")).pendentes[0].alerta).toEqual(alerta);
  });
});

describe("temporizador local", () => {
  it("próximo vencimento: o menor entre envio, prazo e fim da reserva", () => {
    const c = central({
      proximas: [msg({ grupo: "PROXIMAS", programadaPara: "2026-12-14T15:00:00.000Z", prazo: "2026-12-15T13:00:00.000Z" })],
      pendentes: [
        msg({
          prazo: "2026-12-14T14:00:00.000Z",
          reserva: { por: "Ana", desde: "2026-12-14T12:28:00.000Z", expiraEm: "2026-12-14T12:33:00.000Z", tentativaId: null, minha: false },
        }),
      ],
    });
    const agora = new Date("2026-12-14T12:30:00.000Z");
    expect(proximoVencimento(c, agora)?.toISOString()).toBe("2026-12-14T12:33:00.000Z");
    expect(proximoVencimento(central({}), agora)).toBeNull();
    expect(atrasoDoTemporizador(new Date("2026-12-14T12:33:00.000Z"), agora)).toBe(180_500);
    expect(atrasoDoTemporizador(null, agora)).toBeNull();
    expect(atrasoDoTemporizador(new Date("2026-12-20T00:00:00.000Z"), agora)).toBe(24 * 60 * 60_000);
  });

  it("desvio do relógio do aparelho corrige o agora", () => {
    const desvio = desvioDoRelogio("2026-12-14T12:30:00.000Z", new Date("2026-12-14T12:28:00.000Z"));
    expect(desvio).toBe(120_000);
    expect(agoraEstimado(new Date("2026-12-14T12:29:00.000Z"), desvio).toISOString()).toBe("2026-12-14T12:31:00.000Z");
    expect(desvioDoRelogio("inválido", new Date())).toBe(0);
  });
});

describe("contagem da reserva (só no navegador)", () => {
  const expira = "2026-12-14T12:35:00.000Z";

  it("mostra minutos e segundos que faltam, arredondando para cima", () => {
    expect(tempoRestante(expira, new Date("2026-12-14T12:30:00.000Z"))).toBe("5:00");
    expect(tempoRestante(expira, new Date("2026-12-14T12:30:28.400Z"))).toBe("4:32");
    expect(tempoRestante(expira, new Date("2026-12-14T12:34:59.100Z"))).toBe("0:01");
    expect(textoDoTempoRestante(expira, new Date("2026-12-14T12:33:50.000Z"))).toBe("Reserva termina em 1:10");
  });

  it("terminada ou inválida: nada", () => {
    expect(tempoRestante(expira, new Date("2026-12-14T12:35:00.000Z"))).toBeNull();
    expect(tempoRestante(expira, new Date("2026-12-14T12:40:00.000Z"))).toBeNull();
    expect(tempoRestante("inválido", new Date())).toBeNull();
    expect(textoDoTempoRestante(expira, new Date("2026-12-14T12:36:00.000Z"))).toBeNull();
  });
});

describe("textos", () => {
  it("selos dos tipos de mensagem", () => {
    expect(ROTULO_DO_TIPO).toEqual({
      CONFIRMATION: "Confirmação",
      REMINDER_DAY_BEFORE: "Lembrete de amanhã",
      REMINDER_2H: "Lembrete de 2 horas",
    });
  });

  it("já aberta: reserva vigente ou alerta de abertura anterior", () => {
    const reserva = { por: "Ana", desde: "x", expiraEm: "y", tentativaId: null, minha: false };
    expect(jaFoiAberta(msg({}))).toBe(false);
    expect(jaFoiAberta(msg({ reserva }))).toBe(true);
    expect(jaFoiAberta(msg({ alerta: { tipo: "SEM_CONFIRMACAO", por: "Ana", em: "x" } }))).toBe(true);
    expect(jaFoiAberta(msg({ alerta: { tipo: "NUMERO_ANTERIOR", por: "Ana", em: "x" } }))).toBe(true);
  });

  it("reserva: minha pergunta; de outra pessoa informa", () => {
    const r = { por: "Ana", desde: "2026-12-14T13:10:00.000Z", expiraEm: "x", tentativaId: "t", minha: true };
    expect(textoDaReserva(r, TZ)).toBe("Você abriu às 10:10. Enviou a mensagem?");
    expect(textoDaReserva({ ...r, minha: false }, TZ)).toBe("Ana está enviando esta mensagem desde 10:10.");
  });

  it("alerta de reserva expirada usa o texto combinado", () => {
    expect(textoDoAlerta({ tipo: "SEM_CONFIRMACAO", por: "Ana", em: "2026-12-14T13:10:00.000Z" }, TZ)).toMatch(
      /^Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado\. Verifique antes de enviar novamente\./,
    );
    expect(textoDoAlerta({ tipo: "DECLARADA_FORA_DA_RESERVA", por: "Ana", em: "2026-12-14T13:15:00.000Z" }, TZ)).toBe(
      "Ana declarou ter enviado às 10:15 por uma abertura anterior. Confira antes de enviar.",
    );
    expect(textoDoAlerta({ tipo: "NUMERO_ANTERIOR", por: "Ana", em: "2026-12-14T13:15:00.000Z" }, TZ)).toContain("número anterior");
  });

  it("enviada é declaração, nunca confirmação do WhatsApp", () => {
    expect(textoDaDeclaracao({ por: "Ana", em: "2026-12-15T13:12:00.000Z" }, TZ)).toBe(
      "Envio declarado por Ana em 15/12 às 10:12. O WhatsApp não confirma o recebimento.",
    );
  });

  it("próxima mostra a partir de quando", () => {
    expect(textoDaProxima({ programadaPara: "2026-12-15T12:00:00.000Z" }, TZ)).toBe("A partir de 09:00 de 15/12");
  });

  it("recusas têm texto próprio", () => {
    const base = { mensagem: null, por: null, desde: null, tentativaId: null, alerta: null, registrada: false };
    expect(mensagemDaRecusa({ ...base, code: "EM_ENVIO_POR_OUTRA_PESSOA", por: "Ana", desde: "2026-12-14T13:10:00.000Z" }, TZ)).toBe(
      "Ana está enviando esta mensagem desde 10:10. Aguarde a resposta.",
    );
    expect(mensagemDaRecusa({ ...base, code: "AUTORIZACAO_RETIRADA" }, TZ)).toContain("retirou a autorização");
    expect(mensagemDaRecusa({ ...base, code: "AUTORIZACAO_RETIRADA", registrada: true }, TZ)).toContain("Registramos");
    expect(mensagemDaRecusa({ ...base, code: "TELEFONE_ALTERADO", registrada: true }, TZ)).toContain("Registramos o envio para o número anterior");
    // Reabrir: o telefone mudou depois da abertura, nada foi registrado.
    expect(mensagemDaRecusa({ ...base, code: "TELEFONE_ALTERADO" }, TZ)).toBe(
      "O telefone do cliente mudou depois que você abriu esta mensagem. Responda se enviou ao número anterior antes de abrir para o número novo.",
    );
    expect(mensagemDaRecusa({ ...base, code: "ABERTURA_ENCERRADA" }, TZ)).toContain("Esta abertura já terminou");
    expect(mensagemDaRecusa({ ...base, code: "OUTRA_DECLARACAO_DE_ENVIO" }, TZ)).toContain("depois que você a abriu");
  });
});

describe("aberturas sem resposta (retorno do WhatsApp, aba antiga)", () => {
  it("lista as minhas que não estão como reserva de uma pendente e conta no selo", () => {
    const abertura = (id: string, tarefaId: string) => ({
      tentativaId: id,
      tarefaId,
      tipo: "REMINDER_2H" as const,
      cliente: "Bia",
      inicio: "2026-12-14T16:00:00.000Z",
      abertaEm: "2026-12-14T13:10:00.000Z",
      expiraEm: "2026-12-14T13:15:00.000Z",
      vigente: false,
    });
    const c = central({
      pendentes: [
        msg({ id: "a", reserva: { por: "Você", desde: "x", expiraEm: "2026-12-14T13:15:00.000Z", tentativaId: "t1", minha: true } }),
        msg({ id: "b" }),
      ],
      minhasAberturas: [abertura("t1", "a"), abertura("t0", "a"), abertura("t9", "z")],
    });
    expect(aberturasSemResposta(c).map((a) => a.tentativaId)).toEqual(["t0", "t9"]);
    // "a" já está entre as pendentes: só a pergunta de "z" soma.
    expect(contagemDoSelo(c)).toBe(3);
    expect(textoDaAbertura(abertura("t0", "a"), TZ)).toBe(
      "Você abriu a mensagem de Bia (lembrete de 2 horas) às 10:10. Enviou a mensagem?",
    );
  });
});

describe("quem usa a central", () => {
  it("agenda e telefone do cliente; o dono vê o telefone sempre", () => {
    const tem = (areas: string[]) => (a: string) => areas.includes(a);
    expect(podeUsarCentral(tem(["AGENDA_VER"]), true)).toBe(true);
    expect(podeUsarCentral(tem(["AGENDA_VER"]), false)).toBe(false);
    expect(podeUsarCentral(tem(["AGENDA_VER", "CLIENTES_VER"]), false)).toBe(true);
    expect(podeUsarCentral(tem(["CLIENTES_VER"]), false)).toBe(false);
  });
});
