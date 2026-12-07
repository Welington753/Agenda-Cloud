import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { accessSubject, legacySubject } from '../common/access-evaluation.js';
import { canViewDashboard, dashboardScope } from './dashboard-access.js';

const { DONO, GERENTE, PROFISSIONAL, RECEPCIONISTA } = EstablishmentRole;
const g = (...p: string[]) => p.map((permission) => ({ permission: permission as Permission, mode: PermissionMode.GRANTED }));
const n = (...p: string[]) => p.map((permission) => ({ permission: permission as Permission, mode: PermissionMode.DENIED }));
const individual = accessSubject(GERENTE, 'INDIVIDUAL');
const RECURSOS = new Set(['AGENDA', 'PAGAMENTOS', 'RELATORIOS', 'EQUIPE']);
const NADA = { agenda: false, requests: false, payments: false, plan: false };

const AGENDA = ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'];
const RECEBIMENTOS = [...AGENDA, 'RECEBIMENTOS_VISUALIZAR'];

describe('canViewDashboard', () => {
  it('dono: a política de ver a agenda, como antes; o DENIED do próprio código não muda nada', () => {
    for (const dono of [legacySubject(DONO), accessSubject(DONO, 'INDIVIDUAL')]) {
      expect(canViewDashboard(dono)).toBe(true);
      expect(canViewDashboard(dono, n('AGENDA_VISUALIZAR'))).toBe(false);
      expect(canViewDashboard(dono, n('DASHBOARD_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'))).toBe(true);
    }
  });

  it('LEGADO: ninguém além do dono, nem com a linha gravada', () => {
    for (const role of [GERENTE, PROFISSIONAL, RECEPCIONISTA]) {
      expect(canViewDashboard(legacySubject(role), g('DASHBOARD_VISUALIZAR', ...RECEBIMENTOS))).toBe(false);
    }
  });

  it('INDIVIDUAL: só a concessão própria; nenhuma outra área a traz', () => {
    expect(canViewDashboard(individual, g('DASHBOARD_VISUALIZAR'))).toBe(true);
    expect(canViewDashboard(individual, g(...RECEBIMENTOS, 'SOLICITACOES_VISUALIZAR', 'COMISSOES_VISUALIZAR'))).toBe(false);
    expect(canViewDashboard(individual, [...g('DASHBOARD_VISUALIZAR'), ...n('DASHBOARD_VISUALIZAR')])).toBe(false);
    expect(canViewDashboard(individual, [{ permission: 'DASHBOARD_VISUALIZAR' as Permission, mode: 'APPROVAL' as PermissionMode }])).toBe(false);
  });
});

describe('dashboardScope', () => {
  const alcance = (...p: string[]) => dashboardScope(individual, g('DASHBOARD_VISUALIZAR', ...p), RECURSOS);

  it('dono: tudo, sem recorte por recurso (como antes da delegação)', () => {
    expect(dashboardScope(legacySubject(DONO), [], new Set())).toEqual({ agenda: true, requests: true, payments: true, plan: true });
  });

  it('cada parte só com a consulta dela, com as dependências', () => {
    expect(alcance()).toEqual(NADA);
    expect(alcance(...AGENDA)).toEqual({ ...NADA, agenda: true });
    expect(alcance('SOLICITACOES_VISUALIZAR')).toEqual({ ...NADA, requests: true });
    expect(alcance(...RECEBIMENTOS)).toEqual({ ...NADA, agenda: true, payments: true });
    expect(alcance(...RECEBIMENTOS, 'SOLICITACOES_VISUALIZAR')).toEqual({ agenda: true, requests: true, payments: true, plan: false });
    // Concessão sem a dependência não vale; a própria agenda não é a de todos.
    expect(alcance('AGENDA_VISUALIZAR')).toEqual(NADA);
    expect(alcance('RECEBIMENTOS_VISUALIZAR')).toEqual(NADA);
    expect(alcance('ATENDIMENTO_PROPRIO_VER', 'COMISSOES_PROPRIAS_VISUALIZAR')).toEqual(NADA);
  });

  it('plano e vagas: nenhuma permissão libera', () => {
    const todas = ['EQUIPE_GERENCIAR', 'EQUIPE_VISUALIZAR', 'CONFIGURACOES_GERENCIAR', 'RELATORIOS_VISUALIZAR', 'PROFISSIONAIS_GERENCIAR'];
    expect(alcance(...RECEBIMENTOS, ...todas).plan).toBe(false);
  });

  it('recurso fora do plano: a parte some, como na tela de origem', () => {
    const tudo = g('DASHBOARD_VISUALIZAR', ...RECEBIMENTOS, 'SOLICITACOES_VISUALIZAR');
    expect(dashboardScope(individual, tudo, new Set(['AGENDA']))).toEqual({ ...NADA, agenda: true, requests: true });
    expect(dashboardScope(individual, tudo, new Set(['PAGAMENTOS']))).toEqual({ ...NADA, payments: true });
  });
});
