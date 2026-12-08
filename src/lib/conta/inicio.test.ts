import { describe, expect, it } from "vitest";
import { emLista, erroDoPeriodo, faltasDoPainel, mesDe, periodoDaEscolha, rotuloDoPeriodo } from "./inicio";

describe("período do Início", () => {
  it("Hoje e Este mês partem do hoje do estabelecimento", () => {
    const qualquer = { from: "", to: "" };
    expect(periodoDaEscolha("hoje", "2031-02-15", qualquer)).toEqual({ from: "2031-02-15", to: "2031-02-15" });
    expect(periodoDaEscolha("mes", "2031-02-15", qualquer)).toEqual({ from: "2031-02-01", to: "2031-02-28" });
    expect(mesDe("2032-02-10")).toEqual({ from: "2032-02-01", to: "2032-02-29" });
    expect(mesDe("2031-12-31")).toEqual({ from: "2031-12-01", to: "2031-12-31" });
  });

  it("personalizado: só datas reais, em ordem e com no máximo 366 dias", () => {
    expect(erroDoPeriodo({ from: "2031-01-01", to: "2031-01-31" })).toBeNull();
    expect(erroDoPeriodo({ from: "2031-02-30", to: "2031-03-01" })).toBe("Informe as duas datas.");
    expect(erroDoPeriodo({ from: "2031-03-02", to: "2031-03-01" })).toBe("A data final vem antes da inicial.");
    expect(erroDoPeriodo({ from: "2031-01-01", to: "2032-01-01" })).toBeNull();
    expect(erroDoPeriodo({ from: "2031-01-01", to: "2032-01-02" })).toBe("Escolha no máximo 366 dias.");
    expect(periodoDaEscolha("personalizado", "2031-01-01", { from: "x", to: "y" })).toBeNull();
  });

  it("o rótulo diz de quando é cada número", () => {
    expect(rotuloDoPeriodo({ from: "2031-08-15", to: "2031-08-15" })).toBe("15/08/2031");
    expect(rotuloDoPeriodo({ from: "2031-08-01", to: "2031-08-31" })).toBe("01/08/2031 a 31/08/2031");
  });
});

describe("o que dizer do que não veio", () => {
  const situacoes = { PENDING: 0, CONFIRMED: 0, IN_PROGRESS: 0, COMPLETED: 0, NO_SHOW: 0, CANCELED: 0 };
  const todaySummary = { expectedClients: 0, appointmentsByStatus: situacoes };
  const periodSummary = { servedClients: 0, appointmentsByStatus: situacoes, appointmentsTotal: 0 };
  const finance = { receivedCents: 0, refundedCents: 0, netCents: 0, paidAppointments: 0, paidTotalCents: 0, averageTicketCents: null };
  const plan = { name: "Equipe", maxProfessionals: null, activeProfessionals: 1, staffSeats: { used: 0, pending: 0, available: 5, limit: 5 } };
  const nada = { todaySummary: null, periodSummary: null, pendingRequests: null, finance: null, plan: null };

  it("dono: nunca há algo fora do acesso; só o adicional pode faltar", () => {
    const dono = { todaySummary, periodSummary, pendingRequests: 0, finance, plan };
    expect(faltasDoPainel(dono)).toEqual({ foraDoAcesso: [], semPeriodo: false });
    expect(faltasDoPainel({ ...dono, periodSummary: null, finance: null })).toEqual({ foraDoAcesso: [], semPeriodo: true });
  });

  it("quem foi liberado: cita cada consulta que falta; zero respondido não é falta", () => {
    expect(faltasDoPainel(nada).foraDoAcesso).toEqual(["atendimentos da agenda", "solicitações", "recebimentos"]);
    expect(faltasDoPainel({ ...nada, pendingRequests: 0 }).foraDoAcesso).toEqual(["atendimentos da agenda", "recebimentos"]);
    expect(faltasDoPainel({ ...nada, todaySummary, periodSummary }).foraDoAcesso).toEqual(["solicitações", "recebimentos"]);
    expect(faltasDoPainel({ ...nada, todaySummary, periodSummary, pendingRequests: 0, finance }).foraDoAcesso).toEqual([]);
  });

  it("sem os indicadores no estabelecimento, não culpa a permissão de recebimentos", () => {
    expect(faltasDoPainel({ ...nada, todaySummary, pendingRequests: 0 })).toEqual({ foraDoAcesso: [], semPeriodo: true });
  });

  it("junta os nomes em português", () => {
    expect(emLista(["a"])).toBe("a");
    expect(emLista(["a", "b"])).toBe("a e b");
    expect(emLista(["a", "b", "c"])).toBe("a, b e c");
  });
});
