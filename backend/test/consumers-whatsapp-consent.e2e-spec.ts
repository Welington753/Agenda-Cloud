// Rotas da preferência de mensagens automáticas pelo WhatsApp na ficha do
// cliente (etapa 2 do consentimento), sem banco: sessão exigida, corpo
// estrito e o que chega ao serviço. A regra e o SQL:
// test/whatsapp-consent-postgres.db-e2e-spec.ts.
import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, INestApplication, UnauthorizedException } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { DataSource } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { ConsumerWhatsappConsentService } from '../src/consumers/consumer-whatsapp-consent.service.js';

const FAKE_DATA_SOURCE = {
  isInitialized: false,
  destroy: async () => {},
} as unknown as DataSource;

const VISTA = {
  situacao: 'SEM_REGISTRO',
  atual: null,
  cadastrosComOMesmoNumero: 1,
  historico: [],
  totalNoHistorico: 0,
  updatedAt: '2026-12-14T12:00:00.000Z',
  envioAutomaticoAtivo: false,
  fusoHorario: 'America/Sao_Paulo',
};

const ROTA = '/tenants/tenant_1/consumers/consumer_1/whatsapp-consent';
const ACEITE = { tipo: 'OPT_IN', canal: 'TELEFONE', declaracao: true, expectedUpdatedAt: VISTA.updatedAt };

describe('rotas da preferência do WhatsApp na ficha (e2e)', () => {
  let app: INestApplication<App>;
  let servico: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    servico = {
      get: vi.fn().mockResolvedValue(VISTA),
      record: vi.fn().mockResolvedValue({ ...VISTA, situacao: 'AUTORIZADO', gravado: true }),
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
      .overrideProvider(ConsumerWhatsappConsentService)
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
    await http.get(ROTA).expect(401);
    await http.post(ROTA).send(ACEITE).expect(401);
    expect(servico.get).not.toHaveBeenCalled();
    expect(servico.record).not.toHaveBeenCalled();
  });

  it('ler e registrar: 200, com o usuário da sessão, o estabelecimento e o cadastro do caminho', async () => {
    const http = request(app.getHttpServer());
    const lida = await http.get(ROTA).set('Cookie', 'sessao=1').expect(200);
    expect(lida.body).toEqual(VISTA);
    expect(servico.get).toHaveBeenCalledWith('user_1', 'tenant_1', 'consumer_1');

    const gravada = await http.post(ROTA).set('Cookie', 'sessao=1').send(ACEITE).expect(200);
    expect(gravada.body.situacao).toBe('AUTORIZADO');
    expect(servico.record).toHaveBeenCalledWith('user_1', 'tenant_1', 'consumer_1', ACEITE);
  });

  it('corpo estrito: sem canal, sem declaração, retirada com canal e campos extras dão 400', async () => {
    const http = request(app.getHttpServer());
    const { canal: _canal, ...semCanal } = ACEITE;
    for (const corpo of [
      semCanal,
      { ...ACEITE, declaracao: false },
      { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: VISTA.updatedAt, canal: 'TELEFONE' },
      { ...ACEITE, occurredAt: '2020-01-01T00:00:00.000Z' },
      { ...ACEITE, source: 'AGENDAMENTO_PUBLICO' },
    ]) {
      await http.post(ROTA).set('Cookie', 'sessao=1').send(corpo).expect(400);
    }
    expect(servico.record).not.toHaveBeenCalled();
  });

  it('a recusa do serviço chega com o code para a tela', async () => {
    servico.record.mockRejectedValueOnce(
      new ConflictException({ statusCode: 409, code: 'RETIRADA_ANTERIOR', message: 'x', retirada: { id: '7', desde: VISTA.updatedAt, origem: 'ESTABELECIMENTO_RETIRADA' } }),
    );
    const resposta = await request(app.getHttpServer()).post(ROTA).set('Cookie', 'sessao=1').send(ACEITE).expect(409);
    expect(resposta.body).toMatchObject({ code: 'RETIRADA_ANTERIOR', retirada: { id: '7' } });
  });
});
