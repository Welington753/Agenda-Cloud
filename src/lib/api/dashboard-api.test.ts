import { describe, expect, it } from "vitest";
import { ehPainel } from "./dashboard-api";

const SITUACOES = { PENDING: 0, CONFIRMED: 1, IN_PROGRESS: 0, COMPLETED: 2, NO_SHOW: 0, CANCELED: 0 };
const BASE = { timezone: "America/Sao_Paulo", today: "2026-12-07", generatedAt: "2026-12-07T12:00:00.000Z", period: { from: "2026-12-01", to: "2026-12-31" } };
const HOJE = { expectedClients: 2, appointmentsByStatus: SITUACOES };
const PERIODO = { servedClients: 2, appointmentsByStatus: SITUACOES, appointmentsTotal: 3 };
const FINANCEIRO = { receivedCents: 5000, refundedCents: 0, netCents: 5000, paidAppointments: 1, paidTotalCents: 5000, averageTicketCents: 5000 };
const PLANO = { name: "Equipe", maxProfessionals: null, activeProfessionals: 2, staffSeats: { used: 1, pending: 0, available: 4, limit: 5 } };
const DONO = { ...BASE, todaySummary: HOJE, periodSummary: PERIODO, pendingRequests: 0, upcoming: [], finance: FINANCEIRO, indicators: { contracted: true, addonName: null }, plan: PLANO };
const SEM_NADA = { ...BASE, todaySummary: null, periodSummary: null, pendingRequests: null, upcoming: null, finance: null, indicators: null, plan: null };

describe("ehPainel", () => {
  it("dono: inteiro, com ou sem o adicional dos indicadores, e numa API anterior (sem indicators)", () => {
    expect(ehPainel(DONO)).toBe(true);
    expect(ehPainel({ ...DONO, periodSummary: null, finance: null, indicators: { contracted: false } })).toBe(true);
    expect(ehPainel({ ...DONO, indicators: undefined })).toBe(true);
  });

  it("dono: nenhuma parte pode faltar", () => {
    for (const parte of ["todaySummary", "periodSummary", "pendingRequests", "upcoming", "finance", "indicators"]) {
      expect(ehPainel({ ...DONO, [parte]: null }), parte).toBe(false);
    }
    expect(ehPainel({ ...DONO, indicators: { contracted: false } })).toBe(false);
  });

  it("quem foi liberado: cada parte inteira ou null", () => {
    expect(ehPainel(SEM_NADA)).toBe(true);
    expect(ehPainel({ ...SEM_NADA, pendingRequests: 3 })).toBe(true);
    expect(ehPainel({ ...SEM_NADA, todaySummary: HOJE, periodSummary: PERIODO, upcoming: [] })).toBe(true);
    expect(ehPainel({ ...DONO, plan: null, indicators: null })).toBe(true);
  });

  it("parte ausente ou pela metade recusa a resposta, nunca vira \"sem acesso\"", () => {
    for (const parte of ["todaySummary", "periodSummary", "pendingRequests", "upcoming", "finance", "indicators", "plan"]) {
      const falta: Record<string, unknown> = { ...SEM_NADA };
      delete falta[parte];
      expect(ehPainel(falta), parte).toBe(false);
    }
    expect(ehPainel({ ...SEM_NADA, finance: { receivedCents: 5000 } })).toBe(false);
    expect(ehPainel({ ...SEM_NADA, todaySummary: { expectedClients: 1 } })).toBe(false);
  });
});
