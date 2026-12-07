// Gestão de contas contra PostgreSQL DESCARTÁVEL (com a migration
// AccountsAdministration aplicada). Os serviços rodam de verdade, com o
// adaptador de e-mail Brevo apontado para uma caixa HTTP local: nenhuma
// mensagem sai da máquina. Cada caso usa marcadores próprios e não apaga
// dados de outros testes.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { globSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DataSource } from 'typeorm';
import type { ConfigService } from '@nestjs/config';
import { ConflictException, ForbiddenException, GoneException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
import { hashPassword, verifyPassword } from '../src/auth/password-hasher.js';
import { AccountDelivery } from '../src/accounts/account-delivery.js';
import { AccountsAdminService } from '../src/accounts/accounts-admin.service.js';
import { AccountsDirectoryService } from '../src/accounts/accounts-directory.service.js';
import { InvitesService } from '../src/accounts/invites.service.js';
import { PasswordResetsService } from '../src/accounts/password-resets.service.js';
import { createEstablishmentSchema } from '../src/accounts/accounts.dto.js';
import { garantirPrecoBase } from './support/assinatura.js';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}
const id = () => randomUUID().replaceAll('-', '').slice(0, 24);
const SENHA = 'senha-de-teste-forte-1';
const now = () => new Date();

interface Recebido {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Caixa local no formato da API do Brevo. `falhar` devolve 500. */
function caixaDeEmail() {
  const recebidos: Recebido[] = [];
  const estado = { falhar: false };
  const server: Server = createServer((req, res) => {
    let corpo = '';
    req.on('data', (parte) => (corpo += parte));
    req.on('end', () => {
      if (req.url !== '/v3/smtp/email' || req.headers['api-key'] !== 'chave-local') {
        res.statusCode = 401;
        return res.end();
      }
      if (estado.falhar) {
        res.statusCode = 500;
        return res.end();
      }
      const json = JSON.parse(corpo) as { to: { email: string }[]; subject: string; textContent: string; htmlContent: string };
      recebidos.push({ to: json.to[0].email, subject: json.subject, text: json.textContent, html: json.htmlContent });
      res.statusCode = 201;
      res.end(JSON.stringify({ messageId: id() }));
    });
  });
  return { server, recebidos, estado };
}

const tokenDe = (mensagem: Recebido) => /#t=([0-9a-f]{64})/.exec(mensagem.text)![1];
/** Link na linha própria do texto simples (logo abaixo do rótulo da ação). */
const linkDoTexto = (mensagem: Recebido) => /^(https?:\/\/\S+#t=[0-9a-f]{64})$/m.exec(mensagem.text)![1];

describe.skipIf(!url)('gestão de contas contra PostgreSQL descartável', () => {
  let db: DataSource;
  let invites: InvitesService;
  let resets: PasswordResetsService;
  let admin: AccountsAdminService;
  let directory: AccountsDirectoryService;
  let delivery: AccountDelivery;
  let semEmail: InvitesService;
  const caixa = caixaDeEmail();
  const marca = `contas-${id()}`;
  const email = (nome: string) => `${marca}-${nome}@example.test`;
  let planId: string;
  let hash: string;

  /** Conta pronta (com senha), sessão e, se pedido, papel de plataforma. */
  async function conta(
    nome: string,
    opcoes: { role?: string; permissions?: string[]; status?: string; semSenha?: boolean } = {},
  ) {
    const userId = id();
    await db.query(
      `INSERT INTO users (id, name, email, status, platform_role, platform_permissions)
       VALUES ($1, $2, $3, $4::user_status, $5::platform_role, $6::platform_permission[])`,
      [userId, `Pessoa ${nome}`, email(nome), opcoes.status ?? 'ACTIVE', opcoes.role ?? null, opcoes.permissions ?? null],
    );
    if (!opcoes.semSenha) {
      await db.query(
        `INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`,
        [id(), userId, hash],
      );
    }
    const sessionId = id();
    await db.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
      [sessionId, userId, id() + id()],
    );
    return { userId, sessionId };
  }

  async function tenant(nome: string) {
    const tenantId = id();
    await db.query(
      `INSERT INTO tenants (id, slug, category, timezone, plan_id, status, access_legacy_since) VALUES ($1, $2, 'OTHER', 'America/Sao_Paulo', $3, 'ACTIVE', now())`,
      [tenantId, `${marca}-${nome}`, planId],
    );
    await db.query(
      `INSERT INTO units (id, tenant_id, name, address, timezone, is_primary) VALUES ($1, $2, $3, '', 'America/Sao_Paulo', true)`,
      [id(), tenantId, `${marca} ${nome}`],
    );
    return tenantId;
  }

  const requestKey = () => `chave-${id()}`;
  const updatedAt = async (userId: string) =>
    ((await db.query('SELECT updated_at FROM users WHERE id = $1', [userId])) as { updated_at: Date }[])[0].updated_at.toISOString();
  const reauth = (userId: string, sessionId: string) => admin.reauthenticate(userId, sessionId, SENHA);

  beforeAll(async () => {
    await new Promise<void>((resolve) => caixa.server.listen(0, '127.0.0.1', resolve));
    const porta = (caixa.server.address() as AddressInfo).port;
    const directoryPath = path.dirname(fileURLToPath(import.meta.url));
    const entities: (new () => object)[] = [];
    for (const file of globSync(path.join(directoryPath, '../src/entities/**/*.entity.ts'))) {
      const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      for (const value of Object.values(exports)) if (typeof value === 'function') entities.push(value as new () => object);
    }
    db = new DataSource({ ...buildRuntimeDataSourceOptions(url!), entities });
    await db.initialize();
    const config = (valores: Record<string, string>) =>
      ({ get: (k: string) => valores[k], getOrThrow: (k: string) => valores[k] }) as unknown as ConfigService;
    delivery = new AccountDelivery(
      db,
      config({
        EMAIL_PROVIDER: 'brevo',
        EMAIL_API_KEY: 'chave-local',
        EMAIL_FROM: 'nao-responda@example.test',
        EMAIL_API_BASE_URL: `http://127.0.0.1:${porta}`,
        FRONTEND_URL: 'http://localhost:3000',
      }),
    );
    invites = new InvitesService(db, delivery);
    resets = new PasswordResetsService(db, delivery);
    admin = new AccountsAdminService(db);
    directory = new AccountsDirectoryService(db);
    semEmail = new InvitesService(db, new AccountDelivery(db, config({ FRONTEND_URL: 'http://localhost:3000' })));
    hash = await hashPassword(SENHA);
    planId = ((await db.query(`SELECT id FROM plans WHERE code = 'equipe'`)) as { id: string }[])[0].id;
  });

  afterAll(async () => {
    caixa.server.close();
    if (db?.isInitialized) await db.destroy();
  });

  const ultimaMensagemPara = (destino: string) => [...caixa.recebidos].reverse().find((m) => m.to === destino)!;

  const ESTAB = 'ESTABLISHMENTS' as const;
  const ADMINS = 'ADMINS' as const;

  it('abas de contas: responsáveis e administradores separados, com contadores do conjunto filtrado e várias páginas', async () => {
    const dono = await conta('lista-dono');
    await conta('lista-sem-empresa');
    await conta('lista-admin', { role: 'MASTER_ADMIN', permissions: ['ESTABLISHMENTS_MANAGE'] });
    const convidada = await conta('lista-convidada', { status: 'INVITED', semSenha: true });
    const master = await conta('lista-master', { role: 'MASTER_OWNER' });
    const t = await tenant('lista');
    const t2 = await tenant('lista-2');
    const t3 = await tenant('lista-3');
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [id(), dono.userId, t]);
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [id(), convidada.userId, t2]);
    const outro = await conta('lista-outro-dono');
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [id(), outro.userId, t3]);

    const pagina1 = await directory.listUsers(master.userId, { scope: ESTAB, q: `${marca}-lista`, page: 1, pageSize: 2 });
    const pagina2 = await directory.listUsers(master.userId, { scope: ESTAB, q: `${marca}-lista`, page: 2, pageSize: 2 });
    expect(pagina1.scope).toBe(ESTAB);
    expect(pagina1.total).toBe(3);
    expect(pagina1.items).toHaveLength(2);
    expect(pagina2.items).toHaveLength(1);
    expect(pagina1.summary).toEqual({ total: 3, active: 2, invited: 1, suspended: 0 });
    // A aba de estabelecimentos nunca leva dado de plataforma.
    for (const item of pagina1.items) expect(item).not.toHaveProperty('platformRole');
    const convidadas = await directory.listUsers(master.userId, {
      scope: ESTAB,
      q: `${marca}-lista`,
      status: 'INVITED' as never,
      page: 1,
      pageSize: 20,
    });
    expect(convidadas.items.map((u: { id: string }) => u.id)).toEqual([convidada.userId]);
    // Contadores por situação continuam do conjunto inteiro da busca.
    expect(convidadas.summary.total).toBe(3);
    const doTenant = await directory.listUsers(master.userId, { scope: ESTAB, tenantId: t, page: 1, pageSize: 20 });
    expect(doTenant.items.map((u: { id: string }) => u.id)).toEqual([dono.userId]);
    // Busca pelo nome do estabelecimento.
    const porNome = await directory.listUsers(master.userId, { scope: ESTAB, q: `${marca} lista-3`, page: 1, pageSize: 20 });
    expect(porNome.items.map((u: { id: string }) => u.id)).toEqual([outro.userId]);

    const admins = await directory.listUsers(master.userId, { scope: ADMINS, q: `${marca}-lista`, page: 1, pageSize: 20 });
    expect(admins.scope).toBe(ADMINS);
    expect(admins.items.map((u: { email: string }) => u.email).sort()).toEqual([email('lista-admin'), email('lista-master')].sort());
    expect(admins.summary).toEqual({ total: 2, active: 2, invited: 0, suspended: 0 });
    for (const item of admins.items) expect(item).not.toHaveProperty('establishments');
    // Conta sem vínculo nenhum não é cliente nem administrador.
    for (const scope of [ESTAB, ADMINS]) {
      expect((await directory.listUsers(master.userId, { scope, q: `${marca}-lista-sem`, page: 1, pageSize: 20 })).total).toBe(0);
    }
    const json = JSON.stringify([pagina1, admins]);
    expect(json).not.toMatch(/argon2|password_hash|token/i);
    for (const scope of [ESTAB, ADMINS]) {
      await expect(directory.listUsers(dono.userId, { scope, page: 1, pageSize: 20 })).rejects.toThrow(ForbiddenException);
    }
  });

  it('contas dos estabelecimentos: funcionário, sem vínculo e só administrador ficam fora; múltiplos vínculos sem duplicar', async () => {
    const m = `${marca}-func`;
    const master = await conta('func-master', { role: 'MASTER_OWNER' });
    const masterSemEmpresa = await conta('func-master-solo', { role: 'MASTER_OWNER' });
    const tA = await tenant('func-a');
    const tB = await tenant('func-b');
    const vincular = (userId: string, tenantId: string, role: string) =>
      db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, $4::establishment_role)`, [
        id(),
        userId,
        tenantId,
        role,
      ]);
    const convidar = (userId: string, tenantId: string, role: string) =>
      db.query(
        `INSERT INTO invites (id, type, target_name, target_email, tenant_id, establishment_role, status, token_hash,
                              created_by_user_id, expires_at, target_user_id)
         SELECT $1, 'ESTABLISHMENT', u.name, u.email, $2, $3::establishment_role, 'PENDING', $4, $5,
                now() + interval '1 day', u.id FROM users u WHERE u.id = $6`,
        [id(), tenantId, role, id() + id(), master.userId, userId],
      );

    const donoA = await conta('func-dono-a');
    await vincular(donoA.userId, tA, 'DONO');
    // Dono dos dois estabelecimentos: uma conta, dois estabelecimentos.
    const donoDuplo = await conta('func-dono-duplo');
    await vincular(donoDuplo.userId, tA, 'DONO');
    await vincular(donoDuplo.userId, tB, 'DONO');
    // Funcionário exclusivo, em um e em dois estabelecimentos.
    const recepcao = await conta('func-recepcao');
    await vincular(recepcao.userId, tA, 'RECEPCIONISTA');
    const funcDuplo = await conta('func-duplo');
    await vincular(funcDuplo.userId, tA, 'PROFISSIONAL');
    await vincular(funcDuplo.userId, tB, 'RECEPCIONISTA');
    // Convite pendente de funcionário, ainda sem vínculo.
    const convidadaFunc = await conta('func-convidada', { status: 'INVITED', semSenha: true });
    await convidar(convidadaFunc.userId, tA, 'RECEPCIONISTA');
    // Múltiplos vínculos: dona de B e recepcionista de A.
    const mista = await conta('func-mista');
    await vincular(mista.userId, tB, 'DONO');
    await vincular(mista.userId, tA, 'RECEPCIONISTA');
    // Funcionária de A com convite pendente para ser dona de B.
    const futuraDona = await conta('func-futura-dona');
    await vincular(futuraDona.userId, tA, 'RECEPCIONISTA');
    await convidar(futuraDona.userId, tB, 'DONO');
    // Responsável ainda sem vínculo (convite de dono pendente).
    const responsavelPendente = await conta('func-responsavel', { status: 'INVITED', semSenha: true });
    await convidar(responsavelPendente.userId, tB, 'DONO');
    // Papel de plataforma com vínculo de funcionário: só administrador.
    // (Sem GERENTE nestes cenários: o levantamento de vagas de
    // pilot-team-manager-check lista só os primeiros estabelecimentos com
    // gerente, no mesmo banco.)
    const adminFunc = await conta('func-admin', { role: 'MASTER_ADMIN', permissions: ['ESTABLISHMENTS_MANAGE'] });
    await vincular(adminFunc.userId, tB, 'RECEPCIONISTA');
    // Proprietário da plataforma que também é dono de A: aparece nas duas
    // abas, classificado pelo vínculo, sem dado administrativo na de clientes.
    const masterDono = await conta('func-master-dono', { role: 'MASTER_OWNER' });
    await vincular(masterDono.userId, tA, 'DONO');
    // Conta sem vínculo nenhum.
    const solta = await conta('func-solta');

    const contar = async () =>
      (
        (await db.query(
          `SELECT (SELECT count(*) FROM users WHERE email::text LIKE $1)::int AS users,
                  (SELECT count(*) FROM memberships WHERE tenant_id IN ($2, $3))::int AS memberships,
                  (SELECT count(*) FROM invites WHERE tenant_id IN ($2, $3))::int AS invites,
                  (SELECT count(*) FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email::text LIKE $1)::int AS sessions,
                  (SELECT string_agg(id || ':' || COALESCE(platform_role::text, '-') || ':' || status, ',' ORDER BY id)
                     FROM users WHERE email::text LIKE $1) AS roles`,
          [`${m}%`, tA, tB],
        )) as Record<string, number>[]
      )[0];
    const antes = await contar();

    const esperados = [
      donoA.userId,
      donoDuplo.userId,
      mista.userId,
      futuraDona.userId,
      responsavelPendente.userId,
      masterDono.userId,
    ].sort();
    const fora = [
      recepcao.userId,
      funcDuplo.userId,
      convidadaFunc.userId,
      adminFunc.userId,
      master.userId,
      masterSemEmpresa.userId,
      solta.userId,
    ];
    type Linha = { id: string; establishments: { tenantId: string; relation: string }[] };
    const tudo = await directory.listUsers(master.userId, { scope: ESTAB, q: m, page: 1, pageSize: 50 });
    const ids: string[] = tudo.items.map((u: { id: string }) => u.id);
    expect([...ids].sort()).toEqual(esperados);
    expect(ids.some((i) => fora.includes(i))).toBe(false);
    expect(tudo.total).toBe(esperados.length);
    expect(tudo.summary).toEqual({ total: esperados.length, active: esperados.length - 1, invited: 1, suspended: 0 });
    const linha = (userId: string) => tudo.items.find((u: Linha) => u.id === userId) as Linha;
    // Dono de dois estabelecimentos: uma linha, dois estabelecimentos.
    expect(linha(donoDuplo.userId).establishments.map((e) => e.tenantId).sort()).toEqual([tA, tB].sort());
    // Vínculo de funcionário não vira estabelecimento do responsável.
    expect(linha(mista.userId).establishments).toEqual([expect.objectContaining({ tenantId: tB, relation: 'OWNER' })]);
    expect(linha(futuraDona.userId).establishments).toEqual([
      expect.objectContaining({ tenantId: tB, relation: 'PENDING_INVITE' }),
    ]);
    expect(linha(masterDono.userId)).not.toHaveProperty('platformRole');

    // Paginação e busca: o critério da aba vale antes delas.
    const paginas: string[] = [];
    for (let page = 1; page <= 4; page += 1) {
      const pagina = await directory.listUsers(master.userId, { scope: ESTAB, q: m, page, pageSize: 2 });
      paginas.push(...pagina.items.map((u: { id: string }) => u.id));
    }
    expect([...paginas].sort()).toEqual(esperados);
    for (const nome of ['recepcao', 'duplo', 'convidada', 'admin', 'solta', 'master-solo']) {
      expect((await directory.listUsers(master.userId, { scope: ESTAB, q: `${m}-${nome}`, page: 1, pageSize: 20 })).total).toBe(0);
    }
    const porEstabelecimento = await directory.listUsers(master.userId, { scope: ESTAB, tenantId: tA, page: 1, pageSize: 20 });
    expect(porEstabelecimento.items.map((u: { id: string }) => u.id).sort()).toEqual(
      [donoA.userId, donoDuplo.userId, masterDono.userId].sort(),
    );
    expect(porEstabelecimento.summary.total).toBe(3);

    const admins = await directory.listUsers(master.userId, { scope: ADMINS, q: m, page: 1, pageSize: 20 });
    expect(admins.items.map((u: { id: string }) => u.id).sort()).toEqual(
      [master.userId, masterSemEmpresa.userId, adminFunc.userId, masterDono.userId].sort(),
    );
    expect(admins.summary.total).toBe(4);

    // Continuam na equipe do estabelecimento e na própria ficha.
    const equipeA = await directory.establishmentMembers(master.userId, tA);
    expect(equipeA.members.map((v: { user: { id: string } }) => v.user.id)).toEqual(
      expect.arrayContaining([recepcao.userId, funcDuplo.userId, mista.userId, futuraDona.userId]),
    );
    expect(equipeA.pendingInvites.map((c: { targetUser: { id: string } | null }) => c.targetUser?.id)).toContain(
      convidadaFunc.userId,
    );
    const equipeB = await directory.establishmentMembers(master.userId, tB);
    expect(equipeB.members.map((v: { user: { id: string } }) => v.user.id)).toContain(funcDuplo.userId);
    expect((await directory.userDetail(master.userId, recepcao.userId)).memberships).toHaveLength(1);
    // Quem cuida dos acessos da plataforma vê os dados de plataforma da conta mista.
    expect(await directory.userDetail(master.userId, masterDono.userId)).toMatchObject({
      platformRole: 'MASTER_OWNER',
      platformDataHidden: false,
    });

    // Só leitura: nada apagado, nenhum vínculo, papel ou situação alterado.
    expect(await contar()).toEqual(antes);
    // Sem acesso ao portal: lista das duas abas e ficha por id direto recusadas.
    for (const quem of [recepcao, mista, adminFunc, donoA]) {
      for (const scope of [ESTAB, ADMINS]) {
        await expect(directory.listUsers(quem.userId, { scope, page: 1, pageSize: 20 })).rejects.toThrow(ForbiddenException);
      }
      await expect(directory.userDetail(quem.userId, masterSemEmpresa.userId)).rejects.toThrow(ForbiddenException);
    }
  });

  it('convite vencido não torna ninguém responsável (mesmo critério da equipe)', async () => {
    const m = `${marca}-venc`;
    const master = await conta('venc-master', { role: 'MASTER_OWNER' });
    const tA = await tenant('venc-a');
    const tB = await tenant('venc-b');
    const convidar = (userId: string, tenantId: string, role: string, expiraEm: string) =>
      db.query(
        `INSERT INTO invites (id, type, target_name, target_email, tenant_id, establishment_role, status, token_hash,
                              created_by_user_id, created_at, expires_at, target_user_id)
         SELECT $1, 'ESTABLISHMENT', u.name, u.email, $2, $3::establishment_role, 'PENDING', $4, $5,
                now() - interval '7 days', now() + $6::interval, u.id FROM users u WHERE u.id = $7`,
        [id(), tenantId, role, id() + id(), master.userId, expiraEm, userId],
      );
    // Convite de dono vencido, sem vínculo: não é responsável.
    const vencida = await conta('venc-dona', { status: 'INVITED', semSenha: true });
    await convidar(vencida.userId, tA, 'DONO', '-1 hour');
    // Funcionária de A cujo convite para ser dona de B venceu: fica só na equipe.
    const exFutura = await conta('venc-ex-futura');
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'RECEPCIONISTA')`, [
      id(),
      exFutura.userId,
      tA,
    ]);
    await convidar(exFutura.userId, tB, 'DONO', '-1 hour');
    // Convite de dono ainda válido: responsável pendente.
    const pendente = await conta('venc-pendente', { status: 'INVITED', semSenha: true });
    await convidar(pendente.userId, tB, 'DONO', '1 hour');

    const lista = await directory.listUsers(master.userId, { scope: ESTAB, q: m, page: 1, pageSize: 20 });
    expect(lista.items.map((u: { id: string }) => u.id)).toEqual([pendente.userId]);
    expect(lista.summary).toEqual({ total: 1, active: 0, invited: 1, suspended: 0 });
  });

  it('nova empresa com responsável: conta pendente, e-mail aceito pelo provedor, ativação e entrada', async () => {
    const master = await conta('fluxo-master', { role: 'MASTER_OWNER' });
    await garantirPrecoBase(db, master.userId);
    const dto = createEstablishmentSchema.parse({
      requestKey: requestKey(),
      businessName: `${marca} Barbearia Nova`,
      category: 'BARBERSHOP',
      addons: [],
      teamUserLimit: 2,
      owner: { name: 'Dona Nova', email: email('Fluxo-Dona').toUpperCase() },
    });
    const criado = await invites.createEstablishment(master.userId, dto);
    expect(criado.created).toBe(true);
    expect(criado.delivery).toEqual({ status: 'SENT' });
    expect(criado.invite.status).toBe('PENDING');
    expect(criado.invite.delivery.status).toBe('SENT');
    expect(JSON.stringify(criado)).not.toMatch(/[0-9a-f]{64}/);
    const [pendente] = await db.query(`SELECT status, email_verified FROM users WHERE email = $1`, [email('fluxo-dona')]);
    expect(pendente).toEqual({ status: 'INVITED', email_verified: false });
    expect(await db.query(`SELECT 1 FROM credentials c JOIN users u ON u.id = c.user_id WHERE u.email = $1`, [email('fluxo-dona')])).toEqual([]);

    // Mesma chave de formulário (resposta perdida): nada novo.
    const repetido = await invites.createEstablishment(master.userId, dto);
    expect(repetido.created).toBe(false);
    expect(repetido.invite.id).toBe(criado.invite.id);
    const [{ total }] = await db.query(`SELECT count(*)::int AS total FROM units WHERE name = $1`, [dto.businessName]);
    expect(total).toBe(1);

    const token = tokenDe(ultimaMensagemPara(email('fluxo-dona')));
    // Conta nova: cria a senha; o botão do HTML leva ao mesmo link do texto.
    const mensagemDona = ultimaMensagemPara(email('fluxo-dona'));
    expect(mensagemDona.subject).toBe(`Convite para acessar ${dto.businessName}`);
    expect(mensagemDona.text).toContain('Para começar, crie sua senha pelo link abaixo.');
    expect(mensagemDona.text).toContain('O link vale por 24 horas e pode ser usado uma única vez.');
    expect(mensagemDona.html).toContain(`href="${linkDoTexto(mensagemDona)}"`);
    // Abrir o link não consome nada.
    expect((await invites.preview(token)).status).toBe('VALID');
    expect((await invites.preview(token)).status).toBe('VALID');
    const aceito = await invites.accept(token, 'senha-da-dona-nova', { now: now() });
    expect(aceito.destination).toBe('/conta/visao-geral');
    const [ativa] = await db.query(
      `SELECT u.status, u.email_verified, c.password_hash FROM users u JOIN credentials c ON c.user_id = u.id WHERE u.email = $1`,
      [email('fluxo-dona')],
    );
    expect(ativa.status).toBe('ACTIVE');
    expect(ativa.email_verified).toBe(true);
    expect(await verifyPassword(ativa.password_hash, 'senha-da-dona-nova')).toBe(true);
    const [vinculo] = await db.query(
      `SELECT m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.tenant_id = $2`,
      [email('fluxo-dona'), criado.tenant!.id],
    );
    expect(vinculo.role).toBe('DONO');
    // Reutilizar o link.
    await expect(invites.accept(token, 'senha-da-dona-nova', { now: now() })).rejects.toThrow(GoneException);
    // Histórico com ator, alvo e estabelecimento.
    const historico = await db.query(
      `SELECT action::text, actor_user_id, target_user_id, tenant_id FROM audit_logs WHERE tenant_id = $1 ORDER BY occurred_at`,
      [criado.tenant!.id],
    );
    // A criação grava também a versão 1 da assinatura (mesmo instante).
    expect(historico.map((h: { action: string }) => h.action).sort()).toEqual(
      ['INVITE_ACCEPTED', 'SUBSCRIPTION_CHANGED', 'TENANT_CREATED', 'USER_INVITED'],
    );
    expect(JSON.stringify(historico)).not.toContain(token);
  });

  it('e-mail existente (outra caixa) vira convite de vínculo; aceite exige a senha atual e não a altera', async () => {
    const master = await conta('existente-master', { role: 'MASTER_OWNER' });
    const pessoa = await conta('existente-pessoa');
    const t = await tenant('existente');
    const [antes] = await db.query(`SELECT name, password_hash FROM users u JOIN credentials c ON c.user_id = u.id WHERE u.id = $1`, [pessoa.userId]);
    const r = await invites.inviteMember(master.userId, t, {
      requestKey: requestKey(),
      name: 'Nome Diferente',
      email: email('EXISTENTE-pessoa'),
      role: 'DONO',
    });
    expect(r.invite.targetUser?.id).toBe(pessoa.userId);
    expect(r.invite.targetUser?.hasCredential).toBe(true);
    const [{ total }] = await db.query(`SELECT count(*)::int AS total FROM users WHERE email = $1`, [email('existente-pessoa')]);
    expect(total).toBe(1);
    const token = tokenDe(ultimaMensagemPara(email('existente-pessoa')));
    // Conta existente: nome da conta (não o digitado) e a senha atual.
    const mensagemExistente = ultimaMensagemPara(email('existente-pessoa'));
    expect(mensagemExistente.text).toMatch(/^Olá, Pessoa!\n/);
    expect(mensagemExistente.text).toContain('confirme com a senha que você já usa');
    expect(mensagemExistente.text).toContain('Aceitar o convite:');
    await expect(invites.accept(token, 'senha-errada-qualquer', { now: now() })).rejects.toThrow(UnauthorizedException);
    expect(await db.query(`SELECT 1 FROM memberships WHERE user_id = $1 AND tenant_id = $2`, [pessoa.userId, t])).toEqual([]);
    await invites.accept(token, SENHA, { now: now() });
    const [depois] = await db.query(`SELECT name, password_hash FROM users u JOIN credentials c ON c.user_id = u.id WHERE u.id = $1`, [pessoa.userId]);
    expect(depois).toEqual(antes);
    expect(await db.query(`SELECT role FROM memberships WHERE user_id = $1 AND tenant_id = $2`, [pessoa.userId, t])).toEqual([{ role: 'DONO' }]);
    // Já vinculada: novo convite recusado.
    await expect(
      invites.inviteMember(master.userId, t, { requestKey: requestKey(), name: 'X', email: email('existente-pessoa'), role: 'DONO' }),
    ).rejects.toThrow(ConflictException);
  });

  it('convite inválido, expirado, revogado, reenviado e aceito em paralelo', async () => {
    const master = await conta('estados-master', { role: 'MASTER_OWNER' });
    const t = await tenant('estados');
    await expect(invites.accept('f'.repeat(64), SENHA, { now: now() })).rejects.toThrow(NotFoundException);
    expect((await invites.preview('nao-e-token')).status).toBe('INVALID');

    const exp = await invites.inviteMember(master.userId, t, { requestKey: requestKey(), name: 'Expira', email: email('expira'), role: 'DONO' });
    const tokenExp = tokenDe(ultimaMensagemPara(email('expira')));
    await db.query(`UPDATE invites SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE id = $1`, [exp.invite.id]);
    expect((await invites.preview(tokenExp)).status).toBe('EXPIRED');
    await expect(invites.accept(tokenExp, SENHA, { now: now() })).rejects.toThrow(GoneException);

    const rev = await invites.inviteMember(master.userId, t, { requestKey: requestKey(), name: 'Revoga', email: email('revoga'), role: 'DONO' });
    const tokenRev = tokenDe(ultimaMensagemPara(email('revoga')));
    expect((await invites.revoke(master.userId, rev.invite.id)).status).toBe('REVOKED');
    await expect(invites.accept(tokenRev, SENHA, { now: now() })).rejects.toThrow(GoneException);

    const re = await invites.inviteMember(master.userId, t, { requestKey: requestKey(), name: 'Reenvia', email: email('reenvia'), role: 'DONO' });
    const primeiro = tokenDe(ultimaMensagemPara(email('reenvia')));
    await invites.resend(master.userId, re.invite.id);
    const segundo = tokenDe(ultimaMensagemPara(email('reenvia')));
    expect(ultimaMensagemPara(email('reenvia')).subject).toMatch(/^Novo link: convite para acessar /);
    expect(ultimaMensagemPara(email('reenvia')).text).toContain('Os links enviados antes não funcionam mais.');
    expect(segundo).not.toBe(primeiro);
    expect((await invites.preview(primeiro)).status).toBe('INVALID');
    for (let n = 0; n < 3; n++) await invites.resend(master.userId, re.invite.id);
    await expect(invites.resend(master.userId, re.invite.id)).rejects.toThrow(ConflictException);

    const atual = tokenDe(ultimaMensagemPara(email('reenvia')));
    expect((await invites.preview(segundo)).status).toBe('INVALID');
    // Dois envios simultâneos do mesmo link: exatamente um aceite.
    const paralelo = await Promise.allSettled([
      invites.accept(atual, 'senha-paralela-1', { now: now() }),
      invites.accept(atual, 'senha-paralela-2', { now: now() }),
    ]);
    expect(paralelo.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(paralelo.find((r) => r.status === 'rejected')).toMatchObject({ reason: expect.any(GoneException) });
    const [{ total }] = await db.query(
      `SELECT count(*)::int AS total FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1`,
      [email('reenvia')],
    );
    expect(total).toBe(1);
    expect(await db.query(`SELECT count(*)::int AS total FROM credentials c JOIN users u ON u.id = c.user_id WHERE u.email = $1`, [email('reenvia')])).toEqual([{ total: 1 }]);
  });

  it('falha do provedor e provedor ausente ficam registrados, sem fingir envio', async () => {
    const master = await conta('envio-master', { role: 'MASTER_OWNER' });
    const t = await tenant('envio');
    caixa.estado.falhar = true;
    try {
      const falhou = await invites.inviteMember(master.userId, t, { requestKey: requestKey(), name: 'Falha', email: email('falha'), role: 'DONO' });
      expect(falhou.delivery).toEqual({ status: 'FAILED', failure: 'HTTP_5XX' });
      expect(falhou.invite.delivery).toMatchObject({ status: 'FAILED', failure: 'HTTP_5XX', attempts: 1 });
      expect(falhou.invite.status).toBe('PENDING');
    } finally {
      caixa.estado.falhar = false;
    }
    const semProvedor = await semEmail.inviteMember(master.userId, t, {
      requestKey: requestKey(),
      name: 'Sem Provedor',
      email: email('sem-provedor'),
      role: 'DONO',
    });
    expect(semProvedor.delivery).toEqual({ status: 'NOT_CONFIGURED' });
    expect(semProvedor.invite.delivery).toMatchObject({ status: 'NOT_CONFIGURED', attempts: 0 });
    const [conta_] = await db.query(`SELECT status FROM users WHERE email = $1`, [email('sem-provedor')]);
    expect(conta_.status).toBe('INVITED');
  });

  it('portal exclusivo do proprietário: usuário comum, suporte e administrador delegado são barrados em tudo', async () => {
    const comum = await conta('perm-comum');
    const suporte = await conta('perm-suporte', { role: 'MASTER_SUPPORT', permissions: ['ESTABLISHMENTS_MANAGE'] });
    const delegado = await conta('perm-delegado', { role: 'MASTER_ADMIN', permissions: ['ESTABLISHMENTS_MANAGE'] });
    const outroAdmin = await conta('perm-outro-admin', { role: 'MASTER_ADMIN', permissions: ['ESTABLISHMENTS_MANAGE'] });
    const t = await tenant('perm');
    const convite = (actor: string) =>
      invites.inviteMember(actor, t, { requestKey: requestKey(), name: 'Alvo', email: email(`perm-alvo-${id()}`), role: 'DONO' });

    await expect(convite(comum.userId)).rejects.toThrow(ForbiddenException);
    await expect(convite(suporte.userId)).rejects.toThrow(ForbiddenException);
    // Papéis delegados não abrem nem a consulta: o portal é só do proprietário.
    await expect(directory.listUsers(suporte.userId, { scope: ESTAB, q: marca, page: 1, pageSize: 5 })).rejects.toThrow(ForbiddenException);
    await expect(directory.listUsers(delegado.userId, { scope: ESTAB, q: marca, page: 1, pageSize: 5 })).rejects.toThrow(ForbiddenException);
    await expect(convite(delegado.userId)).rejects.toThrow(ForbiddenException);

    for (const sessao of [delegado]) await reauth(sessao.userId, sessao.sessionId);
    // Delegado não mexe em papel de plataforma, nem no próprio, nem em outro admin.
    await expect(
      admin.setPlatformAccess(delegado.userId, delegado.sessionId, delegado.userId, {
        expectedUpdatedAt: await updatedAt(delegado.userId),
        role: 'MASTER_OWNER' as never,
        permissions: [],
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      admin.block(delegado.userId, delegado.sessionId, outroAdmin.userId, { expectedUpdatedAt: await updatedAt(outroAdmin.userId) }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      admin.updateUser(delegado.userId, delegado.userId, { expectedUpdatedAt: await updatedAt(delegado.userId), name: 'Eu mesmo' }),
    ).rejects.toThrow(ForbiddenException);
    // Nem convidar a si próprio para uma empresa (aumentaria os próprios poderes).
    await expect(
      invites.inviteMember(delegado.userId, t, { requestKey: requestKey(), name: 'Eu', email: email('perm-delegado'), role: 'DONO' }),
    ).rejects.toThrow(ForbiddenException);
    // Convite de plataforma é só do MASTER_OWNER.
    await expect(
      invites.invitePlatform(delegado.userId, {
        requestKey: requestKey(),
        name: 'Novo admin',
        email: email('perm-novo-admin'),
        platformRole: 'MASTER_ADMIN' as never,
        permissions: ['ESTABLISHMENTS_MANAGE'],
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('mudança sensível exige senha reconfirmada; MASTER_OWNER não altera a própria autorização', async () => {
    const master = await conta('reauth-master', { role: 'MASTER_OWNER' });
    const alvo = await conta('reauth-alvo');
    const bloquear = async () =>
      admin.block(master.userId, master.sessionId, alvo.userId, { expectedUpdatedAt: await updatedAt(alvo.userId) });
    await expect(bloquear()).rejects.toThrow(ForbiddenException);
    await expect(admin.reauthenticate(master.userId, master.sessionId, 'senha-errada-123')).rejects.toThrow(UnauthorizedException);
    await expect(bloquear()).rejects.toThrow(ForbiddenException);
    await reauth(master.userId, master.sessionId);
    await expect(
      admin.setPlatformAccess(master.userId, master.sessionId, master.userId, {
        expectedUpdatedAt: await updatedAt(master.userId),
        role: null,
        permissions: [],
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(bloquear()).resolves.toMatchObject({ status: 'SUSPENDED' });
  });

  it('dois MASTER_OWNER se rebaixando ao mesmo tempo: sobra exatamente um', async () => {
    const a = await conta('dono-a', { role: 'MASTER_OWNER' });
    const b = await conta('dono-b', { role: 'MASTER_OWNER' });
    await reauth(a.userId, a.sessionId);
    await reauth(b.userId, b.sessionId);
    const rebaixar = async (quem: typeof a, alvo: typeof a) =>
      admin.setPlatformAccess(quem.userId, quem.sessionId, alvo.userId, {
        expectedUpdatedAt: await updatedAt(alvo.userId),
        role: null,
        permissions: [],
      });
    const [ua, ub] = [await updatedAt(a.userId), await updatedAt(b.userId)];
    expect(ua && ub).toBeTruthy();
    const resultados = await Promise.allSettled([rebaixar(a, b), rebaixar(b, a)]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const donos = await db.query(
      `SELECT id FROM users WHERE id = ANY($1) AND platform_role = 'MASTER_OWNER' AND status = 'ACTIVE'`,
      [[a.userId, b.userId]],
    );
    expect(donos).toHaveLength(1);
  });

  it('com um só MASTER_OWNER ativo, ninguém consegue tirá-lo (nem ele mesmo)', async () => {
    // Isolado numa transação desfeita no fim: todos os MASTER_OWNER do banco
    // viram MASTER_ADMIN, e sobra um único dono ativo.
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const unico = id();
      const delegado = id();
      const [sessaoUnico, sessaoDelegado] = [id(), id()];
      await runner.query(`UPDATE users SET platform_role = 'MASTER_ADMIN' WHERE platform_role = 'MASTER_OWNER'`);
      await runner.query(
        `INSERT INTO users (id, name, email, status, platform_role, platform_permissions) VALUES
         ($1, 'Único', $2, 'ACTIVE', 'MASTER_OWNER', NULL),
         ($3, 'Delegado', $4, 'ACTIVE', 'MASTER_ADMIN', '{ESTABLISHMENTS_MANAGE}')`,
        [unico, email('ultimo-unico'), delegado, email('ultimo-delegado')],
      );
      await runner.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES
         ($1, $2, $3, now() + interval '1 day', now() - interval '1 second'), ($4, $5, $6, now() + interval '1 day', now() - interval '1 second')`,
        [sessaoUnico, unico, id() + id(), sessaoDelegado, delegado, id() + id()],
      );
      const servico = new AccountsAdminService({
        transaction: (fn: (m: unknown) => unknown) => fn(runner.manager),
      } as unknown as DataSource);
      const [{ updated_at }] = await runner.query(`SELECT updated_at FROM users WHERE id = $1`, [unico]);
      const esperado = { expectedUpdatedAt: updated_at.toISOString() };
      await expect(servico.block(delegado, sessaoDelegado, unico, esperado)).rejects.toThrow(ForbiddenException);
      await expect(
        servico.setPlatformAccess(delegado, sessaoDelegado, unico, { ...esperado, role: null, permissions: [] }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        servico.setPlatformAccess(unico, sessaoUnico, unico, { ...esperado, role: null, permissions: [] }),
      ).rejects.toThrow(ForbiddenException);
      await expect(servico.block(unico, sessaoUnico, unico, esperado)).rejects.toThrow(ForbiddenException);
      const [{ total }] = await runner.query(
        `SELECT count(*)::int AS total FROM users WHERE platform_role = 'MASTER_OWNER' AND status = 'ACTIVE'`,
      );
      expect(total).toBe(1);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('bloqueio encerra sessões abertas; desvínculo tira só aquela empresa', async () => {
    const master = await conta('bloq-master', { role: 'MASTER_OWNER' });
    const pessoa = await conta('bloq-pessoa');
    const [t1, t2] = [await tenant('bloq-1'), await tenant('bloq-2')];
    const m1 = id();
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO'), ($4, $2, $5, 'DONO')`, [m1, pessoa.userId, t1, id(), t2]);
    await reauth(master.userId, master.sessionId);
    await admin.removeMembership(master.userId, master.sessionId, m1);
    expect((await db.query(`SELECT tenant_id FROM memberships WHERE user_id = $1`, [pessoa.userId])).map((r: { tenant_id: string }) => r.tenant_id)).toEqual([t2]);
    await expect(admin.removeMembership(master.userId, master.sessionId, m1)).rejects.toThrow(NotFoundException);

    await admin.block(master.userId, master.sessionId, pessoa.userId, { expectedUpdatedAt: await updatedAt(pessoa.userId) });
    const [sessao] = await db.query(`SELECT revoked_at FROM sessions WHERE id = $1`, [pessoa.sessionId]);
    expect(sessao.revoked_at).not.toBeNull();
    const [user] = await db.query(`SELECT status FROM users WHERE id = $1`, [pessoa.userId]);
    expect(user.status).toBe('SUSPENDED');
    const [registro] = await db.query(
      `SELECT new_data FROM audit_logs WHERE target_user_id = $1 AND action = 'USER_BLOCKED'`,
      [pessoa.userId],
    );
    expect(registro.new_data).toEqual({ status: 'SUSPENDED', revokedSessions: 1 });
    // Conta bloqueada não aceita convite nem recebe outro.
    await expect(
      invites.inviteMember(master.userId, t1, { requestKey: requestKey(), name: 'B', email: email('bloq-pessoa'), role: 'DONO' }),
    ).rejects.toThrow(ConflictException);
    const reativada = await admin.reactivate(master.userId, master.sessionId, pessoa.userId, {
      expectedUpdatedAt: await updatedAt(pessoa.userId),
    });
    expect(reativada.status).toBe('ACTIVE');
  });

  it('bloquear depois de emitir o convite impede a aceitação', async () => {
    const master = await conta('bloq2-master', { role: 'MASTER_OWNER' });
    const t = await tenant('bloq2');
    const r = await invites.inviteMember(master.userId, t, { requestKey: requestKey(), name: 'Nova', email: email('bloq2-nova'), role: 'DONO' });
    const token = tokenDe(ultimaMensagemPara(email('bloq2-nova')));
    await reauth(master.userId, master.sessionId);
    await admin.block(master.userId, master.sessionId, r.invite.targetUser!.id, {
      expectedUpdatedAt: await updatedAt(r.invite.targetUser!.id),
    });
    expect((await invites.preview(token)).status).toBe('UNAVAILABLE');
    await expect(invites.accept(token, SENHA, { now: now() })).rejects.toThrow(GoneException);
  });

  it('conflito entre duas telas e rollback sem alteração parcial nem histórico', async () => {
    const master = await conta('conf-master', { role: 'MASTER_OWNER' });
    const alvo = await conta('conf-alvo');
    const lido = await updatedAt(alvo.userId);
    // Mesmo milissegundo da versão lida: a versão ainda precisa avançar.
    const primeira = await admin.updateUser(
      master.userId,
      alvo.userId,
      { expectedUpdatedAt: lido, name: 'Primeira tela' },
      new Date(lido),
    );
    expect(new Date(primeira.updatedAt).getTime()).toBeGreaterThan(new Date(lido).getTime());
    await expect(admin.updateUser(master.userId, alvo.userId, { expectedUpdatedAt: lido, name: 'Segunda tela' })).rejects.toThrow(
      ConflictException,
    );
    const [user] = await db.query(`SELECT name FROM users WHERE id = $1`, [alvo.userId]);
    expect(user.name).toBe('Primeira tela');
    expect(
      await db.query(`SELECT count(*)::int AS total FROM audit_logs WHERE target_user_id = $1 AND action = 'USER_UPDATED'`, [alvo.userId]),
    ).toEqual([{ total: 1 }]);

    // Falha DEPOIS de criar o estabelecimento (responsável bloqueado): nada fica.
    await garantirPrecoBase(db, master.userId);
    const bloqueada = await conta('conf-bloqueada', { status: 'SUSPENDED' });
    const nome = `${marca} Rollback`;
    await expect(
      invites.createEstablishment(
        master.userId,
        createEstablishmentSchema.parse({
          requestKey: requestKey(),
          businessName: nome,
          category: 'OTHER',
          addons: [],
          teamUserLimit: 1,
          owner: { name: 'Bloqueada', email: email('conf-bloqueada') },
        }),
      ),
    ).rejects.toThrow(ConflictException);
    expect(bloqueada.userId).toBeTruthy();
    expect(await db.query(`SELECT 1 FROM units WHERE name = $1`, [nome])).toEqual([]);
    expect(await db.query(`SELECT 1 FROM audit_logs WHERE summary LIKE $1`, [`%${nome}%`])).toEqual([]);
  });

  it('restrição de permissão tem efeito no acesso efetivo e conflita com outra tela', async () => {
    const master = await conta('rest-master', { role: 'MASTER_OWNER' });
    const pessoa = await conta('rest-pessoa');
    const t = await tenant('rest');
    const m = id();
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [m, pessoa.userId, t]);
    await reauth(master.userId, master.sessionId);
    await admin.setDeniedPermissions(master.userId, master.sessionId, m, { expectedDenied: [], denied: ['CONSUMIDORES_VISUALIZAR'] });
    const ficha = await directory.userDetail(master.userId, pessoa.userId);
    const areas = ficha.memberships[0].effectiveAccess.filter((a: { allowed: boolean }) => !a.allowed).map((a: { key: string }) => a.key);
    expect(areas).toEqual(expect.arrayContaining(['CLIENTES_VER', 'CLIENTES_GERENCIAR', 'AGENDA_CRIAR']));
    await expect(
      admin.setDeniedPermissions(master.userId, master.sessionId, m, { expectedDenied: [], denied: [] }),
    ).rejects.toThrow(ConflictException);
  });

  it('um ajuste gravado fora da lista aceita aparece como sem efeito e sobrevive às outras gravações', async () => {
    const master = await conta('fora-master', { role: 'MASTER_OWNER' });
    const pessoa = await conta('fora-pessoa');
    const t = await tenant('fora');
    const m = id();
    await db.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [m, pessoa.userId, t]);
    const ajuste = id();
    await db.query(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_ESPERA_OUTRAS', 'DENIED')`,
      [ajuste, t, m],
    );
    const ficha = async () => (await directory.userDetail(master.userId, pessoa.userId)).memberships[0];
    const gravado = () => db.query(`SELECT id, mode FROM membership_permission_overrides WHERE membership_id = $1 AND permission = 'VENDAS_ESPERA_OUTRAS'`, [m]);
    await reauth(master.userId, master.sessionId);
    for (const [expectedDenied, denied] of [[[], ['VENDAS_CANCELAR']], [['VENDAS_CANCELAR'], []]]) {
      await admin.setDeniedPermissions(master.userId, master.sessionId, m, { expectedDenied, denied });
      expect(await ficha()).toMatchObject({ deniedPermissions: denied, ineffectiveOverrides: ['DENIED:VENDAS_ESPERA_OUTRAS'] });
      expect(await gravado()).toEqual([{ id: ajuste, mode: 'DENIED' }]);
    }
  });

  it('redefinição de senha: link único, senha nova, sessões encerradas', async () => {
    const master = await conta('reset-master', { role: 'MASTER_OWNER' });
    const pessoa = await conta('reset-pessoa');
    const pedido = await resets.request(master.userId, pessoa.userId, requestKey());
    expect(pedido.delivery).toEqual({ status: 'SENT' });
    const token = /#t=([0-9a-f]{64})/.exec(ultimaMensagemPara(email('reset-pessoa')).text)![1];
    // Pedida pela administração: o texto nunca diz que a pessoa pediu.
    const mensagemReset = ultimaMensagemPara(email('reset-pessoa'));
    expect(mensagemReset.subject).toBe('Crie uma nova senha no TimVix');
    expect(mensagemReset.text).toContain('A administração do TimVix enviou este link');
    expect(mensagemReset.text).toContain(`Criar nova senha:\n${linkDoTexto(mensagemReset)}`);
    expect(linkDoTexto(mensagemReset)).toMatch(/^http:\/\/localhost:3000\/redefinir-senha#t=[0-9a-f]{64}$/);
    expect((await resets.preview(token)).status).toBe('VALID');
    await resets.complete(token, 'senha-nova-depois-do-link');
    const [linha] = await db.query(
      `SELECT c.password_hash, (SELECT revoked_at FROM sessions WHERE id = $2) AS revoked FROM credentials c WHERE c.user_id = $1`,
      [pessoa.userId, pessoa.sessionId],
    );
    expect(await verifyPassword(linha.password_hash, 'senha-nova-depois-do-link')).toBe(true);
    expect(await verifyPassword(linha.password_hash, SENHA)).toBe(false);
    expect(linha.revoked).not.toBeNull();
    await expect(resets.complete(token, 'outra-senha-qualquer')).rejects.toThrow(GoneException);
    expect(JSON.stringify(pedido)).not.toContain(token);
  });

  it('convite de plataforma: só para e-mail novo, só o papel de proprietário, aplicado no aceite', async () => {
    const master = await conta('plat-master', { role: 'MASTER_OWNER' });
    // Papel delegado não é mais atribuível (portal exclusivo do proprietário).
    await expect(
      invites.invitePlatform(master.userId, {
        requestKey: requestKey(),
        name: 'Delegada',
        email: email('plat-delegada'),
        platformRole: 'MASTER_ADMIN' as never,
        permissions: [],
      }),
    ).rejects.toMatchObject({ response: { code: 'PAPEL_NAO_ATRIBUIVEL' } });
    const r = await invites.invitePlatform(master.userId, {
      requestKey: requestKey(),
      name: 'Nova Admin',
      email: email('plat-nova'),
      platformRole: 'MASTER_OWNER' as never,
      permissions: [],
    });
    const token = tokenDe(ultimaMensagemPara(email('plat-nova')));
    const mensagemPlataforma = ultimaMensagemPara(email('plat-nova'));
    expect(mensagemPlataforma.subject).toBe('Convite para a administração do TimVix');
    expect(mensagemPlataforma.text).toContain('participar da administração da plataforma TimVix');
    expect(mensagemPlataforma.text).toContain('Ativar meu acesso:');
    const aceito = await invites.accept(token, 'senha-da-nova-admin', { now: now() });
    expect(aceito.destination).toBe('/plataforma');
    const [user] = await db.query(`SELECT platform_role, platform_permissions::text[] AS platform_permissions FROM users WHERE id = $1`, [r.invite.targetUser!.id]);
    expect(user).toEqual({ platform_role: 'MASTER_OWNER', platform_permissions: [] });
    await expect(
      invites.invitePlatform(master.userId, {
        requestKey: requestKey(),
        name: 'Já existe',
        email: email('plat-nova'),
        platformRole: 'MASTER_OWNER' as never,
        permissions: [],
      }),
    ).rejects.toThrow(ConflictException);
  });
});
