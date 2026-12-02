// E2E HTTP do caixa dentro do AppModule real (rota registrada, DI, guard, pipe
// e mapeamento de erro para status), com `DataSource`, os serviços do caixa e
// o `SessionGuard` substituídos. As regras, travas e gatilhos, contra
// PostgreSQL real: test/caixa-postgres.db-e2e-spec.ts.
import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, INestApplication, NotFoundException } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { DataSource } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { CashService } from '../src/cash/cash.service.js';
import { CashActivationService } from '../src/cash/cash-activation.service.js';

const FAKE_DATA_SOURCE = { isInitialized: false, destroy: async () => {} } as unknown as DataSource;
const CHAVE = 'chave_de_teste_0001';

describe('rotas do caixa (e2e)', () => {
  let app: INestApplication<App>;
  const caixa = { current: vi.fn(), open: vi.fn(), movement: vi.fn(), closingPreview: vi.fn(), closeOwn: vi.fn(), closeByOwner: vi.fn(), list: vi.fn(), detail: vi.fn() };
  const ativacao = { status: vi.fn(), preview: vi.fn(), activate: vi.fn(), deactivate: vi.fn() };

  beforeEach(async () => {
    for (const grupo of [caixa, ativacao]) for (const fn of Object.values(grupo)) fn.mockReset().mockResolvedValue({ ok: true });
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(FAKE_DATA_SOURCE)
      .overrideProvider(CashService)
      .useValue(caixa)
      .overrideProvider(CashActivationService)
      .useValue(ativacao)
      .overrideGuard(SessionGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => Record<string, unknown> } }) => {
          context.switchToHttp().getRequest().auth = { userId: 'user_1', sessionId: 'session_1' };
          return true;
        },
      })
      .compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const servidor = () => request(app.getHttpServer());

  it('Meu caixa e a conferência: rotas fixas antes de :sessionId, sem cache', async () => {
    const r = await servidor().get('/tenants/t1/cash-sessions/current').expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(caixa.current).toHaveBeenCalledWith('user_1', 't1');
    const c = await servidor().get('/tenants/t1/cash-sessions/current/closing').expect(200);
    expect(c.headers['cache-control']).toBe('private, no-store');
    expect(caixa.closingPreview).toHaveBeenCalledWith('user_1', 't1');
    expect(caixa.detail).not.toHaveBeenCalled();
  });

  it('abrir: valor inicial opcional (vazio é zero), corpo estrito, centavos inteiros', async () => {
    await servidor().post('/tenants/t1/cash-sessions').send({ requestKey: CHAVE }).expect(200);
    expect(caixa.open).toHaveBeenLastCalledWith('user_1', 't1', { requestKey: CHAVE, openingCents: 0 });
    await servidor().post('/tenants/t1/cash-sessions').send({ requestKey: CHAVE, openingCents: 10000 }).expect(200);
    expect(caixa.open).toHaveBeenLastCalledWith('user_1', 't1', { requestKey: CHAVE, openingCents: 10000 });
    for (const corpo of [
      { requestKey: CHAVE, openingCents: 10.5 },
      { requestKey: CHAVE, openingCents: -1 },
      { requestKey: CHAVE, membershipId: 'outra_pessoa' },
      { openingCents: 100 },
    ]) {
      await servidor().post('/tenants/t1/cash-sessions').send(corpo).expect(400);
    }
    expect(caixa.open).toHaveBeenCalledTimes(2);
    caixa.open.mockRejectedValueOnce(new ConflictException({ code: 'CAIXA_JA_ABERTO', message: 'Você já tem um caixa aberto.' }));
    const r = await servidor().post('/tenants/t1/cash-sessions').send({ requestKey: CHAVE }).expect(409);
    expect(r.body.code).toBe('CAIXA_JA_ABERTO');
  });

  it('entrada e sangria: valor positivo, observação normalizada, autorização só no formato certo', async () => {
    await servidor()
      .post('/tenants/t1/cash-sessions/current/movements')
      .send({ requestKey: CHAVE, kind: 'SANGRIA', amountCents: 5000, note: '  depósito   no cofre ' })
      .expect(200);
    expect(caixa.movement).toHaveBeenLastCalledWith('user_1', 't1', { requestKey: CHAVE, kind: 'SANGRIA', amountCents: 5000, note: 'depósito no cofre' });
    await servidor()
      .post('/tenants/t1/cash-sessions/current/movements')
      .send({ requestKey: CHAVE, kind: 'SANGRIA', amountCents: 5000, approval: { approverMembershipId: 'm2', password: 'senha-do-teste' } })
      .expect(200);
    for (const corpo of [
      { requestKey: CHAVE, kind: 'ENTRADA', amountCents: 0 },
      { requestKey: CHAVE, kind: 'RECEBIMENTO', amountCents: 100 },
      { requestKey: CHAVE, kind: 'ENTRADA', amountCents: 100, cashSessionId: 'outro_caixa' },
      { requestKey: CHAVE, kind: 'ENTRADA', amountCents: 100, method: 'PIX' },
    ]) {
      await servidor().post('/tenants/t1/cash-sessions/current/movements').send(corpo).expect(400);
    }
    expect(caixa.movement).toHaveBeenCalledTimes(2);
  });

  it('fechar: versão da conferência e valor contado; sem conferência sem valor; o dono encerra pelo :sessionId', async () => {
    await servidor().post('/tenants/t1/cash-sessions/current/close').send({ requestKey: CHAVE, expectedVersion: '3:abc', countedCents: 10900 }).expect(200);
    expect(caixa.closeOwn).toHaveBeenLastCalledWith('user_1', 't1', {
      requestKey: CHAVE,
      expectedVersion: '3:abc',
      countedCents: 10900,
      withoutCount: false,
      note: null,
    });
    await servidor().post('/tenants/t1/cash-sessions/current/close').send({ requestKey: CHAVE, expectedVersion: '3:abc' }).expect(400);
    await servidor()
      .post('/tenants/t1/cash-sessions/current/close')
      .send({ requestKey: CHAVE, expectedVersion: '3:abc', countedCents: 100, withoutCount: true })
      .expect(400);
    await servidor().post('/tenants/t1/cash-sessions/cs_1/close').send({ requestKey: CHAVE, expectedVersion: '0:-', withoutCount: true }).expect(200);
    expect(caixa.closeByOwner).toHaveBeenLastCalledWith('user_1', 't1', 'cs_1', expect.objectContaining({ withoutCount: true, countedCents: null }));
    caixa.closeOwn.mockRejectedValueOnce(new ConflictException({ code: 'CONFERENCIA_DESATUALIZADA', message: 'Confira de novo.' }));
    const r = await servidor().post('/tenants/t1/cash-sessions/current/close').send({ requestKey: CHAVE, expectedVersion: '3:abc', countedCents: 1 }).expect(409);
    expect(r.body.code).toBe('CONFERENCIA_DESATUALIZADA');
  });

  it('Caixas do dono: filtros validados; o detalhe de outra pessoa responde 404', async () => {
    await servidor().get('/tenants/t1/cash-sessions?status=CLOSED&from=2026-12-01&to=2026-12-02').expect(200);
    expect(caixa.list).toHaveBeenLastCalledWith('user_1', 't1', { status: 'CLOSED', from: '2026-12-01', to: '2026-12-02' });
    await servidor().get('/tenants/t1/cash-sessions?from=2026-12-02&to=2026-12-01').expect(400);
    await servidor().get('/tenants/t1/cash-sessions?status=QUALQUER').expect(400);
    await servidor().get('/tenants/t1/cash-sessions?v=1').expect(400);
    caixa.detail.mockRejectedValueOnce(new NotFoundException('Caixa não encontrado.'));
    await servidor().get('/tenants/t1/cash-sessions/cs_9').expect(404);
    expect(caixa.detail).toHaveBeenCalledWith('user_1', 't1', 'cs_9');
  });

  it('controle de caixa: estado, prévia, ativação com escolhas estritas e desativação', async () => {
    await servidor().get('/tenants/t1/cash-control').expect(200);
    await servidor().get('/tenants/t1/cash-control/activation-preview').expect(200);
    const escolhas = [
      { membershipId: 'm1', choice: 'CAIXA', close: true, entry: false, withdrawal: 'COM_AUTORIZACAO' },
      { membershipId: 'm2', choice: 'SEM_CAIXA' },
    ];
    await servidor().post('/tenants/t1/cash-control/activate').send({ requestKey: CHAVE, expectedVersion: 'v1', choices: escolhas }).expect(200);
    expect(ativacao.activate).toHaveBeenCalledWith('user_1', 'session_1', 't1', { requestKey: CHAVE, expectedVersion: 'v1', choices: escolhas });
    // Escolha incompleta (sem dizer fechar, entrada e sangria) não é presumida.
    await servidor()
      .post('/tenants/t1/cash-control/activate')
      .send({ requestKey: CHAVE, expectedVersion: 'v1', choices: [{ membershipId: 'm1', choice: 'CAIXA' }] })
      .expect(400);
    ativacao.activate.mockRejectedValueOnce(new ConflictException({ code: 'ATIVACAO_INDISPONIVEL', message: 'Ainda não liberada.' }));
    const r = await servidor().post('/tenants/t1/cash-control/activate').send({ requestKey: CHAVE, expectedVersion: 'v1', choices: [] }).expect(409);
    expect(r.body.code).toBe('ATIVACAO_INDISPONIVEL');
    await servidor().post('/tenants/t1/cash-control/deactivate').send({}).expect(200);
    expect(ativacao.deactivate).toHaveBeenCalledWith('user_1', 'session_1', 't1');
    await servidor().post('/tenants/t1/cash-control/deactivate').send({ force: true }).expect(400);
  });
});
