// Rotas da gestão de contas pelo HTTP real do Nest, com os serviços
// substituídos: prova sessão obrigatória, identidade vinda do guard,
// validação estrita (campos forjados nunca chegam ao serviço) e o cookie só
// depois de um aceite bem-sucedido.
import { Test } from '@nestjs/testing';
import { ForbiddenException, GoneException, UnauthorizedException, type INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { PlatformSecondFactorGuard } from '../src/second-factor/second-factor.guard.js';
import { AccountsAdminService } from '../src/accounts/accounts-admin.service.js';
import { AccountsDirectoryService } from '../src/accounts/accounts-directory.service.js';
import { InvitesService } from '../src/accounts/invites.service.js';
import { PasswordResetsService } from '../src/accounts/password-resets.service.js';
import { PasswordResetRequests } from '../src/accounts/password-reset-requests.js';
import { PASSWORD_RESET_REQUEST_LIMIT } from '../src/accounts/account-rate-limit.js';

const TOKEN = 'a'.repeat(64);
const KEY = 'chave-do-formulario-0001';

describe('gestão de contas — HTTP', () => {
  let app: INestApplication;
  const guard = { canActivate: vi.fn() };
  const directory = {
    roles: vi.fn(),
    plans: vi.fn(),
    establishmentOptions: vi.fn(),
    listUsers: vi.fn(),
    userDetail: vi.fn(),
    establishmentMembers: vi.fn(),
    listInvites: vi.fn(),
    listAudit: vi.fn(),
    assertViewer: vi.fn(),
  };
  const admin = {
    updateUser: vi.fn(),
    block: vi.fn(),
    reactivate: vi.fn(),
    setPlatformAccess: vi.fn(),
    removeMembership: vi.fn(),
    setDeniedPermissions: vi.fn(),
    reauthenticate: vi.fn(),
  };
  const invites = {
    createEstablishment: vi.fn(),
    inviteMember: vi.fn(),
    invitePlatform: vi.fn(),
    findByRequestKey: vi.fn(),
    resend: vi.fn(),
    revoke: vi.fn(),
    preview: vi.fn(),
    accept: vi.fn(),
  };
  const resets = { request: vi.fn(), findByRequestKey: vi.fn(), preview: vi.fn(), complete: vi.fn() };
  const resetRequests = { enqueue: vi.fn() };

  beforeEach(async () => {
    vi.resetAllMocks();
    guard.canActivate.mockImplementation((context) => {
      context.switchToHttp().getRequest().auth = { userId: 'proven_user', sessionId: 'proven_session' };
      return true;
    });
    for (const fn of [...Object.values(directory), ...Object.values(admin), ...Object.values(invites), ...Object.values(resets), ...Object.values(resetRequests)]) {
      fn.mockResolvedValue({ ok: true });
    }
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue({ isInitialized: false })
      .overrideProvider(AccountsDirectoryService)
      .useValue(directory)
      .overrideProvider(AccountsAdminService)
      .useValue(admin)
      .overrideProvider(InvitesService)
      .useValue(invites)
      .overrideProvider(PasswordResetsService)
      .useValue(resets)
      .overrideProvider(PasswordResetRequests)
      .useValue(resetRequests)
      .overrideGuard(SessionGuard)
      .useValue(guard)
      // O guard do segundo fator lê o banco; aqui só o controller é testado.
      // A aplicação dele em toda rota /platform: test/second-factor.e2e-spec.ts.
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

  const server = () => app.getHttpServer();

  it('sem sessão, nenhuma rota da administração chega ao serviço', async () => {
    guard.canActivate.mockImplementation(() => {
      throw new UnauthorizedException();
    });
    await request(server()).get('/platform/users').expect(401);
    await request(server()).get('/platform/invites').expect(401);
    await request(server()).get('/platform/audit').expect(401);
    await request(server()).post('/platform/reauth').send({ password: 'senha-qualquer-1' }).expect(401);
    await request(server()).post('/platform/users/u1/block').send({ expectedUpdatedAt: new Date().toISOString() }).expect(401);
    expect(directory.listUsers).not.toHaveBeenCalled();
    expect(admin.block).not.toHaveBeenCalled();
  });

  it('identidade e sessão vêm do guard, nunca do corpo', async () => {
    const quando = new Date().toISOString();
    await request(server())
      .post('/platform/users/alvo/block')
      .send({ expectedUpdatedAt: quando })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(admin.block).toHaveBeenCalledWith('proven_user', 'proven_session', 'alvo', { expectedUpdatedAt: quando });
    await request(server()).post('/platform/users/alvo/block').send({ expectedUpdatedAt: quando, userId: 'outro' }).expect(400);
  });

  it('lista de contas: aba de estabelecimentos por padrão, aba desconhecida e filtro de papel recusados', async () => {
    await request(server()).get('/platform/users').expect(200).expect('Cache-Control', 'private, no-store');
    expect(directory.listUsers).toHaveBeenLastCalledWith('proven_user', { scope: 'ESTABLISHMENTS', page: 1, pageSize: 20 });
    await request(server()).get('/platform/users?scope=ADMINS&q=ana&status=SUSPENDED').expect(200);
    expect(directory.listUsers).toHaveBeenLastCalledWith('proven_user', {
      scope: 'ADMINS',
      q: 'ana',
      status: 'SUSPENDED',
      page: 1,
      pageSize: 20,
    });
    directory.listUsers.mockClear();
    await request(server()).get('/platform/users?scope=TODAS').expect(400);
    await request(server()).get('/platform/users?platformRole=MASTER_OWNER').expect(400);
    expect(directory.listUsers).not.toHaveBeenCalled();
    // A recusa do serviço (aba de administradores sem permissão) chega como 403.
    directory.listUsers.mockRejectedValueOnce(new ForbiddenException('sem permissão'));
    await request(server()).get('/platform/users?scope=ADMINS').expect(403);
  });

  it('recusa campos forjados, papéis sem efeito e permissões que não liberam nada', async () => {
    const base = { requestKey: KEY, name: 'Pessoa Teste', email: 'pessoa@example.test' };
    await request(server()).post('/platform/establishments/t1/invites').send({ ...base, role: 'GERENTE' }).expect(400);
    await request(server()).post('/platform/establishments/t1/invites').send({ ...base, role: 'DONO', platformRole: 'MASTER_OWNER' }).expect(400);
    await request(server()).post('/platform/establishments/t1/invites').send({ ...base, role: 'DONO', email: 'sem-arroba' }).expect(400);
    await request(server())
      .post('/platform/invites')
      .send({ ...base, platformRole: 'MASTER_ADMIN', permissions: ['SUPPORT_ACCESS'] })
      .expect(400);
    await request(server())
      .put('/platform/users/u1/platform-access')
      .send({ expectedUpdatedAt: new Date().toISOString(), role: 'MASTER_ADMIN', permissions: ['PLANS_MANAGE'] })
      .expect(400);
    await request(server())
      .put('/platform/memberships/m1/denied-permissions')
      .send({ expectedDenied: [], denied: ['DASHBOARD_VISUALIZAR'] })
      .expect(400);
    // Um código não aceito recusa a gravação inteira, inclusive o que é aceito.
    await request(server())
      .put('/platform/memberships/m1/denied-permissions')
      .send({ expectedDenied: [], denied: ['VENDAS_CANCELAR', 'VENDAS_ESPERA_OUTRAS'] })
      .expect(400);
    expect(invites.inviteMember).not.toHaveBeenCalled();
    expect(invites.invitePlatform).not.toHaveBeenCalled();
    expect(admin.setPlatformAccess).not.toHaveBeenCalled();
    expect(admin.setDeniedPermissions).not.toHaveBeenCalled();

    await request(server()).post('/platform/establishments/t1/invites').send({ ...base, role: 'DONO', email: ' Pessoa@Example.TEST ' }).expect(200);
    expect(invites.inviteMember).toHaveBeenCalledWith('proven_user', 't1', { ...base, role: 'DONO', email: 'pessoa@example.test' });
  });

  it('consulta de formulário perdido: 404 quando nada foi criado', async () => {
    invites.findByRequestKey.mockResolvedValue(null);
    resets.findByRequestKey.mockResolvedValue(null);
    await request(server()).get(`/platform/requests/${KEY}`).expect(404);
    invites.findByRequestKey.mockResolvedValue({ created: false, invite: { id: 'i1' } });
    const resposta = await request(server()).get(`/platform/requests/${KEY}`).expect(200);
    expect(resposta.body).toMatchObject({ kind: 'invite', created: false });
    // Só para quem ainda é proprietário: a consulta nem chega a procurar.
    directory.assertViewer.mockRejectedValueOnce(new ForbiddenException());
    invites.findByRequestKey.mockClear();
    await request(server()).get(`/platform/requests/${KEY}`).expect(403);
    expect(invites.findByRequestKey).not.toHaveBeenCalled();
  });

  it('aceite: token no corpo, cookie só depois do sucesso, nunca na falha', async () => {
    await request(server()).post('/invites/accept').send({ token: 'curto', password: 'senha-forte-123' }).expect(400);
    invites.accept.mockRejectedValue(new GoneException({ code: 'CONVITE_EXPIRED' }));
    const falha = await request(server()).post('/invites/accept').send({ token: TOKEN, password: 'senha-forte-123' }).expect(410);
    expect(falha.headers['set-cookie']).toBeUndefined();
    invites.accept.mockResolvedValue({ sessionToken: 'b'.repeat(64), userId: 'u1', destination: '/conta/visao-geral' });
    const ok = await request(server()).post('/invites/accept').send({ token: TOKEN, password: 'senha-forte-123' }).expect(200);
    expect(ok.body).toEqual({ destination: '/conta/visao-geral' });
    expect(String(ok.headers['set-cookie'])).toContain('session_token=');
    expect(JSON.stringify(ok.body)).not.toContain('b'.repeat(64));
  });

  it('redefinição: consulta não consome, conclusão sem sessão', async () => {
    await request(server()).post('/password-resets/preview').send({ token: TOKEN }).expect(200);
    expect(resets.preview).toHaveBeenCalledWith(TOKEN);
    const ok = await request(server()).post('/password-resets/complete').send({ token: TOKEN, password: 'senha-nova-123' }).expect(204);
    expect(ok.headers['set-cookie']).toBeUndefined();
  });

  it('"Esqueci minha senha": 202 sem corpo, igual para qualquer identificador bem formado', async () => {
    for (const identifier of ['ana@example.test', 'nao-existe@example.test', 'maria@salao', 'joao.silva']) {
      const r = await request(server()).post('/password-resets/request').send({ identifier }).expect(202);
      expect(r.text).toBe('');
      expect(r.headers['cache-control']).toBe('private, no-store');
      expect(r.headers['set-cookie']).toBeUndefined();
    }
    expect(resetRequests.enqueue.mock.calls.map((c) => c[0])).toEqual([
      'ana@example.test',
      'nao-existe@example.test',
      'maria@salao',
      'joao.silva',
    ]);
  });

  it('"Esqueci minha senha": normaliza como o login; forma inválida, campo extra ou destinatário alternativo: 400', async () => {
    await request(server()).post('/password-resets/request').send({ identifier: '  Ana@Example.TEST ' }).expect(202);
    expect(resetRequests.enqueue).toHaveBeenLastCalledWith('ana@example.test');
    resetRequests.enqueue.mockClear();
    await request(server()).post('/password-resets/request').send({ identifier: '' }).expect(400);
    await request(server()).post('/password-resets/request').send({ identifier: 'com espaço' }).expect(400);
    await request(server()).post('/password-resets/request').send({ email: 'ana@example.test' }).expect(400);
    await request(server())
      .post('/password-resets/request')
      .send({ identifier: 'ana@example.test', to: 'outra@example.test' })
      .expect(400);
    expect(resetRequests.enqueue).not.toHaveBeenCalled();
  });

  it('"Esqueci minha senha": limite por IP devolve 429 independentemente da conta', async () => {
    for (let i = 0; i < PASSWORD_RESET_REQUEST_LIMIT; i += 1) {
      await request(server()).post('/password-resets/request').send({ identifier: `pessoa${i}@example.test` }).expect(202);
    }
    await request(server()).post('/password-resets/request').send({ identifier: 'ana@example.test' }).expect(429);
    await request(server()).post('/password-resets/request').send({ identifier: 'nao-existe@example.test' }).expect(429);
    expect(resetRequests.enqueue).toHaveBeenCalledTimes(PASSWORD_RESET_REQUEST_LIMIT);
  });
});
