// Rotas da central de mensagens (envio manual pelo WhatsApp; etapa 3), sem
// banco: sessão exigida, corpo estrito e o que chega ao serviço. A regra, as
// travas e o SQL: test/whatsapp-manual-postgres.db-e2e-spec.ts.
import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, INestApplication, UnauthorizedException } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { DataSource } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { ManualWhatsappService } from '../src/notifications/manual-whatsapp.service.js';

const FAKE_DATA_SOURCE = {
  isInitialized: false,
  destroy: async () => {},
} as unknown as DataSource;

const BASE = '/tenants/tenant_1/whatsapp-manual';
const CENTRAL = {
  agora: '2026-12-15T12:00:00.000Z',
  fusoHorario: 'America/Sao_Paulo',
  pendentes: [],
  proximas: [],
  enviadas: [],
  vencidas: [],
  minhasAberturas: [],
};

describe('rotas da central de mensagens (e2e)', () => {
  let app: INestApplication<App>;
  let servico: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    servico = {
      listar: vi.fn().mockResolvedValue(CENTRAL),
      abrir: vi.fn().mockResolvedValue({ tentativaId: 'tent_1' }),
      reabrir: vi.fn().mockResolvedValue({ tentativaId: 'tent_1', reaberta: true }),
      declararEnvio: vi.fn().mockResolvedValue({ situacao: 'ENVIADA', desfecho: 'DECLARED_SENT' }),
      liberar: vi.fn().mockResolvedValue({ liberada: true }),
    };
    const guard = vi.fn().mockImplementation((context) => {
      const req = context.switchToHttp().getRequest();
      if (!req.cookies?.sessao) throw new UnauthorizedException();
      req.auth = { userId: 'user_1', sessionId: 'session_1' };
      return true;
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(FAKE_DATA_SOURCE)
      .overrideProvider(ManualWhatsappService)
      .useValue(servico)
      .overrideGuard(SessionGuard)
      .useValue({ canActivate: guard })
      .compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('sem sessão: 401 e o serviço não é chamado', async () => {
    const http = request(app.getHttpServer());
    await http.get(BASE).expect(401);
    await http.post(`${BASE}/job_1/abrir`).send({}).expect(401);
    await http.post(`${BASE}/job_1/reabrir`).send({ tentativaId: 'tent_1' }).expect(401);
    await http.post(`${BASE}/job_1/enviada`).send({ tentativaId: 'tent_1' }).expect(401);
    await http.post(`${BASE}/job_1/liberar`).send({ tentativaId: 'tent_1' }).expect(401);
    for (const fn of Object.values(servico)) expect(fn).not.toHaveBeenCalled();
  });

  it('cada rota chega ao serviço com o usuário da sessão, o estabelecimento e a mensagem do caminho', async () => {
    const http = request(app.getHttpServer());
    expect((await http.get(BASE).set('Cookie', 'sessao=1').expect(200)).body).toEqual(CENTRAL);
    expect(servico.listar).toHaveBeenCalledWith('user_1', 'tenant_1');

    await http.post(`${BASE}/job_1/abrir`).set('Cookie', 'sessao=1').send({}).expect(200);
    expect(servico.abrir).toHaveBeenCalledWith('user_1', 'tenant_1', 'job_1', {});
    await http
      .post(`${BASE}/job_1/abrir`)
      .set('Cookie', 'sessao=1')
      .send({ substituirTentativa: 'tent_0', cienteDaAberturaAnterior: true })
      .expect(200);
    expect(servico.abrir).toHaveBeenLastCalledWith('user_1', 'tenant_1', 'job_1', {
      substituirTentativa: 'tent_0',
      cienteDaAberturaAnterior: true,
    });

    await http.post(`${BASE}/job_1/reabrir`).set('Cookie', 'sessao=1').send({ tentativaId: 'tent_1' }).expect(200);
    expect(servico.reabrir).toHaveBeenCalledWith('user_1', 'tenant_1', 'job_1', 'tent_1');
    await http.post(`${BASE}/job_1/enviada`).set('Cookie', 'sessao=1').send({ tentativaId: 'tent_1' }).expect(200);
    expect(servico.declararEnvio).toHaveBeenCalledWith('user_1', 'tenant_1', 'job_1', 'tent_1');
    await http.post(`${BASE}/job_1/liberar`).set('Cookie', 'sessao=1').send({ tentativaId: 'tent_1' }).expect(200);
    expect(servico.liberar).toHaveBeenCalledWith('user_1', 'tenant_1', 'job_1', 'tent_1');
  });

  it('corpo estrito: campos extras, ciência falsa, sem tentativa ou id inválido dão 400', async () => {
    const http = request(app.getHttpServer());
    for (const corpo of [{ telefone: '11999990000' }, { cienteDaAberturaAnterior: false }, { substituirTentativa: 'x y' }]) {
      await http.post(`${BASE}/job_1/abrir`).set('Cookie', 'sessao=1').send(corpo).expect(400);
    }
    for (const rota of ['reabrir', 'enviada', 'liberar']) {
      await http.post(`${BASE}/job_1/${rota}`).set('Cookie', 'sessao=1').send({}).expect(400);
      await http.post(`${BASE}/job_1/${rota}`).set('Cookie', 'sessao=1').send({ tentativaId: 'tent_1', status: 'MANUAL_SENT' }).expect(400);
    }
    await http.post(`${BASE}/${'x'.repeat(31)}/abrir`).set('Cookie', 'sessao=1').send({}).expect(400);
    expect(servico.abrir).not.toHaveBeenCalled();
    expect(servico.reabrir).not.toHaveBeenCalled();
    expect(servico.declararEnvio).not.toHaveBeenCalled();
    expect(servico.liberar).not.toHaveBeenCalled();
  });

  it('a recusa do serviço chega com o code e os dados que a tela mostra', async () => {
    servico.abrir.mockRejectedValueOnce(
      new ConflictException({ statusCode: 409, code: 'EM_ENVIO_POR_OUTRA_PESSOA', message: 'x', por: 'Ana', desde: CENTRAL.agora }),
    );
    const resposta = await request(app.getHttpServer()).post(`${BASE}/job_1/abrir`).set('Cookie', 'sessao=1').send({}).expect(409);
    expect(resposta.body).toMatchObject({ code: 'EM_ENVIO_POR_OUTRA_PESSOA', por: 'Ana' });
  });
});
