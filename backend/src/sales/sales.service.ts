// Vendas (adicional VENDAS, docs/plans/vendas-v1.md): catálogo e busca de
// cliente para a nova venda, registro, consultas e cancelamento.
// Recebimentos: sale-payments.service.ts.
//
// ACESSO (sales-access.ts): nova venda (catálogo, busca, registrar) exige
// VENDAS e ESTOQUE; a manutenção das vendas registradas (consultar,
// cancelar) não exige recurso, só a validade do acesso. Autorização sempre
// antes de ler ou gravar, inclusive no reenvio, e de novo dentro da
// transação.
//
// REGISTRO (uma transação): trava o cliente (`FOR SHARE`, contra a
// unificação) e os produtos por ordem de id (`FOR UPDATE`, contra outra venda,
// movimentação ou conferência), confere finalidade, arquivamento, unidade,
// preço e saldo de TODOS, e grava a venda, uma `SAIDA_VENDA` com `sale_id`
// por item, os itens (nome, unidade e preço congelados) e a auditoria. Um
// item recusado recusa tudo. Total e linhas calculados aqui (sale-math.ts);
// o banco confere a linha (`ck_sale_items_line`) e a soma no commit
// (`ck_sales_consistency`).
//
// REENVIO: a mesma `requestKey` com a mesma venda devolve a original; com
// outra venda, 409 `CHAVE_REUTILIZADA` sem gravar.
//
// A RECEBER (docs/plans/permissoes-individuais.md, seção 2.5): a lista das
// vendas elegíveis no alcance de receber (`receivableScope`) e o detalhe
// limitado de quem só recebe, sem a consulta geral (sales-receivable.ts).
//
// CANCELAMENTO (integral, motivo e senha confirmada há pouco): trava a
// venda, confere de quem ela é (`canCancelSale`: a de outra pessoa exige a
// consulta geral; fora do alcance, 404 como na consulta), recusa com recebimento ativo (409 `RECEBIMENTO_ATIVO`), marca a
// venda como cancelada e, em seguida, lança um `ESTORNO` por item com o mesmo
// `sale_id`, inclusive de produto arquivado (que continua arquivado). O
// gatilho `stock_movements_sale_link` só aceita esse estorno com a venda já
// cancelada na transação. Repetir com o mesmo motivo devolve a venda
// cancelada, sem novo lançamento; com outro motivo, 409 `JA_CANCELADA`.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import { requireRecentReauth } from '../accounts/reauth.js';
import type { ApprovalDto } from '../approvals/approval.dto.js';
import {
  autorizacaoInvalida,
  autorizacaoNaoSeAplica,
  autorizadoPor,
  confirmarAutorizadorNaTransacao,
  verificarAutorizador,
  type ApprovalContext,
  type VerifiedApprover,
} from '../approvals/approval-verification.js';
import { isUniqueViolation } from '../auth/unique-violation.js';
import { actionMode, needsApproval, type ActionPolicy } from '../common/approval-access.js';
import { dataLocalDe } from '../availability/time-zone.js';
import { linhasDe } from '../common/linhas-de.js';
import { resolveAuthorizedTenant, type AuthorizedTenant, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import { canViewConsumers } from '../consumers/consumer-access.js';
import { clienteUnificado, principalDoErroDeUnificado } from '../consumers/consumer-rules.js';
import { FORMATO_DO_DOCUMENTO, normalizarDocumento } from '../consumers/consumer-tax-document.js';
import { mesDaData } from '../dashboard/dashboard-period.js';
import { generateId } from '../entities/common/generate-id.js';
import type { AccessSubject } from '../common/access-evaluation.js';
import { SALE_ACTIVE_PAYMENT_CONSTRAINT } from '../migrations/1794614400000-SalesModule.js';
import { canViewStock } from '../stock/stock-access.js';
import {
  CHAVE_EM_USO,
  CHAVE_REUTILIZADA,
  LIMITE_DA_PAGINA,
  codificarCursor,
  conflito,
  decodificarCursor,
  iso,
  literalDeLike,
  nomeContemSemAcento,
  numero,
  termoDeBusca,
} from '../stock/stock-common.js';
import { registrarMovimentacao, travarProduto, type ProdutoTravado } from '../stock/stock-ledger.js';
import type { StockUnit } from '../stock/stock-quantity.js';
import {
  SALES_FORBIDDEN_MESSAGE,
  SALES_MAINTENANCE_FEATURES,
  SALES_NEW_SALE_FEATURES,
  canAccessSalesHistory,
  canCancelSale,
  canCancelSales,
  canOverrideSalePrice,
  canReceiveSales,
  canRegisterSales,
  canTypeSales,
  canViewAllSales,
  inReceivableScope,
  receivableScope,
} from './sales-access.js';
import {
  SELECT_A_RECEBER,
  VENDA_A_RECEBER_SQL,
  condicaoDoAlcance,
  detalheLimitado,
  toReceivableView,
  type ReceivableRow,
  type ReceivableSaleView,
} from './sales-receivable.js';
import { totalDaLinha } from './sale-math.js';
import { impressaoDaVenda, impressaoDaVendaDigitada, mesmoMotivo } from './sale-request-fingerprint.js';
import { TYPED_SALE_DEFAULT_DESCRIPTION } from '../migrations/1795305600000-TypedSale.js';
import type {
  CancelSaleDto,
  CreateSaleDto,
  CreateTypedSaleDto,
  PurchaseListQueryDto,
  ReceivableListQueryDto,
  SaleCatalogQueryDto,
  SaleListQueryDto,
} from './sales.dto.js';
import {
  SELECT_RESUMO,
  VENDA_NAO_ENCONTRADA,
  fusoDoEstabelecimento,
  toSummaryView,
  vendaPorId,
  type ResumoRow,
  type SaleSummaryView,
  type SaleView,
} from './sales-views.js';
import { caixaAbertoOpcional, controleDeCaixa } from '../cash/cash-control.js';
import { consumirEspera, ehEsperaNaoEncontrada, type EsperaTravada } from './sale-drafts.js';

type Politica = (subject: AccessSubject, overrides: readonly PermissionOverrideLike[]) => boolean;

/** Teto da busca de clientes da venda (a rota nunca vira lista de clientes). */
export const LIMITE_DA_BUSCA_DE_CLIENTES = 20;

export interface CatalogItemView {
  id: string;
  name: string;
  unit: StockUnit;
  /** Sempre maior que zero: produto sem preço de venda não entra no
   * catálogo (CATALOGO_VISIVEL). O tipo continua o do cadastro. */
  salePriceCents: number | null;
  available: boolean;
  /** Só para quem tem `ESTOQUE_VISUALIZAR`. */
  balanceMilli?: number;
  /** Onde o produto está no estoque (o caminho mostrado na busca). */
  category: { id: string; name: string };
  subcategory: { id: string; name: string } | null;
}

/** Categorias do Balcão: só as que têm produto visível no catálogo, com as
 * subcategorias na mesma regra, em ordem alfabética. `withoutSubcategoryCount`
 * conta os produtos da categoria sem subcategoria ("Sem subcategoria"). */
export interface CatalogCategoryView {
  id: string;
  name: string;
  productCount: number;
  withoutSubcategoryCount: number;
  subcategories: { id: string; name: string; productCount: number }[];
}

/** O cadastro permite vender no Balcão (sem a marcação do PDV, que a retomada
 * da espera explica à parte; sale-drafts.service.ts): produto não arquivado,
 * de venda ou ambos, COM PREÇO DE VENDA maior que zero
 * (decisão de 02/12/2026: produto sem preço fica só no Estoque, onde o preço é
 * cadastrado, inclusive para quem altera preço), com categoria e subcategoria
 * não arquivadas. Todo produto tem categoria (`category_id NOT NULL`); sem
 * subcategoria, aparece na categoria e em "Sem subcategoria". */
export const CADASTRO_VENDAVEL: readonly string[] = [
  'p.archived_at IS NULL',
  `p.purpose IN ('VENDA', 'AMBOS')`,
  'p.sale_price_cents > 0',
  'c.archived_at IS NULL',
  '(p.subcategory_id IS NULL OR sc.archived_at IS NULL)',
];
/** O que o catálogo do Balcão mostra, a mesma regra na lista, na busca, nas
 * categorias e nas contagens: cadastro vendável e "Disponível no PDV". */
const CATALOGO_VISIVEL: readonly string[] = ['p.tenant_id = $1', 'p.pdv_available', ...CADASTRO_VENDAVEL];
const CATALOGO_FROM = `
  FROM stock_products p
  JOIN stock_categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id
  LEFT JOIN stock_subcategories sc ON sc.tenant_id = p.tenant_id AND sc.id = p.subcategory_id`;

export interface SaleConsumerOption {
  id: string;
  name: string;
  /** Os quatro últimos dígitos do telefone; nunca o telefone inteiro. */
  phoneLast4: string | null;
}

export function autorizarVendas(
  manager: EntityManager,
  userId: string,
  tenantId: string,
  permitido: Politica,
  recurso: typeof SALES_NEW_SALE_FEATURES | typeof SALES_MAINTENANCE_FEATURES,
): Promise<AuthorizedTenant> {
  return resolveAuthorizedTenant(manager, userId, tenantId, { permitido, mensagemProibido: SALES_FORBIDDEN_MESSAGE, recurso });
}

const ov = (a: AuthorizedTenant) => a.overrides ?? [];

/** Cancelar a venda registrada por `donoDaVenda`, para a pessoa `quem` (a
 * de outra pessoa exige a consulta geral). */
const politicaDoCancelamento =
  (donoDaVenda: string, quem: string): ActionPolicy =>
  (s, o) =>
    canCancelSale(s, o, { ownSale: donoDaVenda === quem });

/** Entra no caminho com autorização: quem cancela diretamente (para ouvir
 * que a autorização não se aplica) ou em "somente com autorização". */
const podeCancelarComAutorizacao: Politica = (s, o) => canCancelSales(s, o) || needsApproval(s, o, 'VENDAS_CANCELAR', canCancelSales);

function contextoDoPreco(tenantId: string, executorMembershipId: string, executorUserId: string): ApprovalContext {
  return {
    tenantId,
    executor: { userId: executorUserId, membershipId: executorMembershipId },
    action: 'VENDAS_ALTERAR_PRECO',
    policyFor: () => canOverrideSalePrice,
  };
}

function contextoDoCancelamento(tenantId: string, executorMembershipId: string, executorUserId: string, donoDaVenda: string): ApprovalContext {
  return {
    tenantId,
    executor: { userId: executorUserId, membershipId: executorMembershipId },
    action: 'VENDAS_CANCELAR',
    policyFor: (autorizador) => politicaDoCancelamento(donoDaVenda, autorizador),
  };
}

/** Período local (inclusivo) da consulta; sem as duas datas, o mês corrente. */
export function periodoDaConsulta(query: { from?: string; to?: string }, timezone: string, now: Date) {
  return query.from && query.to ? { from: query.from, to: query.to } : mesDaData(dataLocalDe(now, timezone));
}

@Injectable()
export class SalesService {
  constructor(private readonly dataSource: DataSource) {}

  /** Produtos de venda ativos, com preço sugerido e disponibilidade; saldo
   * numérico só para quem consulta o estoque. Nunca mínimo, histórico,
   * produto de consumo interno nem categoria arquivada. */
  async catalog(userId: string, tenantId: string, query: SaleCatalogQueryDto): Promise<{ products: CatalogItemView[]; showsBalance: boolean; nextCursor: string | null }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canRegisterSales, SALES_NEW_SALE_FEATURES);
    const veSaldo = canViewStock(a.subject, ov(a));
    const params: unknown[] = [a.tenantId];
    const parametro = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const filtros: string[] = [...CATALOGO_VISIVEL];
    // Sem diferenciar maiúsculas nem acentos, em qualquer locale do banco.
    if (query.q) filtros.push(nomeContemSemAcento('p.name', parametro(literalDeLike(query.q))));
    if (query.categoryId) filtros.push(`p.category_id = ${parametro(query.categoryId)}`);
    if (query.subcategoryId) filtros.push(`p.subcategory_id = ${parametro(query.subcategoryId)}`);
    if (query.withoutSubcategory) filtros.push('p.subcategory_id IS NULL');
    const cursor = decodificarCursor(query.cursor, 2);
    if (cursor) filtros.push(`(lower(p.name), p.id) > (${parametro(cursor[0])}, ${parametro(cursor[1])})`);
    const linhas = linhasDe<{
      id: string;
      name: string;
      sort_name: string;
      unit: StockUnit;
      sale_price_cents: string | null;
      balance_milli: string;
      category_id: string;
      category_name: string;
      subcategory_id: string | null;
      subcategory_name: string | null;
    }>(
      await manager.query(
        `SELECT p.id, p.name, lower(p.name) AS sort_name, p.unit, p.sale_price_cents::text AS sale_price_cents,
                p.balance_milli::text AS balance_milli, c.id AS category_id, c.name AS category_name,
                sc.id AS subcategory_id, sc.name AS subcategory_name
          ${CATALOGO_FROM}
          WHERE ${filtros.join(' AND ')}
          ORDER BY lower(p.name), p.id
          LIMIT ${LIMITE_DA_PAGINA + 1}`,
        params,
      ),
    );
    const pagina = linhas.slice(0, LIMITE_DA_PAGINA);
    const ultimo = pagina.at(-1);
    return {
      products: pagina.map((l) => {
        const saldo = numero(l.balance_milli);
        return {
          id: l.id,
          name: l.name,
          unit: l.unit,
          salePriceCents: l.sale_price_cents === null ? null : numero(l.sale_price_cents),
          available: saldo > 0,
          ...(veSaldo ? { balanceMilli: saldo } : {}),
          category: { id: l.category_id, name: l.category_name },
          subcategory: l.subcategory_id && l.subcategory_name ? { id: l.subcategory_id, name: l.subcategory_name } : null,
        };
      }),
      showsBalance: veSaldo,
      nextCursor: linhas.length > LIMITE_DA_PAGINA && ultimo ? codificarCursor([ultimo.sort_name, ultimo.id]) : null,
    };
  }

  /** Categorias e subcategorias do Balcão, com a mesma regra do catálogo e a
   * mesma permissão: nunca um filtro vazio. */
  async catalogCategories(userId: string, tenantId: string): Promise<{ categories: CatalogCategoryView[] }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canRegisterSales, SALES_NEW_SALE_FEATURES);
    const linhas = linhasDe<{ category_id: string; category_name: string; subcategory_id: string | null; subcategory_name: string | null; n: number }>(
      await manager.query(
        `SELECT c.id AS category_id, c.name AS category_name, sc.id AS subcategory_id, sc.name AS subcategory_name, count(*)::int AS n
          ${CATALOGO_FROM}
          WHERE ${CATALOGO_VISIVEL.join(' AND ')}
          GROUP BY c.id, c.name, sc.id, sc.name
          ORDER BY lower(c.name), c.id, lower(sc.name) NULLS LAST, sc.id`,
        [a.tenantId],
      ),
    );
    const categorias: CatalogCategoryView[] = [];
    for (const l of linhas) {
      let c = categorias.at(-1);
      if (!c || c.id !== l.category_id) {
        c = { id: l.category_id, name: l.category_name, productCount: 0, withoutSubcategoryCount: 0, subcategories: [] };
        categorias.push(c);
      }
      c.productCount += l.n;
      if (l.subcategory_id && l.subcategory_name) c.subcategories.push({ id: l.subcategory_id, name: l.subcategory_name, productCount: l.n });
      else c.withoutSubcategoryCount += l.n;
    }
    return { categories: categorias };
  }

  /** Busca limitada de clientes para a venda: por nome (sem maiúsculas nem
   * acentos, em qualquer locale), pelos quatro últimos dígitos do telefone ou
   * pelo CPF/CNPJ completo; devolve id, nome e os quatro dígitos, só de
   * cadastros ativos. Nunca e-mail, telefone inteiro, documento nem
   * histórico. A tela escolhe por toque e envia o id; nada é escolhido
   * sozinho. */
  async searchConsumers(userId: string, tenantId: string, q: string): Promise<{ consumers: SaleConsumerOption[] }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canRegisterSales, SALES_NEW_SALE_FEATURES);
    const params: unknown[] = [a.tenantId];
    const parametro = (v: unknown) => `$${params.push(v)}`;
    const condicoes = [nomeContemSemAcento('name', parametro(literalDeLike(q)))];
    if (/^\d{4}$/.test(q)) condicoes.push(`right(whatsapp_normalized, 4) = ${parametro(q)}`);
    const documento = normalizarDocumento(q);
    if (FORMATO_DO_DOCUMENTO.test(documento)) condicoes.push(`tax_document = ${parametro(documento)}`);
    const linhas = linhasDe<{ id: string; name: string; last4: string | null }>(
      await manager.query(
        `SELECT id, name, right(whatsapp_normalized, 4) AS last4 FROM consumers
          WHERE tenant_id = $1 AND merged_into_consumer_id IS NULL AND (${condicoes.join(' OR ')})
          ORDER BY lower(name), id
          LIMIT ${LIMITE_DA_BUSCA_DE_CLIENTES}`,
        params,
      ),
    );
    return {
      consumers: linhas.map((l) => ({ id: l.id, name: l.name, phoneLast4: l.last4 && /^\d{4}$/.test(l.last4) ? l.last4 : null })),
    };
  }

  async create(userId: string, tenantId: string, dto: CreateSaleDto, now = new Date()): Promise<{ created: boolean; sale: SaleView }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canRegisterSales, SALES_NEW_SALE_FEATURES);
    const impressao = impressaoDaVenda(dto);
    const repetida = await this.repeticao(manager, a.tenantId, userId, dto.requestKey, impressao);
    if (repetida) return { created: false, sale: repetida };
    // Preço com autorização (seção 3.3): quem autoriza e a senha são
    // conferidos antes das travas; a venda confere de novo, com os produtos
    // travados, que algum preço difere do sugerido.
    let aprovado: VerifiedApprover | null = null;
    if (dto.approval) {
      if (actionMode(a.subject, ov(a), 'VENDAS_ALTERAR_PRECO', canOverrideSalePrice) !== 'COM_AUTORIZACAO') throw autorizacaoNaoSeAplica();
      aprovado = await verificarAutorizador(manager, contextoDoPreco(a.tenantId, a.membershipId, userId), dto.approval, now);
    }
    try {
      const id = await this.dataSource.transaction(async (tx) => {
        const aa = await autorizarVendas(tx, userId, tenantId, canRegisterSales, SALES_NEW_SALE_FEATURES);
        return this.gravarVenda(tx, aa, userId, dto, impressao, now, aprovado);
      });
      return { created: true, sale: await vendaPorId(manager, a.tenantId, id) };
    } catch (error) {
      if (isUniqueViolation(error, 'uq_sales_request_key') || (dto.draft && ehEsperaNaoEncontrada(error))) {
        // O mesmo pedido confirmado ao mesmo tempo (clique duplo, reenvio):
        // o segundo encontra a chave usada ou a espera já apagada pelo
        // primeiro, e devolve a venda gravada.
        const outra = await this.repeticao(manager, a.tenantId, userId, dto.requestKey, impressao);
        if (outra) return { created: false, sale: outra };
        if (!isUniqueViolation(error, 'uq_sales_request_key')) throw error;
        throw CHAVE_EM_USO();
      }
      const principal = principalDoErroDeUnificado(error);
      if (principal !== undefined) throw clienteUnificado(principal);
      throw error;
    }
  }

  private async gravarVenda(
    tx: EntityManager,
    a: AuthorizedTenant,
    userId: string,
    dto: CreateSaleDto,
    impressao: string,
    now: Date,
    aprovado: VerifiedApprover | null,
  ): Promise<string> {
    const t = a.tenantId;
    const veSaldo = canViewStock(a.subject, ov(a));
    if (dto.consumerId) await travarCliente(tx, t, dto.consumerId);
    // Confirmação a partir de uma espera: trava, confere e apaga a espera
    // depois da trava do cliente (seção 3.4). Preços, saldo e permissões são
    // os de agora, pelo caminho de sempre abaixo; uma recusa desfaz tudo e a
    // espera continua guardada.
    const espera = dto.draft ? await consumirEspera(tx, a, 'PRODUTOS', dto.draft, now) : null;

    // Produtos travados por ordem de id: duas vendas com os mesmos produtos
    // fazem fila sem impasse, e a segunda vê o saldo que a primeira deixou.
    const produtos = new Map<string, ProdutoTravado>();
    // Produto de outro estabelecimento ou inexistente: 404 sem ecoar o id.
    for (const productId of dto.items.map((i) => i.productId).sort()) {
      produtos.set(productId, await travarProduto(tx, t, productId));
    }
    const de = (productId: string) => produtos.get(productId)!;
    const recusar = (filtro: (i: CreateSaleDto['items'][number], p: ProdutoTravado) => boolean) =>
      dto.items.filter((i) => filtro(i, de(i.productId)));

    const arquivados = recusar((_, p) => p.archived);
    if (arquivados.length) {
      throw conflito('PRODUTO_ARQUIVADO', 'Um produto da venda foi arquivado. Tire-o da venda.', { products: arquivados.map((i) => ({ productId: i.productId })) });
    }
    const foraDeVenda = recusar((_, p) => p.purpose !== 'VENDA' && p.purpose !== 'AMBOS');
    if (foraDeVenda.length) {
      throw conflito('FINALIDADE_INCOMPATIVEL', 'Um produto da venda não é mais de venda. Tire-o da venda.', {
        products: foraDeVenda.map((i) => ({ productId: i.productId })),
      });
    }
    // Retirado do PDV depois que o produto entrou no carrinho ou na espera:
    // a venda inteira é recusada e a resposta diz qual produto tirar. Vale
    // para todos, inclusive o dono.
    const pausados = recusar((_, p) => !p.pdvAvailable);
    if (pausados.length) {
      throw conflito(
        'PRODUTO_PAUSADO_NO_PDV',
        pausados.length === 1
          ? `"${de(pausados[0].productId).name}" foi retirado do PDV no Estoque. Tire-o da venda ou recoloque-o no PDV.`
          : `${pausados.length} produtos da venda foram retirados do PDV no Estoque. Tire-os da venda ou recoloque-os no PDV.`,
        { products: pausados.map((i) => ({ productId: i.productId, name: de(i.productId).name })) },
      );
    }
    // Preço de venda retirado no Estoque depois que o produto entrou no
    // carrinho: recusa clara, nunca a linha tirada sem aviso (o produto também
    // saiu do catálogo). Vale para quem altera preço.
    const semPreco = recusar((_, p) => p.salePriceCents === null || p.salePriceCents <= 0);
    if (semPreco.length) {
      throw conflito(
        'PRODUTO_SEM_PRECO',
        semPreco.length === 1
          ? `"${de(semPreco[0].productId).name}" está sem preço de venda no Estoque. Tire-o da venda ou cadastre o preço no Estoque.`
          : `${semPreco.length} produtos da venda estão sem preço de venda no Estoque. Tire-os da venda ou cadastre os preços no Estoque.`,
        { products: semPreco.map((i) => ({ productId: i.productId, name: de(i.productId).name })) },
      );
    }
    const unidade = recusar((i, p) => p.unit !== i.expectedUnit);
    if (unidade.length) {
      throw conflito('UNIDADE_ALTERADA', 'A unidade de um produto mudou em outra tela. Recarregue antes de confirmar.', {
        products: unidade.map((i) => ({ productId: i.productId, unit: de(i.productId).unit })),
      });
    }
    const precoMudou = recusar((i, p) => p.salePriceCents !== i.expectedSuggestedPriceCents);
    if (precoMudou.length) {
      throw conflito('PRECO_ALTERADO', 'O preço sugerido de um produto mudou. Confira os preços antes de confirmar.', {
        products: precoMudou.map((i) => ({ productId: i.productId, salePriceCents: de(i.productId).salePriceCents })),
      });
    }
    const precoDiferente = recusar((i, p) => i.unitPriceCents !== p.salePriceCents);
    // A autorização vale só para uma venda com preço diferente e só para
    // quem tem a ação em "somente com autorização".
    const modoDoPreco = actionMode(a.subject, ov(a), 'VENDAS_ALTERAR_PRECO', canOverrideSalePrice);
    if (aprovado && (!precoDiferente.length || modoDoPreco !== 'COM_AUTORIZACAO')) throw autorizacaoNaoSeAplica();
    if (precoDiferente.length && modoDoPreco !== 'DIRETO' && !aprovado) {
      throw new ForbiddenException({
        code: 'PRECO_NAO_AUTORIZADO',
        message: 'Você não tem permissão para vender com preço diferente do sugerido.',
        products: precoDiferente.map((i) => ({ productId: i.productId })),
      });
    }
    // O caixa em que a venda é registrada: o aberto de quem registra, se houver
    // (registrar não exige caixa; seção 4.3). Travado antes de quem autoriza.
    const caixa = (await controleDeCaixa(tx, t, false)) ? await caixaAbertoOpcional(tx, t, a.membershipId) : null;
    if (aprovado) await confirmarAutorizadorNaTransacao(tx, contextoDoPreco(t, a.membershipId, userId), aprovado);
    const semSaldo = recusar((i, p) => p.balanceMilli < i.quantityMilli);
    if (semSaldo.length) {
      throw conflito(
        'SALDO_INSUFICIENTE',
        semSaldo.length === 1
          ? `Saldo insuficiente de "${de(semSaldo[0].productId).name}".`
          : `Saldo insuficiente de ${semSaldo.length} produtos da venda.`,
        {
          products: semSaldo.map((i) => {
            const p = de(i.productId);
            return { productId: p.id, name: p.name, ...(veSaldo ? { balanceMilli: p.balanceMilli } : {}) };
          }),
        },
      );
    }

    const linhas = dto.items.map((i) => ({ ...i, lineTotalCents: totalDaLinha(i.unitPriceCents, i.quantityMilli) }));
    const total = linhas.reduce((s, l) => s + l.lineTotalCents, 0);
    const saleId = generateId();
    await tx.query(
      `INSERT INTO sales (id, tenant_id, consumer_id, total_cents, recorded_by_user_id, recorded_at, request_key, request_fingerprint,
                          price_approved_by_user_id, cash_session_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [saleId, t, dto.consumerId, total, userId, now, dto.requestKey, impressao, aprovado?.userId ?? null, caixa],
    );
    const baixas: string[] = [];
    for (const l of linhas) {
      baixas.push(
        await registrarMovimentacao(tx, {
          tenantId: t,
          produto: de(l.productId),
          kind: 'SAIDA_VENDA',
          deltaMilli: -l.quantityMilli,
          reason: null,
          userId,
          now,
          saleId,
        }),
      );
    }
    for (const [indice, l] of linhas.entries()) {
      const p = de(l.productId);
      await tx.query(
        `INSERT INTO sale_items (id, tenant_id, sale_id, position, product_id, stock_movement_id, product_name, unit,
            quantity_milli, unit_price_cents, suggested_price_cents, line_total_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [generateId(), t, saleId, indice + 1, p.id, baixas[indice], p.name, p.unit, l.quantityMilli, l.unitPriceCents, p.salePriceCents, l.lineTotalCents],
      );
    }
    await recordAudit(
      tx,
      {
        action: 'SALE_RECORDED',
        actor: await loadActor(tx, userId),
        tenantId: t,
        summary: `Venda de ${(total / 100).toFixed(2)} registrada (${linhas.length} ${linhas.length === 1 ? 'item' : 'itens'}).`,
        newData: {
          saleId,
          consumerId: dto.consumerId,
          totalCents: total,
          items: linhas.map((l) => ({
            productId: l.productId,
            quantityMilli: l.quantityMilli,
            unitPriceCents: l.unitPriceCents,
            suggestedPriceCents: de(l.productId).salePriceCents,
            lineTotalCents: l.lineTotalCents,
          })),
          ...(aprovado ? { priceApprovedBy: autorizadoPor(aprovado) } : {}),
          ...daEspera(espera),
        },
      },
      now,
    );
    return saleId;
  }

  /** Venda digitada (docs/plans/pdv-balcao.md, seção 3.3): um valor, com
   * descrição e cliente opcionais, sem produto e sem estoque. Permissão
   * própria (`VENDAS_DIGITAR`), os mesmos recursos da nova venda, o mesmo
   * caixa e a mesma chave de pedido; nunca autorização de preço (não há
   * preço sugerido). Receber, cancelar e estornar seguem as rotas de
   * qualquer venda. */
  async createTyped(userId: string, tenantId: string, dto: CreateTypedSaleDto, now = new Date()): Promise<{ created: boolean; sale: SaleView }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canTypeSales, SALES_NEW_SALE_FEATURES);
    const descricao = dto.description ?? TYPED_SALE_DEFAULT_DESCRIPTION;
    const impressao = impressaoDaVendaDigitada({ consumerId: dto.consumerId, description: descricao, amountCents: dto.amountCents, draft: dto.draft });
    const repetida = await this.repeticao(manager, a.tenantId, userId, dto.requestKey, impressao);
    if (repetida) return { created: false, sale: repetida };
    try {
      const id = await this.dataSource.transaction(async (tx) => {
        const aa = await autorizarVendas(tx, userId, tenantId, canTypeSales, SALES_NEW_SALE_FEATURES);
        return this.gravarVendaDigitada(
          tx,
          aa,
          userId,
          { consumerId: dto.consumerId, descricao, valor: dto.amountCents, chave: dto.requestKey, draft: dto.draft ?? null },
          impressao,
          now,
        );
      });
      return { created: true, sale: await vendaPorId(manager, a.tenantId, id) };
    } catch (error) {
      if (isUniqueViolation(error, 'uq_sales_request_key') || (dto.draft && ehEsperaNaoEncontrada(error))) {
        // O mesmo pedido confirmado ao mesmo tempo (clique duplo, reenvio):
        // o segundo encontra a chave usada ou a espera já apagada pelo
        // primeiro, e devolve a venda gravada.
        const outra = await this.repeticao(manager, a.tenantId, userId, dto.requestKey, impressao);
        if (outra) return { created: false, sale: outra };
        if (!isUniqueViolation(error, 'uq_sales_request_key')) throw error;
        throw CHAVE_EM_USO();
      }
      const principal = principalDoErroDeUnificado(error);
      if (principal !== undefined) throw clienteUnificado(principal);
      throw error;
    }
  }

  private async gravarVendaDigitada(
    tx: EntityManager,
    a: AuthorizedTenant,
    userId: string,
    venda: { consumerId: string | null; descricao: string; valor: number; chave: string; draft: { id: string; version: number } | null },
    impressao: string,
    now: Date,
  ): Promise<string> {
    const t = a.tenantId;
    if (venda.consumerId) await travarCliente(tx, t, venda.consumerId);
    const espera = venda.draft ? await consumirEspera(tx, a, 'DIGITADA', venda.draft, now) : null;
    // O mesmo caixa da venda de produtos: o aberto de quem registra, se houver.
    const caixa = (await controleDeCaixa(tx, t, false)) ? await caixaAbertoOpcional(tx, t, a.membershipId) : null;
    const saleId = generateId();
    await tx.query(
      `INSERT INTO sales (id, tenant_id, kind, consumer_id, total_cents, recorded_by_user_id, recorded_at, request_key, request_fingerprint, cash_session_id)
       VALUES ($1, $2, 'DIGITADA', $3, $4, $5, $6, $7, $8, $9)`,
      [saleId, t, venda.consumerId, venda.valor, userId, now, venda.chave, impressao, caixa],
    );
    // A linha única: sem produto, sem baixa e sem preço sugerido; 1 UN pelo
    // valor (ck_sale_items_kind_columns e ck_sale_items_line).
    await tx.query(
      `INSERT INTO sale_items (id, tenant_id, sale_id, kind, position, product_id, stock_movement_id, product_name, unit,
          quantity_milli, unit_price_cents, suggested_price_cents, line_total_cents)
       VALUES ($1, $2, $3, 'DIGITADA', 1, NULL, NULL, $4, 'UN', 1000, $5, NULL, $5)`,
      [generateId(), t, saleId, venda.descricao, venda.valor],
    );
    await recordAudit(
      tx,
      {
        action: 'SALE_RECORDED',
        actor: await loadActor(tx, userId),
        tenantId: t,
        summary: `Venda digitada de ${(venda.valor / 100).toFixed(2)} registrada.`,
        newData: { saleId, kind: 'DIGITADA', consumerId: venda.consumerId, totalCents: venda.valor, description: venda.descricao, ...daEspera(espera) },
      },
      now,
    );
    return saleId;
  }

  /** Venda já gravada com esta chave por esta pessoa: a mesma venda devolve
   * a original; outra venda, 409. A chave é única por pessoa em qualquer
   * estabelecimento: a usada noutro não devolve aquela venda daqui. */
  private async repeticao(manager: EntityManager, tenantId: string, userId: string, chave: string, impressao: string): Promise<SaleView | null> {
    const [l] = linhasDe<{ id: string; tenant_id: string; request_fingerprint: string }>(
      await manager.query(`SELECT id, tenant_id, request_fingerprint FROM sales WHERE recorded_by_user_id = $1 AND request_key = $2`, [userId, chave]),
    );
    if (!l) return null;
    if (l.tenant_id !== tenantId) throw CHAVE_EM_USO();
    if (l.request_fingerprint !== impressao) throw CHAVE_REUTILIZADA();
    return vendaPorId(manager, tenantId, l.id);
  }

  /** Vendas do período: as próprias (`mine`) ou todas (`all`, consulta
   * geral). O resumo segue o mesmo escopo e o período inteiro. */
  async list(userId: string, tenantId: string, query: SaleListQueryDto, now = new Date()) {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(
      manager,
      userId,
      tenantId,
      query.scope === 'all' ? canViewAllSales : canAccessSalesHistory,
      SALES_MAINTENANCE_FEATURES,
    );
    const timezone = await fusoDoEstabelecimento(manager, a.tenantId);
    const periodo = periodoDaConsulta(query, timezone, now);
    const params: unknown[] = [a.tenantId, periodo.from, periodo.to, timezone];
    const parametro = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const escopo = ['s.tenant_id = $1', `(s.recorded_at AT TIME ZONE $4::text)::date BETWEEN $2::date AND $3::date`];
    if (query.scope === 'mine') escopo.push(`s.recorded_by_user_id = ${parametro(userId)}`);
    const filtros = [...escopo];
    if (query.status) filtros.push(`s.status = ${parametro(query.status)}`);
    const cursor = decodificarCursor(query.cursor, 2);
    if (cursor) filtros.push(`(s.recorded_at, s.id) < (${parametro(cursor[0])}::timestamptz, ${parametro(cursor[1])})`);
    const linhas = linhasDe<ResumoRow>(
      await manager.query(
        `${SELECT_RESUMO} WHERE ${filtros.join(' AND ')} ORDER BY s.recorded_at DESC, s.id DESC LIMIT ${LIMITE_DA_PAGINA + 1}`,
        params,
      ),
    );
    const [resumo] = linhasDe<{ ativas: number; vendido: string; canceladas: number }>(
      await manager.query(
        `SELECT count(*) FILTER (WHERE s.status = 'ATIVA')::int AS ativas,
                COALESCE(sum(s.total_cents) FILTER (WHERE s.status = 'ATIVA'), 0)::text AS vendido,
                count(*) FILTER (WHERE s.status = 'CANCELADA')::int AS canceladas
           FROM sales s WHERE ${escopo.join(' AND ')}`,
        params.slice(0, query.scope === 'mine' ? 5 : 4),
      ),
    );
    const pagina = linhas.slice(0, LIMITE_DA_PAGINA);
    const ultimo = pagina.at(-1);
    return {
      scope: query.scope,
      timezone,
      period: periodo,
      /** Valor vendido não é dinheiro recebido: o recebido está em
       * `GET sales/payments`. */
      summary: { activeSales: resumo.ativas, soldCents: numero(resumo.vendido), cancelledSales: resumo.canceladas },
      sales: pagina.map(toSummaryView),
      nextCursor: linhas.length > LIMITE_DA_PAGINA && ultimo ? codificarCursor([iso(ultimo.recorded_at)!, ultimo.id]) : null,
    };
  }

  /** Lista "A receber": vendas ATIVAS sem recebimento ativo, no alcance de
   * receber desta pessoa, da mais recente para a mais antiga. Busca pelo
   * nome do cliente ou pelo identificador da venda (inteiro ou parte), só
   * dentro do alcance. Sem recurso, como a manutenção das vendas:
   * retirar VENDAS não prende o recebimento das vendas já registradas. */
  async receivable(
    userId: string,
    tenantId: string,
    query: ReceivableListQueryDto,
  ): Promise<{ sales: ReceivableSaleView[]; nextCursor: string | null }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canReceiveSales, SALES_MAINTENANCE_FEATURES);
    const params: unknown[] = [a.tenantId];
    const parametro = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const alcance = condicaoDoAlcance(receivableScope(a.subject, ov(a)), () => parametro(userId));
    if (alcance === null) return { sales: [], nextCursor: null };
    const filtros = ['s.tenant_id = $1', VENDA_A_RECEBER_SQL, alcance];
    if (query.q) {
      const termo = parametro(termoDeBusca(query.q));
      filtros.push(`(c.name ILIKE ${termo} OR s.id ILIKE ${termo})`);
    }
    const cursor = decodificarCursor(query.cursor, 2);
    if (cursor) filtros.push(`(s.recorded_at, s.id) < (${parametro(cursor[0])}::timestamptz, ${parametro(cursor[1])})`);
    const linhas = linhasDe<ReceivableRow>(
      await manager.query(
        `${SELECT_A_RECEBER} WHERE ${filtros.join(' AND ')} ORDER BY s.recorded_at DESC, s.id DESC LIMIT ${LIMITE_DA_PAGINA + 1}`,
        params,
      ),
    );
    const pagina = linhas.slice(0, LIMITE_DA_PAGINA);
    const ultimo = pagina.at(-1);
    return {
      sales: pagina.map(toReceivableView),
      nextCursor: linhas.length > LIMITE_DA_PAGINA && ultimo ? codificarCursor([iso(ultimo.recorded_at)!, ultimo.id]) : null,
    };
  }

  /** Detalhe: a própria venda (com `VENDAS_REGISTRAR`) ou qualquer uma com a
   * consulta geral. Quem só recebe vê o detalhe limitado de uma venda no
   * alcance de receber dele, enquanto ela está na lista "A receber" ou
   * quando ele gravou um recebimento nela (mesmo estornado). Venda que a
   * pessoa não pode ver responde 404. No LEGADO o detalhe limitado nunca é
   * alcançado: receber exige registrar, e receber de outra pessoa exige a
   * consulta geral. */
  async get(userId: string, tenantId: string, saleId: string): Promise<SaleView> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(
      manager,
      userId,
      tenantId,
      (s, o) => canAccessSalesHistory(s, o) || canReceiveSales(s, o),
      SALES_MAINTENANCE_FEATURES,
    );
    const venda = await vendaPorId(manager, a.tenantId, saleId);
    const deQuemPediu = venda.recordedBy.id === userId;
    if ((deQuemPediu && canRegisterSales(a.subject, ov(a))) || canViewAllSales(a.subject, ov(a))) return venda;
    const elegivel = venda.status === 'ATIVA' && venda.activePaymentId === null;
    const recebeu = venda.payments.some((p) => p.recordedBy.id === userId);
    if (inReceivableScope(receivableScope(a.subject, ov(a)), { ownSale: deQuemPediu }) && (elegivel || recebeu)) {
      return detalheLimitado(venda, userId);
    }
    throw VENDA_NAO_ENCONTRADA();
  }

  async cancel(
    userId: string,
    sessionId: string,
    tenantId: string,
    saleId: string,
    dto: CancelSaleDto,
    now = new Date(),
  ): Promise<{ created: boolean; sale: SaleView }> {
    const comAutorizacao = dto.approval !== undefined;
    // Com autorização: quem autoriza e a senha são conferidos antes de
    // qualquer trava (approval-verification.ts). `null`: a venda já está
    // cancelada, e a repetição devolve o registro sem conferir senha.
    const aprovado = dto.approval ? await this.autorizacaoDoCancelamento(userId, tenantId, saleId, dto.approval, now) : null;
    try {
      const r = await this.dataSource.transaction(async (tx) => {
        // Sem autorização, o caminho de sempre: senha recente da própria
        // pessoa e a ação permitida diretamente.
        if (!comAutorizacao) await requireRecentReauth(tx, sessionId, now);
        const a = await autorizarVendas(tx, userId, tenantId, comAutorizacao ? podeCancelarComAutorizacao : canCancelSales, SALES_MAINTENANCE_FEATURES);
        const t = a.tenantId;
        const [venda] = linhasDe<{ kind: string; status: string; cancel_reason: string | null; total_cents: string; recorded_by_user_id: string }>(
          await tx.query(
            `SELECT kind, status, cancel_reason, total_cents::text AS total_cents, recorded_by_user_id
               FROM sales WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [t, saleId],
          ),
        );
        if (!venda) throw VENDA_NAO_ENCONTRADA();
        // A venda de outra pessoa exige a consulta geral: sem ela, a venda não
        // existe para quem pediu (nem a situação dela aparece).
        const modo = actionMode(a.subject, ov(a), 'VENDAS_CANCELAR', politicaDoCancelamento(venda.recorded_by_user_id, userId));
        if (modo === 'BLOQUEADO' || (!comAutorizacao && modo !== 'DIRETO')) throw VENDA_NAO_ENCONTRADA();
        if (venda.status === 'CANCELADA') {
          if (mesmoMotivo(venda.cancel_reason, dto.reason)) return { t, created: false };
          throw conflito('JA_CANCELADA', 'Esta venda já foi cancelada.');
        }
        if (comAutorizacao) {
          if (modo !== 'COM_AUTORIZACAO') throw autorizacaoNaoSeAplica();
          if (!aprovado) throw autorizacaoInvalida();
          await confirmarAutorizadorNaTransacao(tx, contextoDoCancelamento(t, a.membershipId, userId, venda.recorded_by_user_id), aprovado);
        }
        const [ativo] = await tx.query<unknown[]>(
          `SELECT 1 FROM sale_payments WHERE tenant_id = $1 AND sale_id = $2 AND refunded_at IS NULL`,
          [t, saleId],
        );
        if (ativo) throw recebimentoAtivo();
        await tx.query(
          `UPDATE sales SET status = 'CANCELADA', cancelled_at = $3, cancelled_by_user_id = $4, cancel_reason = $5,
                  cancel_approved_by_user_id = $6
            WHERE tenant_id = $1 AND id = $2`,
          [t, saleId, now, userId, dto.reason, aprovado?.userId ?? null],
        );
        // A venda digitada não tem baixa: nada volta ao estoque (o gatilho
        // `sales_consistency` recusa estorno numa venda DIGITADA).
        const baixas = linhasDe<{ id: string; product_id: string; quantity_milli: string }>(
          await tx.query(
            `SELECT id, product_id, quantity_milli::text AS quantity_milli FROM stock_movements
              WHERE tenant_id = $1 AND sale_id = $2 AND kind = 'SAIDA_VENDA' ORDER BY product_id, id`,
            [t, saleId],
          ),
        );
        for (const b of baixas) {
          await registrarMovimentacao(tx, {
            tenantId: t,
            produto: await travarProduto(tx, t, b.product_id),
            kind: 'ESTORNO',
            deltaMilli: numero(b.quantity_milli),
            reason: dto.reason,
            userId,
            now,
            reversesMovementId: b.id,
            saleId,
            devolucaoDeVenda: true,
          });
        }
        await recordAudit(
          tx,
          {
            action: 'SALE_CANCELLED',
            actor: await loadActor(tx, userId),
            tenantId: t,
            summary:
              venda.kind === 'DIGITADA'
                ? `Venda digitada de ${(numero(venda.total_cents) / 100).toFixed(2)} cancelada; nada a devolver ao estoque.`
                : `Venda de ${(numero(venda.total_cents) / 100).toFixed(2)} cancelada; ${baixas.length} ${baixas.length === 1 ? 'item devolvido' : 'itens devolvidos'} ao estoque.`,
            previousData: { saleId, status: 'ATIVA' },
            newData: {
              saleId,
              status: 'CANCELADA',
              reason: dto.reason,
              returnedMovements: baixas.map((b) => b.id),
              ...(aprovado ? { approvedBy: autorizadoPor(aprovado) } : {}),
            },
          },
          now,
        );
        return { t, created: true };
      });
      return { created: r.created, sale: await vendaPorId(this.dataSource.manager, r.t, saleId) };
    } catch (error) {
      if (restricaoDoErro(error) === SALE_ACTIVE_PAYMENT_CONSTRAINT) throw recebimentoAtivo();
      throw error;
    }
  }

  /** Passo 1 da autorização do cancelamento, fora da transação: a pessoa tem
   * a ação em "somente com autorização" para ESTA venda, e quem autoriza é
   * válido. Venda já cancelada: `null` (a repetição não confere senha). */
  private async autorizacaoDoCancelamento(
    userId: string,
    tenantId: string,
    saleId: string,
    approval: ApprovalDto,
    now: Date,
  ): Promise<VerifiedApprover | null> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, podeCancelarComAutorizacao, SALES_MAINTENANCE_FEATURES);
    const [venda] = linhasDe<{ status: string; recorded_by_user_id: string }>(
      await manager.query(`SELECT status, recorded_by_user_id FROM sales WHERE tenant_id = $1 AND id = $2`, [a.tenantId, saleId]),
    );
    if (!venda) throw VENDA_NAO_ENCONTRADA();
    const modo = actionMode(a.subject, ov(a), 'VENDAS_CANCELAR', politicaDoCancelamento(venda.recorded_by_user_id, userId));
    if (modo === 'BLOQUEADO') throw VENDA_NAO_ENCONTRADA();
    if (venda.status === 'CANCELADA') return null;
    if (modo !== 'COM_AUTORIZACAO') throw autorizacaoNaoSeAplica();
    return verificarAutorizador(manager, contextoDoCancelamento(a.tenantId, a.membershipId, userId, venda.recorded_by_user_id), approval, now);
  }

  /** Compras na ficha do cliente: vendas deste cadastro, com consulta geral de
   * vendas E de clientes. Sem recurso: as compras continuam visíveis depois
   * que VENDAS sai. Uma `SAIDA_VENDA` manual antiga não é compra. */
  async purchases(userId: string, tenantId: string, consumerId: string, query: PurchaseListQueryDto) {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(
      manager,
      userId,
      tenantId,
      (role, overrides) => canViewAllSales(role, overrides) && canViewConsumers(role, overrides),
      SALES_MAINTENANCE_FEATURES,
    );
    const [cliente] = linhasDe<{ merged_into_consumer_id: string | null }>(
      await manager.query(`SELECT merged_into_consumer_id FROM consumers WHERE tenant_id = $1 AND id = $2`, [a.tenantId, consumerId]),
    );
    if (!cliente) throw new NotFoundException('Cliente não encontrado.');
    if (cliente.merged_into_consumer_id) throw clienteUnificado(cliente.merged_into_consumer_id);
    const params: unknown[] = [a.tenantId, consumerId];
    const filtros = ['s.tenant_id = $1', 's.consumer_id = $2'];
    const cursor = decodificarCursor(query.cursor, 2);
    if (cursor) {
      params.push(cursor[0], cursor[1]);
      filtros.push(`(s.recorded_at, s.id) < ($3::timestamptz, $4)`);
    }
    const linhas = linhasDe<ResumoRow>(
      await manager.query(`${SELECT_RESUMO} WHERE ${filtros.join(' AND ')} ORDER BY s.recorded_at DESC, s.id DESC LIMIT ${LIMITE_DA_PAGINA + 1}`, params),
    );
    const pagina = linhas.slice(0, LIMITE_DA_PAGINA);
    const ultimo = pagina.at(-1);
    return {
      purchases: pagina.map(toSummaryView) satisfies SaleSummaryView[],
      nextCursor: linhas.length > LIMITE_DA_PAGINA && ultimo ? codificarCursor([iso(ultimo.recorded_at)!, ultimo.id]) : null,
    };
  }
}

/** Cliente da venda: do estabelecimento e ativo, travado contra a unificação
 * (`FOR SHARE`). O gatilho `trg_sales_consumer_active` é a garantia final. */
export async function travarCliente(tx: EntityManager, tenantId: string, consumerId: string): Promise<void> {
  const [c] = linhasDe<{ merged_into_consumer_id: string | null }>(
    await tx.query(`SELECT merged_into_consumer_id FROM consumers WHERE tenant_id = $1 AND id = $2 FOR SHARE`, [tenantId, consumerId]),
  );
  if (!c) throw new NotFoundException({ code: 'CLIENTE_NAO_ENCONTRADO', message: 'Cliente não encontrado.' });
  if (c.merged_into_consumer_id) throw clienteUnificado(c.merged_into_consumer_id);
}

/** A espera de onde a venda saiu, na auditoria da venda. */
function daEspera(espera: EsperaTravada | null): Record<string, unknown> {
  return espera ? { fromDraft: { draftId: espera.id, number: espera.number, createdByMembershipId: espera.createdByMembershipId } } : {};
}

export const recebimentoAtivo = () =>
  conflito('RECEBIMENTO_ATIVO', 'Esta venda tem um recebimento registrado. Estorne o recebimento antes de cancelar a venda.');

/** Nome da restrição de um erro do PostgreSQL (os gatilhos informam a deles). */
export function restricaoDoErro(error: unknown): string | undefined {
  const e = error as { constraint?: string; driverError?: { constraint?: string } };
  return e.driverError?.constraint ?? e.constraint;
}
