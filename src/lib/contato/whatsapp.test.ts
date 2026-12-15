import { describe, expect, it } from "vitest";
import {
  dataNoFuso,
  horaNoFuso,
  linkWhatsapp,
  mensagemCombinarOutroHorario,
  mensagemManual,
  telefoneParaWhatsapp,
} from "./whatsapp";

describe("telefoneParaWhatsapp", () => {
  it("formata como o normalizePhone do backend: +55 quando falta o código do país", () => {
    expect(telefoneParaWhatsapp("(11) 90000-0000")).toBe("5511900000000");
    expect(telefoneParaWhatsapp("1133334444")).toBe("551133334444");
    expect(telefoneParaWhatsapp("+55 11 90000-0000")).toBe("5511900000000");
    expect(telefoneParaWhatsapp("5511900000000")).toBe("5511900000000");
  });

  it("sem telefone ou fora de 10 a 13 dígitos: sem link", () => {
    expect(telefoneParaWhatsapp(null)).toBeNull();
    expect(telefoneParaWhatsapp(undefined)).toBeNull();
    expect(telefoneParaWhatsapp("")).toBeNull();
    expect(telefoneParaWhatsapp("   ")).toBeNull();
    expect(telefoneParaWhatsapp("123456789")).toBeNull();
    expect(telefoneParaWhatsapp("12345678901234")).toBeNull();
    expect(telefoneParaWhatsapp("sem telefone")).toBeNull();
  });
});

describe("linkWhatsapp", () => {
  it("usa o link oficial wa.me", () => {
    expect(linkWhatsapp("(11) 90000-0000")).toBe("https://wa.me/5511900000000");
  });

  it("codifica o texto: acentos, &, ?, #, + e quebra de linha", () => {
    const texto = "Olá, João & Cia? #1 + 50%\nAté já";
    const link = linkWhatsapp("11900000000", texto)!;
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe("https://wa.me/5511900000000");
    expect(url.searchParams.get("text")).toBe(texto);
    expect(link).not.toContain(" ");
    expect(link).not.toContain("&C");
  });

  it("telefone inválido não gera link, mesmo com texto", () => {
    expect(linkWhatsapp("123", "Olá")).toBeNull();
  });
});

describe("dataNoFuso", () => {
  it("usa o fuso do estabelecimento, não o do navegador", () => {
    // 02:30Z do dia 21 ainda é dia 20 em São Paulo (UTC-3) e já é 21 em Lisboa.
    expect(dataNoFuso("2026-10-21T02:30:00.000Z", "America/Sao_Paulo")).toBe("20/10/2026");
    expect(dataNoFuso("2026-10-21T02:30:00.000Z", "Europe/Lisbon")).toBe("21/10/2026");
  });

  it("fuso inválido devolve null", () => {
    expect(dataNoFuso("2026-10-21T02:30:00.000Z", "Fuso/Inexistente")).toBeNull();
  });
});

describe("mensagemCombinarOutroHorario", () => {
  const base = {
    nomeCliente: "Maria  da Silva",
    estabelecimento: "Estúdio Ana & Bia",
    startAt: "2026-10-21T02:30:00.000Z",
    horaLocal: "23:30",
    timezone: "America/Sao_Paulo",
  };

  it("monta a mensagem neutra com primeiro nome, estabelecimento, data e hora locais", () => {
    expect(mensagemCombinarOutroHorario(base)).toBe(
      "Olá, Maria! Aqui é a equipe de Estúdio Ana & Bia. Precisamos combinar outro horário para seu agendamento de " +
        "20/10/2026 às 23:30. Qual dia ou período fica melhor para você? " +
        "Vamos conferir a disponibilidade antes de confirmar a alteração.",
    );
  });

  it("nunca leva dados do serviço", () => {
    const texto = mensagemCombinarOutroHorario(base)!;
    expect(texto).not.toMatch(/servi|consulta|procedimento/i);
  });

  it("pede a conversa sem afirmar que a reserva mudou, foi cancelada ou confirmada", () => {
    const texto = mensagemCombinarOutroHorario(base)!;
    expect(texto).not.toMatch(/remarcad|cancelad|confirmad|foi alterad|novo horário é/i);
    expect(texto).toContain("antes de confirmar a alteração");
  });

  it("nome vazio vira só 'Olá!'; sem estabelecimento, a apresentação sai", () => {
    expect(mensagemCombinarOutroHorario({ ...base, nomeCliente: " " })).toMatch(/^Olá! Aqui é a equipe de /);
    expect(mensagemCombinarOutroHorario({ ...base, estabelecimento: "  " })).toMatch(
      /^Olá, Maria! Precisamos combinar/,
    );
    expect(mensagemCombinarOutroHorario({ ...base, estabelecimento: " Ana \n Bia " })).toContain(
      "Aqui é a equipe de Ana Bia.",
    );
  });

  it("fuso ou hora inválidos não geram mensagem", () => {
    expect(mensagemCombinarOutroHorario({ ...base, timezone: "x/y" })).toBeNull();
    expect(mensagemCombinarOutroHorario({ ...base, horaLocal: "" })).toBeNull();
    expect(mensagemCombinarOutroHorario({ ...base, horaLocal: "23:30:00" })).toBeNull();
  });

  it("link completo decodifica de volta para a mesma mensagem", () => {
    const texto = mensagemCombinarOutroHorario(base)!;
    const link = linkWhatsapp("(11) 90000-0000", texto)!;
    expect(new URL(link).searchParams.get("text")).toBe(texto);
  });
});

describe("mensagemManual (etapa 3)", () => {
  const dados = {
    nomeCliente: "  Bia   Souza ",
    estabelecimento: "Barbearia  Teste",
    inicio: "2026-12-15T13:00:00.000Z",
    timezone: "America/Sao_Paulo",
    // 08:00 em São Paulo, no dia do atendimento.
    conferidoEm: "2026-12-15T11:00:00.000Z",
  };
  // 09:00 da véspera em São Paulo.
  const naVespera = { ...dados, conferidoEm: "2026-12-14T12:00:00.000Z" };

  it("os três textos, só com o primeiro nome e 'com' antes do estabelecimento", () => {
    expect(mensagemManual("CONFIRMATION", dados)).toBe(
      "Olá, Bia! Seu agendamento com Barbearia Teste está confirmado para 15/12/2026 às 10:00. Se precisar mudar, é só responder esta mensagem.",
    );
    expect(mensagemManual("REMINDER_DAY_BEFORE", naVespera)).toBe(
      "Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é amanhã, 15/12/2026, às 10:00.",
    );
    expect(mensagemManual("REMINDER_2H", dados)).toBe("Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é hoje, às 10:00.");
  });

  it("'hoje' e 'amanhã' pela data no fuso do estabelecimento, também na virada do dia", () => {
    // Atendimento às 00:30 de 16/12 em São Paulo (03:30 UTC).
    const madrugada = { ...dados, inicio: "2026-12-16T03:30:00.000Z" };
    // Lembrete de 2 horas às 22:30 de 15/12 (01:30 UTC de 16/12): ainda é a véspera lá.
    expect(mensagemManual("REMINDER_2H", { ...madrugada, conferidoEm: "2026-12-16T01:30:00.000Z" })).toBe(
      "Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é amanhã, 16/12/2026, às 00:30.",
    );
    // Reaberto depois da meia-noite local: passa a ser "hoje".
    expect(mensagemManual("REMINDER_2H", { ...madrugada, conferidoEm: "2026-12-16T03:01:00.000Z" })).toBe(
      "Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é hoje, às 00:30.",
    );
    // O fuso é o do estabelecimento, não UTC: 23:00 de 15/12 em Manaus já é 16/12 em UTC.
    const manaus = { ...dados, timezone: "America/Manaus", inicio: "2026-12-16T05:00:00.000Z" }; // 01:00 de 16/12 lá
    expect(mensagemManual("REMINDER_2H", { ...manaus, conferidoEm: "2026-12-16T03:00:00.000Z" })).toBe(
      "Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é amanhã, 16/12/2026, às 01:00.",
    );
    // Lembrete da véspera conferido no próprio dia (não acontece pelos prazos): nunca diz "amanhã".
    expect(mensagemManual("REMINDER_DAY_BEFORE", dados)).toBe(
      "Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é hoje, às 10:00.",
    );
    // Mais longe que amanhã: só a data.
    expect(mensagemManual("REMINDER_DAY_BEFORE", { ...dados, conferidoEm: "2026-12-12T12:00:00.000Z" })).toBe(
      "Olá, Bia! Lembrete: seu agendamento com Barbearia Teste é no dia 15/12/2026, às 10:00.",
    );
  });

  it("nunca usa no/na/do/da/pelo/pela antes do estabelecimento", () => {
    for (const tipo of ["CONFIRMATION", "REMINDER_DAY_BEFORE", "REMINDER_2H"] as const) {
      expect(mensagemManual(tipo, dados)).not.toMatch(/\b(no|na|do|da|pelo|pela) Barbearia/);
    }
  });

  it("sem nome ou estabelecimento continua legível; fuso inválido não gera texto", () => {
    expect(mensagemManual("REMINDER_2H", { ...dados, nomeCliente: " ", estabelecimento: "" })).toBe(
      "Olá! Lembrete: seu agendamento é hoje, às 10:00.",
    );
    expect(mensagemManual("REMINDER_2H", { ...dados, timezone: "Nada/Nada" })).toBeNull();
  });
});

describe("horaNoFuso", () => {
  it("hora local do estabelecimento em 24 h", () => {
    expect(horaNoFuso("2026-12-15T02:05:00.000Z", "America/Sao_Paulo")).toBe("23:05");
    expect(horaNoFuso("2026-12-15T02:05:00.000Z", "Nada/Nada")).toBeNull();
  });
});
