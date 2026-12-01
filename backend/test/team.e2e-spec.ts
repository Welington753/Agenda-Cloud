// "Equipe e acessos" e agenda do funcionário pela camada HTTP: identidade só
// do guard, corpo forjado recusado antes do serviço, rotas sem cache. As
// regras (vínculo, vaga, profissional) são provadas contra PostgreSQL em
// team-access-postgres.db-e2e-spec.ts.
import { Test } from '@nestjs/testing';
import { ConflictException, UnauthorizedException, type INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { PlatformSecondFactorGuard } from '../src/second-factor/second-factor.guard.js';
import { TeamService } from '../src/team/team.service.js';
import { MyAgendaService } from '../src/team/my-agenda.service.js';
import { InvitesService } from '../src/accounts/invites.service.js';
import { EstablishmentAdminService } from '../src/platform/establishment-admin.service.js';
import { StaffAccountsService } from '../src/team/staff-accounts.service.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';

const CHAVE = 'chave-de-formulario-0001';
const INSTANTE = '2026-10-27T13:00:00.000Z';

describe('equipe e agenda do funcionário — HTTP', () => {
  let app: INestApplication;
  const guard = { canActivate: vi.fn() };
  const team = { overview: vi.fn(), suspend: vi.fn(), reactivate: vi.fn(), remove: vi.fn(), setPermissions: vi.fn(), changeAccess: vi.fn() };
  const agenda = { day: vi.fn(), changeOwnStatus: vi.fn() };
  const invites = { inviteStaff: vi.fn(), resendStaff: vi.fn(), revokeStaff: vi.fn() };
  const establishments = { update: vi.fn(), suspend: vi.fn(), archive: vi.fn(), reactivate: vi.fn(), changePlan: vi.fn() };
  const staffAccounts = { create: vi.fn(), resetTemporaryPassword: vi.fn(), setPassword: vi.fn() };
  const individual = { create: vi.fn(), update: vi.fn(), convert: vi.fn() };

  beforeEach(async () => {
    vi.resetAllMocks();
    guard.canActivate.mockImplementation((context) => {
      context.switchToHttp().getRequest().auth = { userId: 'proven_user', sessionId: 'proven_session' };
      return true;
    });
    for (const fn of [...Object.values(team), ...Object.values(agenda), ...Object.values(invites), ...Object.values(establishments), ...Object.values(staffAccounts), ...Object.values(individual)]) {
      fn.mockResolvedValue({ ok: true });
    }
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue({ isInitialized: false })
      .overrideProvider(TeamService)
      .useValue(team)
      .overrideProvider(MyAgendaService)
      .useValue(agenda)
      .overrideProvider(InvitesService)
      .useValue(invites)
      .overrideProvider(EstablishmentAdminService)
      .useValue(establishments)
      .overrideProvider(StaffAccountsService)
      .useValue(staffAccounts)
      .overrideProvider(IndividualAccessService)
      .useValue(individual)
      .overrideGuard(SessionGuard)
      .useValue(guard)
      // Guard do segundo fator: coberto em test/second-factor.e2e-spec.ts.
      .overrideGuard(PlatformSecondFactorGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    await app.init();
  });
  afterEach(async () => {
    await app.close();
  });

  it('sem sessão nada chega aos serviços', async () => {
    guard.canActivate.mockImplementation(() => {
      throw new UnauthorizedException();
    });
    await request(app.getHttpServer()).get('/tenants/t1/team').expect(401);
    await request(app.getHttpServer()).get('/tenants/t1/my-agenda?date=2026-10-27').expect(401);
    await request(app.getHttpServer())
      .post('/tenants/t1/my-agenda/a1/start')
      .send({ expectedStartAt: INSTANTE })
      .expect(401);
    expect(team.overview).not.toHaveBeenCalled();
    expect(agenda.day).not.toHaveBeenCalled();
    expect(agenda.changeOwnStatus).not.toHaveBeenCalled();
  });

  it('identidade vem do guard; resposta sem cache', async () => {
    await request(app.getHttpServer()).get('/tenants/t1/team').expect(200).expect('Cache-Control', 'private, no-store');
    expect(team.overview).toHaveBeenCalledWith('proven_user', 't1');
    await request(app.getHttpServer())
      .get('/tenants/t1/my-agenda?date=2026-10-27')
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(agenda.day).toHaveBeenCalledWith('proven_user', 't1', { date: '2026-10-27' });
  });

  it('a agenda do funcionário não aceita profissional, estabelecimento ou usuário pela query', async () => {
    for (const query of [
      'date=2026-10-27&professionalId=p2',
      'date=2026-10-27&tenantId=t2',
      'date=2026-10-27&userId=u2',
      'date=2026-02-30',
      '',
    ]) {
      await request(app.getHttpServer()).get(`/tenants/t1/my-agenda?${query}`).expect(400);
    }
    expect(agenda.day).not.toHaveBeenCalled();
  });

  it('ações do funcionário: só o instante esperado no corpo, e só três ações', async () => {
    for (const corpo of [
      { expectedStartAt: INSTANTE, professionalId: 'p2' },
      { expectedStartAt: INSTANTE, status: 'COMPLETED' },
      { expectedStartAt: INSTANTE, tenantId: 't2' },
      {},
    ]) {
      await request(app.getHttpServer()).post('/tenants/t1/my-agenda/a1/complete').send(corpo).expect(400);
    }
    for (const acao of ['confirm', 'cancel', 'reschedule']) {
      await request(app.getHttpServer())
        .post(`/tenants/t1/my-agenda/a1/${acao}`)
        .send({ expectedStartAt: INSTANTE })
        .expect(404);
    }
    expect(agenda.changeOwnStatus).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/tenants/t1/my-agenda/a1/no-show')
      .send({ expectedStartAt: INSTANTE })
      .expect(200);
    expect(agenda.changeOwnStatus).toHaveBeenCalledWith('proven_user', 't1', 'a1', 'no-show', {
      expectedStartAt: INSTANTE,
    });
  });

  it('convite de funcionário: nunca papel, senha, plataforma ou outro estabelecimento no corpo', async () => {
    const base = { requestKey: CHAVE, professionalId: 'p1', name: 'Pessoa da Equipe', email: 'pessoa@example.test' };
    for (const extra of [
      { role: 'DONO' },
      { platformRole: 'MASTER_OWNER' },
      { password: 'senha-escolhida-pelo-dono' },
      { tenantId: 't2' },
      { permissions: ['ATENDIMENTO_PROPRIO_INICIAR'] },
    ]) {
      await request(app.getHttpServer())
        .post('/tenants/t1/team/invites')
        .send({ ...base, ...extra })
        .expect(400);
    }
    expect(invites.inviteStaff).not.toHaveBeenCalled();
    await request(app.getHttpServer()).post('/tenants/t1/team/invites').send(base).expect(200);
    expect(invites.inviteStaff).toHaveBeenCalledWith('proven_user', 't1', base);
  });

  it('criar acesso: perfil, login (inclusive com @), profissional opcional só no gerente; nada forjado', async () => {
    const base = { requestKey: CHAVE, name: 'Pessoa Fictícia', permissions: [] };
    for (const corpo of [
      // Profissional sem profissional ligado.
      { ...base, username: 'maria@salao' },
      { ...base, role: 'DONO', username: 'dono2', professionalId: 'p1' },
      { ...base, role: 'GERENTE', username: 'sem-dominio@' },
      { ...base, role: 'GERENTE', username: 'g1', tenantId: 't2' },
      { ...base, role: 'GERENTE', username: 'g1', userId: 'outra_conta' },
      { ...base, role: 'GERENTE', username: 'g1', email: 'g1@exemplo.test' },
      { ...base, role: 'GERENTE', username: 'g1', permissions: ['EQUIPE_GERENCIAR'] },
    ]) {
      await request(app.getHttpServer()).post('/tenants/t1/team/staff-accounts').send(corpo).expect(400);
    }
    expect(staffAccounts.create).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/tenants/t1/team/staff-accounts')
      .send({ ...base, role: 'GERENTE', username: ' Maria@Salao ' })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(staffAccounts.create).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', {
      ...base,
      role: 'GERENTE',
      username: 'maria@salao',
    });
    // Corpo da tela anterior: sem `role`, vira PROFISSIONAL.
    await request(app.getHttpServer())
      .post('/tenants/t1/team/staff-accounts')
      .send({ ...base, username: 'bia.salao', professionalId: 'p1' })
      .expect(200);
    expect(staffAccounts.create).toHaveBeenLastCalledWith('proven_user', 'proven_session', 't1', {
      ...base,
      role: 'PROFISSIONAL',
      username: 'bia.salao',
      professionalId: 'p1',
    });
  });

  it('senha escolhida pelo dono: mesma política das outras senhas, e nunca ecoada no erro', async () => {
    const base = { requestKey: CHAVE, role: 'GERENTE', name: 'Pessoa Fictícia', username: 'senha@salao', permissions: [] };
    for (const password of ['curta-123', '', 'x'.repeat(129), 12345678901, null, false, {}]) {
      const recusa = await request(app.getHttpServer())
        .post('/tenants/t1/team/staff-accounts')
        .send({ ...base, password })
        .expect(400);
      expect(JSON.stringify(recusa.body)).not.toContain('curta-123');
    }
    expect(staffAccounts.create).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/tenants/t1/team/staff-accounts')
      .send({ ...base, password: 'escolhida-pelo-dono-1' })
      .expect(200);
    expect(staffAccounts.create).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', {
      ...base,
      password: 'escolhida-pelo-dono-1',
    });
  });

  it('compatibilidade: só o campo de senha AUSENTE chega ao serviço sem senha (corpo da tela anterior)', async () => {
    const base = { requestKey: CHAVE, role: 'GERENTE', name: 'Pessoa Fictícia', username: 'antiga@salao', permissions: [] };
    await request(app.getHttpServer()).post('/tenants/t1/team/staff-accounts').send(base).expect(200);
    const [, , , dto] = staffAccounts.create.mock.calls[0];
    expect(dto).not.toHaveProperty('password');
  });

  it('editar acesso: perfil, profissional e o conjunto confirmado; nada forjado no corpo', async () => {
    const valido = {
      expected: { role: 'PROFISSIONAL', professionalId: 'p1', granted: ['ATENDIMENTO_PROPRIO_INICIAR'] },
      role: 'GERENTE',
      professionalId: null,
      granted: ['AGENDA_VISUALIZAR'],
    };
    for (const corpo of [
      {},
      { ...valido, expected: undefined },
      { ...valido, role: 'DONO' },
      { ...valido, role: 'PROFISSIONAL', professionalId: null },
      { ...valido, granted: ['EQUIPE_GERENCIAR'] },
      { ...valido, userId: 'outra_conta' },
      { ...valido, tenantId: 't2' },
      { ...valido, password: 'senha-forjada-1' },
      { ...valido, platformRole: 'MASTER_OWNER' },
      { ...valido, expected: { ...valido.expected, status: 'ACTIVE' } },
    ]) {
      await request(app.getHttpServer()).put('/tenants/t1/team/members/m1/access').send(corpo).expect(400);
    }
    expect(team.changeAccess).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .put('/tenants/t1/team/members/m1/access')
      .send(valido)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(team.changeAccess).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1', valido);
  });

  it('permissões individuais: criar, editar e converter só com o corpo estrito; nunca papel, modelo ou estabelecimento', async () => {
    const criar = {
      requestKey: CHAVE,
      name: 'Ana Fictícia',
      username: 'ana@salao',
      password: 'senha-ficticia-forte-1',
      jobTitle: 'Recepcionista',
      professionalId: null,
      granted: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER'],
    };
    for (const corpo of [
      {},
      { ...criar, password: undefined },
      { ...criar, role: 'GERENTE' },
      { ...criar, accessModel: 'INDIVIDUAL' },
      { ...criar, granted: ['ESTOQUE_GERENCIAR'] },
      // Etapa 4: só as quatro ações aceitam "somente com autorização" (o
      // limite de recusas da criação é 10 por janela: um caso só aqui).
      { ...criar, approval: ['VENDAS_REGISTRAR'] },
      { ...criar, granted: ['EQUIPE_GERENCIAR'] },
      { ...criar, granted: ['VENDAS_REGISTRAR', 'VENDAS_REGISTRAR'] },
      { ...criar, tenantId: 't2' },
    ]) {
      await request(app.getHttpServer()).post('/tenants/t1/team/individual-accounts').send(corpo).expect(400);
    }
    expect(individual.create).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/tenants/t1/team/individual-accounts')
      .send(criar)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(individual.create).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', criar);

    const versao = 'a'.repeat(24);
    const editar = { expectedVersion: versao, jobTitle: 'Caixa', professionalId: null, granted: ['VENDAS_REGISTRAR'] };
    for (const corpo of [
      { ...editar, expectedVersion: 'antiga' },
      { ...editar, expectedVersion: undefined },
      { ...editar, role: 'RECEPCIONISTA' },
      { ...editar, accessModel: 'LEGADO' },
      { ...editar, granted: ['APPROVAL'] },
      { ...editar, approval: ['ESTOQUE_MOVIMENTAR'] },
      { ...editar, approval: ['VENDAS_CANCELAR', 'VENDAS_CANCELAR'] },
      { ...editar, approval: 'VENDAS_CANCELAR' },
    ]) {
      await request(app.getHttpServer()).put('/tenants/t1/team/members/m1/individual-access').send(corpo).expect(400);
    }
    expect(individual.update).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .put('/tenants/t1/team/members/m1/individual-access')
      .send(editar)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(individual.update).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1', editar);

    const converter = { expectedVersion: versao, jobTitle: null, granted: ['VENDAS_REGISTRAR'], confirmConversion: true };
    for (const corpo of [
      { ...converter, confirmConversion: undefined },
      { ...converter, confirmConversion: false },
      { ...converter, professionalId: 'p1' },
      { ...converter, role: 'GERENTE' },
      // A conversão nunca grava "somente com autorização": parte do acesso de hoje.
      { ...converter, approval: ['VENDAS_CANCELAR'] },
    ]) {
      await request(app.getHttpServer()).post('/tenants/t1/team/members/m1/individual-conversion').send(corpo).expect(400);
    }
    expect(individual.convert).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/tenants/t1/team/members/m1/individual-conversion')
      .send(converter)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(individual.convert).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1', converter);
  });

  it('definir nova senha: só a senha no corpo, com a política; a identidade vem da sessão', async () => {
    for (const corpo of [
      {},
      { password: 'curta' },
      { password: 'nova-senha-do-dono-1', mustChangePassword: true },
      { password: 'nova-senha-do-dono-1', userId: 'outra_conta' },
      { password: 'nova-senha-do-dono-1', tenantId: 't2' },
    ]) {
      const recusa = await request(app.getHttpServer()).put('/tenants/t1/team/members/m1/password').send(corpo).expect(400);
      expect(JSON.stringify(recusa.body)).not.toContain('nova-senha-do-dono-1');
    }
    expect(staffAccounts.setPassword).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .put('/tenants/t1/team/members/m1/password')
      .send({ password: 'nova-senha-do-dono-1' })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(staffAccounts.setPassword).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1', 'nova-senha-do-dono-1');
  });

  it('recusas em série na criação de acesso e no convite param em 429; criações aceitas não contam', async () => {
    const corpo = { requestKey: CHAVE, role: 'GERENTE', name: 'Pessoa Fictícia', username: 'recepcao@salao', permissions: [] };
    for (let i = 0; i < 12; i++) {
      await request(app.getHttpServer()).post('/tenants/t1/team/staff-accounts').send(corpo).expect(200);
    }
    staffAccounts.create.mockRejectedValue(
      new ConflictException({ code: 'USUARIO_EM_USO', message: 'Este login já está em uso na plataforma. Escolha outro.' }),
    );
    for (let i = 0; i < 9; i++) {
      await request(app.getHttpServer()).post('/tenants/t1/team/staff-accounts').send(corpo).expect(409);
    }
    // O convite soma no mesmo limite (mesma sondagem por outro caminho).
    await request(app.getHttpServer()).post('/tenants/t1/team/invites').send({ email: 'x' }).expect(400);
    staffAccounts.create.mockClear();
    const bloqueada = await request(app.getHttpServer()).post('/tenants/t1/team/staff-accounts').send(corpo);
    expect(bloqueada.status).toBe(429);
    expect(staffAccounts.create).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/tenants/t1/team/invites')
      .send({ requestKey: CHAVE, professionalId: 'p1', name: 'Pessoa Fictícia', email: 'pessoa@example.test' })
      .expect(429);
    expect(invites.inviteStaff).not.toHaveBeenCalled();
    // As outras rotas da equipe não entram no limite.
    await request(app.getHttpServer()).get('/tenants/t1/team').expect(200);
  });

  it('permissões: só as do catálogo da equipe, sem duplicar (quem recebe o quê é do serviço)', async () => {
    for (const granted of [
      ['EQUIPE_GERENCIAR'],
      ['CONFIGURACOES_GERENCIAR'],
      ['ATENDIMENTO_PROPRIO_INICIAR', 'ATENDIMENTO_PROPRIO_INICIAR'],
      ['DONO'],
    ]) {
      await request(app.getHttpServer())
        .put('/tenants/t1/team/members/m1/permissions')
        .send({ expectedGranted: [], granted })
        .expect(400);
    }
    expect(team.setPermissions).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .put('/tenants/t1/team/members/m1/permissions')
      .send({ expectedGranted: [], granted: ['ATENDIMENTO_PROPRIO_CONCLUIR'] })
      .expect(200);
    expect(team.setPermissions).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1', {
      expectedGranted: [],
      granted: ['ATENDIMENTO_PROPRIO_CONCLUIR'],
    });
  });

  it('suspender, reativar e remover levam a sessão para a reautenticação', async () => {
    await request(app.getHttpServer()).post('/tenants/t1/team/members/m1/suspend').expect(200);
    await request(app.getHttpServer()).post('/tenants/t1/team/members/m1/reactivate').expect(200);
    await request(app.getHttpServer()).delete('/tenants/t1/team/members/m1').expect(204);
    expect(team.suspend).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1');
    expect(team.reactivate).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1');
    expect(team.remove).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', 'm1');
  });

  it('ciclo do estabelecimento: arquivar exige motivo e confirmação; plano só com id', async () => {
    await request(app.getHttpServer())
      .post('/platform/establishments/t1/archive')
      .send({ expectedUpdatedAt: INSTANTE, reason: 'Encerrou as atividades' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/platform/establishments/t1/suspend')
      .send({ expectedUpdatedAt: INSTANTE })
      .expect(400);
    await request(app.getHttpServer())
      .put('/platform/establishments/t1/plan')
      .send({ expectedUpdatedAt: INSTANTE, planId: 'plan_pro', maxProfessionals: 99 })
      .expect(400);
    expect(establishments.archive).not.toHaveBeenCalled();
    expect(establishments.changePlan).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/platform/establishments/t1/archive')
      .send({ expectedUpdatedAt: INSTANTE, reason: 'Encerrou as atividades', confirmSlug: 'estudio' })
      .expect(200);
    expect(establishments.archive).toHaveBeenCalledWith('proven_user', 'proven_session', 't1', {
      expectedUpdatedAt: INSTANTE,
      reason: 'Encerrou as atividades',
      confirmSlug: 'estudio',
    });
  });
});
