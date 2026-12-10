import { describe, expect, it } from "vitest";
import { acimaDoLimite, ehMinhaAgenda, ehVisaoDaEquipe, perguntaDaAcao, textoDasVagas } from "./contratos";

const atendimento = {
  id: "a1",
  startAt: "2026-10-27T13:00:00.000Z",
  localDate: "2026-10-27",
  localStart: "10:00",
  localServiceEnd: "11:00",
  durationMinutes: 60,
  status: "CONFIRMED",
  service: { name: "Corte" },
  consumer: { name: "Maria" },
  actions: ["start"],
};

const agenda = {
  professional: { id: "p1", name: "Ana" },
  timezone: "America/Sao_Paulo",
  date: "2026-10-27",
  permissions: { start: true, complete: false, "no-show": false },
  appointments: [atendimento],
  complete: true,
};

const visao = {
  tenant: { id: "t1", name: "Estúdio" },
  plan: { name: "Essencial", maxProfessionals: 3 },
  seats: { limit: 3, activeAccesses: 1, pendingInvites: 1, suspendedAccesses: 0, used: 2, available: 1 },
  professionals: { active: 3, limit: 3 },
  grantablePermissions: [],
  permissionLabels: [],
  maxInviteSends: 5,
  members: [
    {
      professional: { id: "p1", name: "Ana", active: true, futureAppointments: 0 },
      access: null,
      invite: null,
      situation: "NO_ACCESS",
    },
  ],
};

describe("contratos da equipe", () => {
  it("aceita a agenda do funcionário e recusa forma inesperada", () => {
    expect(ehMinhaAgenda(agenda)).toBe(true);
    expect(ehMinhaAgenda({ ...agenda, permissions: { start: true } })).toBe(false);
    expect(ehMinhaAgenda({ ...agenda, appointments: [{ ...atendimento, actions: ["cancel"] }] })).toBe(false);
    expect(ehMinhaAgenda({ ...agenda, appointments: [{ ...atendimento, consumer: null }] })).toBe(false);
  });

  it("aceita a visão da equipe e recusa vagas faltando ou situação desconhecida", () => {
    expect(ehVisaoDaEquipe(visao)).toBe(true);
    expect(ehVisaoDaEquipe({ ...visao, seats: { ...visao.seats, available: undefined } })).toBe(false);
    expect(ehVisaoDaEquipe({ ...visao, members: [{ ...visao.members[0], situation: "OUTRA" }] })).toBe(false);
  });

  it("permissões individuais: aceita o catálogo e o acesso com modelo, cargo e versão; ausentes numa API anterior", () => {
    const itemDoCatalogo = {
      permission: "VENDAS_RECEBER",
      area: "VENDAS",
      areaLabel: "Vendas",
      label: "Receber as próprias vendas",
      detail: "Registra o recebimento.",
      requires: [],
      suggests: ["VENDAS_REGISTRAR"],
      needsProfessional: false,
      grantable: false,
      unavailableReason: "ADICIONAL",
    };
    const acesso = {
      membershipId: "m1",
      role: "GERENTE",
      status: "ACTIVE",
      statusChangedAt: null,
      isOwner: false,
      user: { id: "u1", name: "Ana", email: "ana", status: "ACTIVE" },
      grantedPermissions: [],
      accessModel: "INDIVIDUAL",
      jobTitle: "Caixa",
      accessVersion: "0123456789abcdef01234567",
      individualAccess: ["VENDAS_REGISTRAR"],
      professional: null,
      situation: "ACTIVE",
    };
    const nova = {
      ...visao,
      individualCatalog: [itemDoCatalogo],
      notYetAvailable: [{ key: "CAIXA", label: "Caixa", reason: "Ainda não existe." }],
      accesses: [acesso],
    };
    expect(ehVisaoDaEquipe(nova)).toBe(true);
    expect(ehVisaoDaEquipe({ ...nova, accesses: [{ ...acesso, jobTitle: null }] })).toBe(true);
    expect(ehVisaoDaEquipe({ ...nova, individualCatalog: [{ ...itemDoCatalogo, unavailableReason: "OUTRO" }] })).toBe(false);
    expect(ehVisaoDaEquipe({ ...nova, individualCatalog: [{ ...itemDoCatalogo, grantable: false, unavailableReason: "CAIXA_DESATIVADO" }] })).toBe(true);
    expect(ehVisaoDaEquipe({ ...nova, individualCatalog: [{ ...itemDoCatalogo, grantable: "sim" }] })).toBe(false);
    expect(ehVisaoDaEquipe({ ...nova, accesses: [{ ...acesso, accessModel: "OUTRO" }] })).toBe(false);
    expect(ehVisaoDaEquipe({ ...nova, notYetAvailable: [{ key: "CAIXA" }] })).toBe(false);
    // Modelos de acesso: opcionais (API anterior não manda), com forma conferida.
    const modelo = { key: "GERENTE", label: "Gerente", description: "Opera tudo.", granted: ["VENDAS_REGISTRAR"], approval: [], omitted: [] };
    expect(ehVisaoDaEquipe({ ...nova, accessTemplates: [modelo] })).toBe(true);
    expect(ehVisaoDaEquipe({ ...nova, accessTemplates: [{ ...modelo, approval: ["VENDAS_REGISTRAR"] }] })).toBe(false);
    expect(ehVisaoDaEquipe({ ...nova, accessTemplates: [{ ...modelo, omitted: [{ label: "Caixa" }] }] })).toBe(false);
    expect(ehVisaoDaEquipe({ ...nova, accessTemplates: "GERENTE" })).toBe(false);
  });

  it("textos com os números do servidor", () => {
    expect(textoDasVagas(visao.seats)).toBe("2 de 3 acessos utilizados (1 reservado por convite)");
    expect(textoDasVagas({ used: 3, limit: 5, pendingInvites: 0 })).toBe("3 de 5 acessos utilizados");
    expect(textoDasVagas({ used: 4, limit: 5, pendingInvites: 2 })).toBe("4 de 5 acessos utilizados (2 reservados por convite)");
    expect(textoDasVagas({ used: 0, limit: 1, pendingInvites: 0 })).toBe("0 de 1 acesso utilizado");
    expect(acimaDoLimite({ used: 3, limit: 2 })).toBe(true);
    expect(acimaDoLimite({ used: 2, limit: 2 })).toBe(false);
    expect(perguntaDaAcao("no-show", atendimento as never)).toContain("Não compareceu");
    expect(perguntaDaAcao("start", atendimento as never)).toBe("Iniciar o atendimento de Maria, 10:00?");
  });
});
