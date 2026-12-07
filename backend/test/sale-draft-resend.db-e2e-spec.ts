// Reenvio de "Guardar em espera" depois que a espera já foi concluída ou
// descartada (docs/plans/pdv-balcao.md, seção 3.4), pelos serviços de verdade
// contra PostgreSQL descartável, com dados fictícios.
//
// O caso: a resposta de guardar se perde, outra pessoa conclui ou descarta a
// espera, e só então a tela reenvia o MESMO pedido. O reenvio reconhece o
// pedido original e diz o que houve com a espera (409 `ESPERA_ENCERRADA`);
// nunca cria outra nem traz a anterior de volta. Outra espera só com outra
// chave, isto é, por uma nova ação da pessoa.
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { SaleDraftRequests1795651200000 } from '../src/migrations/1795651200000-SaleDraftRequests.js';
import { SaleDraftsService } from '../src/sales/sale-drafts.service.js';
import type { CreateSaleDraftDto } from '../src/sales/sales.dto.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { abrirBanco, codigoDe, erroDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('reenvio de guardar em espera depois de encerrada', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let esperas: SaleDraftsService;
  let individual: IndividualAccessService;
  let est: Estabelecimento;
  let marca: string;
  const nossos: string[] = [];
  /** Guarda (produtos e digitada). */
  let dina: Pessoa;
  /** Conclui e descarta as esperas de outras pessoas. */
  let olga: Pessoa;
  let pomada: string;

  async function criar(nome: string, granted: string[]): Promise<Pessoa> {
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictícia`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: `senha-ficticia-${nome.toLowerCase()}-reenvio-1`,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: [] as never,
    });
    nossos.push(r.membershipId);
    const sessionId = novoId();
    await v.q(`INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now())`, [
      sessionId,
      r.userId,
      novoId() + novoId(),
    ]);
    return { userId: r.userId, sessionId, membershipId: r.membershipId };
  }

  const corpoDeProdutos = async (q = 1_000): Promise<CreateSaleDraftDto> =>
    ({ requestKey: novaChave(), kind: 'PRODUTOS', consumerId: null, items: [await v.item(pomada, q)] }) as CreateSaleDraftDto;
  const guardar = (quem: Pessoa, corpo: CreateSaleDraftDto) => esperas.create(quem.userId, est.tenantId, corpo);
  const descartar = (quem: Pessoa, d: { id: string; version: number }) => esperas.discard(quem.userId, est.tenantId, d.id, { expectedVersion: d.version });
  const concluir = async (quem: Pessoa, d: { id: string; version: number }, q = 1_000) =>
    v.vender(est, quem, [await v.item(pomada, q)], { draft: { id: d.id, version: d.version } });
  const contar = async (sql: string, params: unknown[] = [est.tenantId]) => (await v.q<{ n: number }>(sql, params))[0].n;
  const guardadas = () => contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE tenant_id = $1`);
  const vendas = () => contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`);
  const recusa = async (p: Promise<unknown>) => ((await erroDe(p)) as { getResponse?: () => unknown }).getResponse?.();

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `re${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    esperas = new SaleDraftsService(db);
    individual = new IndividualAccessService(db);
    est = await v.loja('reenvio');
    pomada = await v.produto(est, 'Pomada', 900_000, { preco: 3_000 });
    dina = await criar('Dina', ['VENDAS_REGISTRAR', 'VENDAS_DIGITAR']);
    olga = await criar('Olga', ['VENDAS_REGISTRAR', 'VENDAS_DIGITAR', 'VENDAS_ESPERA_OUTRAS']);
  }, 180_000);

  afterAll(async () => {
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('concluída por outra pessoa: o reenvio diz que virou venda, sem criar outra espera nem outra venda', async () => {
    const corpo = await corpoDeProdutos();
    const original = await guardar(dina, corpo);
    await concluir(olga, original.draft);
    const antes = { guardadas: await guardadas(), vendas: await vendas(), saldo: await v.saldo(pomada) };
    for (let i = 0; i < 2; i++) {
      expect(await recusa(guardar(dina, corpo))).toMatchObject({
        code: 'ESPERA_ENCERRADA',
        outcome: 'CONCLUIDA',
        number: original.draft.number,
        message: `A Espera ${original.draft.number} já tinha sido guardada e depois foi concluída em venda. Nada foi guardado de novo.`,
      });
    }
    expect({ guardadas: await guardadas(), vendas: await vendas(), saldo: await v.saldo(pomada) }).toEqual(antes);
  });

  it('descartada por outra pessoa: o reenvio diz que foi descartada e ela não volta', async () => {
    const corpo = await corpoDeProdutos();
    const original = await guardar(dina, corpo);
    await descartar(olga, original.draft);
    const antes = await guardadas();
    expect(await recusa(guardar(dina, corpo))).toMatchObject({ code: 'ESPERA_ENCERRADA', outcome: 'DESCARTADA', number: original.draft.number });
    expect(await guardadas()).toBe(antes);
    expect(await codigoDe(esperas.get(dina.userId, est.tenantId, original.draft.id))).toBe('ESPERA_NAO_ENCONTRADA');
  });

  it('espera digitada: a mesma regra', async () => {
    const corpo = { requestKey: novaChave(), kind: 'DIGITADA', consumerId: null, description: 'Avulso', amountCents: 4_500 } as CreateSaleDraftDto;
    const original = await guardar(dina, corpo);
    await v.vendas.createTyped(olga.userId, est.tenantId, {
      requestKey: novaChave(),
      consumerId: null,
      description: 'Avulso',
      amountCents: 4_500,
      draft: { id: original.draft.id, version: 1 },
    });
    const antes = await guardadas();
    expect(await recusa(guardar(dina, corpo))).toMatchObject({ code: 'ESPERA_ENCERRADA', outcome: 'CONCLUIDA' });
    expect(await guardadas()).toBe(antes);
  });

  it('outra espera só por uma nova ação (outra chave); a mesma chave com outro conteúdo continua recusada', async () => {
    const corpo = await corpoDeProdutos();
    const original = await guardar(dina, corpo);
    await descartar(olga, original.draft);
    expect(await codigoDe(guardar(dina, { ...(await corpoDeProdutos(2_000)), requestKey: corpo.requestKey } as CreateSaleDraftDto))).toBe('CHAVE_REUTILIZADA');
    const nova = await guardar(dina, { ...corpo, requestKey: novaChave() } as CreateSaleDraftDto);
    expect(nova.created).toBe(true);
    expect(nova.draft.id).not.toBe(original.draft.id);
    expect(nova.draft.number).toBeGreaterThan(original.draft.number);
    // A chave é de quem guardou: a mesma chave de outra pessoa é outro pedido.
    expect((await guardar(olga, corpo)).created).toBe(true);
  });

  it('alterada por outra pessoa e ainda guardada: o reenvio devolve a espera como está', async () => {
    const corpo = await corpoDeProdutos();
    const original = await guardar(dina, corpo);
    await esperas.update(olga.userId, est.tenantId, original.draft.id, {
      requestKey: novaChave(),
      expectedVersion: 1,
      kind: 'PRODUTOS',
      consumerId: null,
      items: [await v.item(pomada, 3_000)],
    });
    expect(await guardar(dina, corpo)).toMatchObject({ created: false, draft: { id: original.draft.id, version: 2 } });
  });

  it('atualização reenviada depois de encerrada: diz o estado, sem recriar; fora do alcance, 404', async () => {
    const original = await guardar(dina, await corpoDeProdutos());
    const alteracao = { requestKey: novaChave(), expectedVersion: 1, kind: 'PRODUTOS' as const, consumerId: null, items: [await v.item(pomada, 2_000)] };
    await esperas.update(dina.userId, est.tenantId, original.draft.id, alteracao);
    await concluir(olga, { id: original.draft.id, version: 2 }, 2_000);
    const antes = await guardadas();
    expect(await recusa(esperas.update(dina.userId, est.tenantId, original.draft.id, alteracao))).toMatchObject({
      code: 'ESPERA_ENCERRADA',
      outcome: 'CONCLUIDA',
      number: original.draft.number,
    });
    expect(await guardadas()).toBe(antes);
    // Quem não alcança a espera de outra pessoa não fica sabendo dela.
    const daOlga = await guardar(olga, await corpoDeProdutos());
    await descartar(olga, daOlga.draft);
    expect(await codigoDe(esperas.update(dina.userId, est.tenantId, daOlga.draft.id, { ...alteracao, requestKey: novaChave() }))).toBe('ESPERA_NAO_ENCONTRADA');
    const vizinha = await v.loja('reenvio-vizinha');
    expect(
      await codigoDe(esperas.update(vizinha.dono.userId, vizinha.tenantId, daOlga.draft.id, { ...alteracao, requestKey: novaChave(), items: [] as never })),
    ).toBe('ESPERA_NAO_ENCONTRADA');
  });

  it('concorrência: o reenvio junto com o descarte ou a conclusão nunca deixa outra espera', async () => {
    for (let i = 0; i < 12; i++) {
      const corpo = await corpoDeProdutos();
      const { draft } = await guardar(dina, corpo);
      const antes = await guardadas();
      const encerrar = i % 2 ? () => concluir(olga, draft) : () => descartar(olga, draft);
      const [fim, ...reenvios] = await Promise.allSettled([encerrar(), guardar(dina, corpo), guardar(dina, corpo), guardar(dina, corpo)]);
      expect(fim.status).toBe('fulfilled');
      for (const r of reenvios) {
        // Antes do encerramento, a mesma espera; depois, o estado dela.
        if (r.status === 'fulfilled') expect(r.value).toMatchObject({ created: false, draft: { id: draft.id } });
        else expect(r.reason.getResponse()).toMatchObject({ code: 'ESPERA_ENCERRADA', number: draft.number });
      }
      expect(await guardadas()).toBe(antes - 1);
    }
  });

  it('o pedido original ainda em andamento: o reenvio espera por ele, mesmo que a espera seja encerrada logo em seguida', async () => {
    const corpo = await corpoDeProdutos();
    const antes = await guardadas();
    // Segura o número da espera: as duas gravações param no mesmo ponto, já
    // depois da consulta que procura o pedido repetido.
    const trava = db.createQueryRunner();
    await trava.connect();
    await trava.startTransaction();
    await trava.query(`SELECT 1 FROM sale_draft_counters WHERE tenant_id = $1 FOR UPDATE`, [est.tenantId]);
    const paradas = async () => contar(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%sale_draft_counters%'`, []);
    // Encerra assim que o original responde, antes de o reenvio terminar.
    const encerrado = guardar(dina, corpo).then(async (r) => {
      if (r.created) await descartar(olga, r.draft);
      return r;
    });
    const reenvio = guardar(dina, corpo).then(async (r) => {
      if (r.created) await descartar(olga, r.draft);
      return r;
    });
    for (let i = 0; i < 100 && (await paradas()) < 2; i++) await new Promise((ok) => setTimeout(ok, 50));
    expect(await paradas()).toBe(2);
    await trava.commitTransaction();
    await trava.release();
    const fim = await Promise.allSettled([encerrado, reenvio]);
    expect(fim.filter((r) => r.status === 'fulfilled' && r.value.created)).toHaveLength(1);
    expect(await guardadas()).toBe(antes);
    expect(await codigoDe(guardar(dina, corpo))).toBe('ESPERA_ENCERRADA');
  });

  it('sem a permissão de vender agora, o reenvio é recusado antes de dizer qualquer coisa da espera', async () => {
    const corpo = await corpoDeProdutos();
    const original = await guardar(dina, corpo);
    await descartar(olga, original.draft);
    await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = $1 AND permission = 'VENDAS_REGISTRAR'`, [dina.membershipId]);
    try {
      expect(await statusDe(guardar(dina, corpo))).toBe(403);
    } finally {
      await v.q(`INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_REGISTRAR', 'GRANTED')`, [
        novoId(),
        est.tenantId,
        dina.membershipId,
      ]);
    }
  });

  it('migration: a espera já guardada antes dela também é reconhecida depois de encerrada', async () => {
    const corpo = await corpoDeProdutos();
    const { draft } = await guardar(dina, corpo);
    const migration = new SaleDraftRequests1795651200000();
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await migration.down(runner);
      await migration.up(runner);
      const linhas = (await runner.query(`SELECT draft_id, number, outcome FROM sale_draft_requests WHERE request_key = $1`, [corpo.requestKey])) as unknown[];
      expect(linhas).toEqual([{ draft_id: draft.id, number: draft.number, outcome: null }]);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    // Guardada por uma API anterior, sem a linha do pedido: encerrar a grava.
    await v.q(`DELETE FROM sale_draft_requests WHERE draft_id = $1`, [draft.id]);
    await descartar(olga, draft);
    expect(await recusa(guardar(dina, corpo))).toMatchObject({ code: 'ESPERA_ENCERRADA', outcome: 'DESCARTADA' });
  });

  it('remover o acesso de quem guardou não fica preso aos pedidos já encerrados', async () => {
    const temporaria = await criar('Tina', ['VENDAS_REGISTRAR']);
    const { draft } = await guardar(temporaria, await corpoDeProdutos());
    await descartar(olga, draft);
    await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = $1`, [temporaria.membershipId]);
    await v.q(`DELETE FROM memberships WHERE id = $1`, [temporaria.membershipId]);
    expect(await contar(`SELECT count(*)::int AS n FROM sale_draft_requests WHERE draft_id = $1`, [draft.id])).toBe(0);
  });
});
