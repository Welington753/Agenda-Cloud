// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): guardar, listar,
// retomar, atualizar e descartar. A confirmação é a rota da venda com
// `draft` (sales.service.ts e sale-drafts.ts).
//
// NÃO É VENDA: nada aqui toca estoque, recebimento, caixa, comissão ou
// relatório. Nenhuma reserva: o saldo e a disponibilidade são conferidos de
// novo na retomada (aviso) e na confirmação (recusa).
//
// ACESSO: recurso da nova venda (VENDAS e ESTOQUE) e, em cada espera,
// `canHandleSaleDraft` (o tipo exige a permissão da venda correspondente
// agora; a de outra pessoa, `VENDAS_ESPERA_OUTRAS`; o dono sempre). Fora do
// alcance, 404 `ESPERA_NAO_ENCONTRADA`. Autorização antes de ler ou gravar,
// inclusive no reenvio, e de novo dentro da transação.
//
// CONCORRÊNCIA: cada gravação soma 1 à versão. Atualizar e descartar levam a
// versão lida e travam a espera (`FOR UPDATE`): outra tela que mudou antes
// leva a 409 `ESPERA_ALTERADA`, nunca a uma sobrescrita silenciosa.
//
// REPETIÇÃO: guardar leva a chave do pedido, que fica em
// `sale_draft_requests` mesmo depois que a espera é apagada: o mesmo pedido
// devolve a espera guardada ou, se ela já virou venda ou foi descartada, 409
// `ESPERA_ENCERRADA` com o que houve (nunca outra espera); outro conteúdo com
// a mesma chave, 409 `CHAVE_REUTILIZADA`. Atualizar também: a espera guarda a
// chave e a impressão da última atualização, e o reenvio dela devolve a espera
// como ficou ou o mesmo 409 `ESPERA_ENCERRADA`. Descartar é idempotente pelo estado: a espera já descartada
// responde 404, e nada mais é apagado.
//
// PREÇOS: a espera guarda o preço sugerido visto e o preço digitado (quando
// diferente). Nunca a autorização: na retomada, o preço digitado só volta
// para quem pode alterar o preço agora (direto ou com nova autorização na
// confirmação). Quem não pode, recebe o sugerido atual e o aviso.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import { isUniqueViolation } from '../auth/unique-violation.js';
import { actionMode } from '../common/approval-access.js';
import { linhasDe } from '../common/linhas-de.js';
import type { AuthorizedTenant } from '../common/tenant-authorization.js';
import { clienteUnificado, principalDoErroDeUnificado } from '../consumers/consumer-rules.js';
import { generateId } from '../entities/common/generate-id.js';
import { SALE_KINDS, type SaleKind } from '../migrations/1795305600000-TypedSale.js';
import { SALE_DRAFT_REQUEST_KEY_CONSTRAINT, type SaleDraftOutcome } from '../migrations/1795651200000-SaleDraftRequests.js';
import { canViewStock } from '../stock/stock-access.js';
import { CHAVE_EM_USO, CHAVE_REUTILIZADA, iso, numero } from '../stock/stock-common.js';
import type { StockUnit } from '../stock/stock-quantity.js';
import { totalDaLinha } from './sale-math.js';
import { ehEsperaNaoEncontrada, encerrarEspera, esperaAlterada, esperaEncerrada, esperaNaoEncontrada, travarEspera } from './sale-drafts.js';
import { impressaoDaEspera } from './sale-request-fingerprint.js';
import {
  SALES_NEW_SALE_FEATURES,
  canHandleSaleDraft,
  canOverrideSalePrice,
  canRegisterSales,
  canTypeSales,
  canUseSaleDrafts,
} from './sales-access.js';
import type { CreateSaleDraftDto, DiscardSaleDraftDto, UpdateSaleDraftDto } from './sales.dto.js';
import { CADASTRO_VENDAVEL, autorizarVendas, travarCliente } from './sales.service.js';

/** Teto da lista de esperas no alcance de quem pede. */
export const LIMITE_DA_LISTA_DE_ESPERAS = 500;

/** Uma espera na lista ("Espera 3"). `own`: guardada por quem pede. O total é
 * o guardado (preço digitado ou o sugerido visto), só para reconhecer a
 * espera; o da venda é o da confirmação. */
export interface SaleDraftSummaryView {
  id: string;
  number: number;
  kind: SaleKind;
  version: number;
  own: boolean;
  createdBy: { name: string };
  updatedBy: { name: string };
  createdAt: string;
  updatedAt: string;
  consumer: { id: string; name: string } | null;
  itemCount: number;
  totalCents: number | null;
  description: string | null;
}

/** Mudança desde a espera, mostrada na retomada. */
export type SaleDraftChangeCode =
  | 'PRECO_ALTERADO'
  | 'PRODUTO_INDISPONIVEL'
  | 'PRODUTO_PAUSADO_NO_PDV'
  | 'UNIDADE_ALTERADA'
  | 'SALDO_INSUFICIENTE'
  | 'PRECO_DIGITADO_DESCARTADO'
  | 'PRECO_DIGITADO_COM_AUTORIZACAO';

export interface SaleDraftChange {
  productId: string;
  name: string;
  code: SaleDraftChangeCode;
  fromCents?: number | null;
  toCents?: number | null;
}

/** Linha da espera retomada, com o produto como está agora. */
export interface SaleDraftLineView {
  productId: string;
  name: string;
  /** Unidade atual do produto. */
  unit: StockUnit;
  quantityMilli: number;
  /** Preço sugerido visto ao guardar. */
  savedSuggestedPriceCents: number | null;
  /** Preço sugerido atual (o que a confirmação confere). */
  salePriceCents: number | null;
  /** Preço digitado guardado: só volta para quem pode alterar o preço agora. */
  manualPriceCents: number | null;
  /** Produto ainda no catálogo do Balcão (não arquivado, de venda, com preço,
   * categoria ativa e disponível no PDV). */
  visible: boolean;
  /** Saldo suficiente para a quantidade guardada agora (sem reserva). */
  enough: boolean;
  /** Só para quem consulta o estoque. */
  balanceMilli?: number;
  category: { id: string; name: string };
  subcategory: { id: string; name: string } | null;
}

export interface SaleDraftView extends SaleDraftSummaryView {
  consumer: { id: string; name: string; phoneLast4: string | null } | null;
  lines: SaleDraftLineView[];
  amountCents: number | null;
  changes: SaleDraftChange[];
}

const SELECT_ESPERA = `
  SELECT d.id, d.number, d.kind, d.version, d.created_by_membership_id, d.created_at, d.updated_at,
         d.description, d.amount_cents::text AS amount_cents,
         cu.name AS created_by_name, uu.name AS updated_by_name,
         c.id AS consumer_id, c.name AS consumer_name, right(c.whatsapp_normalized, 4) AS consumer_last4,
         (SELECT count(*)::int FROM sale_draft_lines l WHERE l.tenant_id = d.tenant_id AND l.draft_id = d.id) AS line_count,
         (SELECT CASE WHEN bool_and(COALESCE(l.manual_price_cents, l.suggested_price_cents) IS NOT NULL)
                      THEN sum((COALESCE(l.manual_price_cents, l.suggested_price_cents) * l.quantity_milli + 500) / 1000)
                 END::text
            FROM sale_draft_lines l WHERE l.tenant_id = d.tenant_id AND l.draft_id = d.id) AS lines_total
    FROM sale_drafts d
    JOIN memberships cm ON cm.tenant_id = d.tenant_id AND cm.id = d.created_by_membership_id
    JOIN users cu ON cu.id = cm.user_id
    JOIN memberships um ON um.tenant_id = d.tenant_id AND um.id = d.updated_by_membership_id
    JOIN users uu ON uu.id = um.user_id
    LEFT JOIN consumers c ON c.tenant_id = d.tenant_id AND c.id = d.consumer_id`;

interface EsperaRow {
  id: string;
  number: number;
  kind: SaleKind;
  version: number;
  created_by_membership_id: string;
  created_at: Date;
  updated_at: Date;
  description: string | null;
  amount_cents: string | null;
  created_by_name: string;
  updated_by_name: string;
  consumer_id: string | null;
  consumer_name: string | null;
  consumer_last4: string | null;
  line_count: number;
  lines_total: string | null;
}

function resumo(l: EsperaRow, membershipId: string): SaleDraftSummaryView {
  const digitada = l.kind === 'DIGITADA';
  return {
    id: l.id,
    number: Number(l.number),
    kind: l.kind,
    version: Number(l.version),
    own: l.created_by_membership_id === membershipId,
    createdBy: { name: l.created_by_name },
    updatedBy: { name: l.updated_by_name },
    createdAt: iso(l.created_at)!,
    updatedAt: iso(l.updated_at)!,
    consumer: l.consumer_id && l.consumer_name ? { id: l.consumer_id, name: l.consumer_name } : null,
    itemCount: digitada ? 1 : Number(l.line_count),
    totalCents: digitada ? numero(l.amount_cents!) : l.lines_total === null ? null : numero(l.lines_total),
    description: l.description,
  };
}

function conteudoDe(dto: CreateSaleDraftDto | UpdateSaleDraftDto): Parameters<typeof impressaoDaEspera>[0] {
  return dto.kind === 'PRODUTOS'
    ? { kind: 'PRODUTOS', consumerId: dto.consumerId, items: dto.items }
    : { kind: 'DIGITADA', consumerId: dto.consumerId, description: dto.description, amountCents: dto.amountCents };
}

const politicaDoTipo = (kind: SaleKind) => (kind === 'DIGITADA' ? canTypeSales : canRegisterSales);

@Injectable()
export class SaleDraftsService {
  constructor(private readonly dataSource: DataSource) {}

  /** As esperas no alcance de quem pede, das mais antigas para as mais
   * novas. Sem paginação: a espera é um carrinho guardado, não um histórico.
   * O limite protege a resposta e conta só o que a pessoa alcança (as de
   * outras pessoas nunca escondem as próprias); passando dele, ficam as mais
   * novas, para a recém-guardada sempre aparecer. */
  async list(userId: string, tenantId: string): Promise<{ drafts: SaleDraftSummaryView[] }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canUseSaleDrafts, SALES_NEW_SALE_FEATURES);
    const o = a.overrides ?? [];
    // O alcance de cada tipo, pela mesma regra da espera avulsa.
    const tipos = (ownDraft: boolean) => SALE_KINDS.filter((kind) => canHandleSaleDraft(a.subject, o, { kind, ownDraft }));
    const linhas = linhasDe<EsperaRow>(
      await manager.query(
        `${SELECT_ESPERA}
          WHERE d.tenant_id = $1
            AND d.kind = ANY(CASE WHEN d.created_by_membership_id = $2 THEN $3::varchar[] ELSE $4::varchar[] END)
          ORDER BY d.created_at DESC, d.id DESC LIMIT ${LIMITE_DA_LISTA_DE_ESPERAS}`,
        [a.tenantId, a.membershipId, tipos(true), tipos(false)],
      ),
    );
    return { drafts: linhas.reverse().map((l) => resumo(l, a.membershipId)) };
  }

  /** Retomar: a espera com cada produto como está agora e a lista do que
   * mudou desde que foi guardada. Não grava nada: a espera continua guardada
   * até a confirmação ou o descarte. */
  async get(userId: string, tenantId: string, draftId: string): Promise<{ draft: SaleDraftView }> {
    const manager = this.dataSource.manager;
    const a = await autorizarVendas(manager, userId, tenantId, canUseSaleDrafts, SALES_NEW_SALE_FEATURES);
    return { draft: await this.ler(manager, a, draftId) };
  }

  async create(userId: string, tenantId: string, dto: CreateSaleDraftDto, now = new Date()): Promise<{ created: boolean; draft: SaleDraftView }> {
    const manager = this.dataSource.manager;
    const politica = politicaDoTipo(dto.kind);
    const a = await autorizarVendas(manager, userId, tenantId, politica, SALES_NEW_SALE_FEATURES);
    const impressao = impressaoDaEspera(conteudoDe(dto));
    const repetida = await this.repeticaoDaCriacao(manager, a, dto.requestKey, impressao);
    if (repetida) return { created: false, draft: repetida };
    conferirPrecoDigitado(a, dto);
    try {
      const id = await this.dataSource.transaction(async (tx) => {
        const aa = await autorizarVendas(tx, userId, tenantId, politica, SALES_NEW_SALE_FEATURES);
        conferirPrecoDigitado(aa, dto);
        if (dto.consumerId) await travarCliente(tx, aa.tenantId, dto.consumerId);
        if (dto.kind === 'PRODUTOS') await conferirProdutos(tx, aa.tenantId, dto.items);
        const [contador] = linhasDe<{ last_number: number }>(
          await tx.query(
            `INSERT INTO sale_draft_counters (tenant_id, last_number) VALUES ($1, 1)
             ON CONFLICT (tenant_id) DO UPDATE SET last_number = sale_draft_counters.last_number + 1
             RETURNING last_number`,
            [aa.tenantId],
          ),
        );
        const novo = generateId();
        // O pedido primeiro: o mesmo pedido em andamento, guardado ou já
        // encerrado para aqui, na chave primária.
        await tx.query(
          `INSERT INTO sale_draft_requests (created_by_membership_id, request_key, tenant_id, request_fingerprint, draft_id, number, kind)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [aa.membershipId, dto.requestKey, aa.tenantId, impressao, novo, contador.last_number, dto.kind],
        );
        await tx.query(
          `INSERT INTO sale_drafts (id, tenant_id, number, kind, created_by_membership_id, updated_by_membership_id, consumer_id,
                                    description, amount_cents, version, request_key, request_fingerprint, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, 1, $9, $10, $11, $11)`,
          [
            novo,
            aa.tenantId,
            contador.last_number,
            dto.kind,
            aa.membershipId,
            dto.consumerId,
            dto.kind === 'DIGITADA' ? dto.description : null,
            dto.kind === 'DIGITADA' ? dto.amountCents : null,
            dto.requestKey,
            impressao,
            now,
          ],
        );
        if (dto.kind === 'PRODUTOS') await gravarLinhas(tx, aa.tenantId, novo, dto.items);
        return novo;
      });
      return { created: true, draft: await this.ler(manager, a, id) };
    } catch (error) {
      // A segunda restrição só falha com uma espera guardada por uma API
      // anterior à tabela dos pedidos.
      const repetido = isUniqueViolation(error, SALE_DRAFT_REQUEST_KEY_CONSTRAINT) || isUniqueViolation(error, 'uq_sale_drafts_request_key');
      // Guardada agora e encerrada por outra pessoa antes desta leitura: o
      // pedido diz o desfecho.
      if (repetido || ehEsperaNaoEncontrada(error)) {
        const outra = await this.repeticaoDaCriacao(manager, a, dto.requestKey, impressao);
        if (outra) return { created: false, draft: outra };
        if (repetido) throw CHAVE_EM_USO();
      }
      const principal = principalDoErroDeUnificado(error);
      if (principal !== undefined) throw clienteUnificado(principal);
      throw error;
    }
  }

  /** Atualizar a espera retomada (o carrinho voltou para a espera com
   * mudanças): a versão lida tem de ser a atual. O tipo não muda. */
  async update(
    userId: string,
    tenantId: string,
    draftId: string,
    dto: UpdateSaleDraftDto,
    now = new Date(),
  ): Promise<{ updated: boolean; draft: SaleDraftView }> {
    const manager = this.dataSource.manager;
    const politica = politicaDoTipo(dto.kind);
    const a = await autorizarVendas(manager, userId, tenantId, politica, SALES_NEW_SALE_FEATURES);
    const impressao = impressaoDaEspera(conteudoDe(dto), { draftId, expectedVersion: dto.expectedVersion });
    conferirPrecoDigitado(a, dto);
    try {
      const repetida = await this.dataSource.transaction(async (tx) => {
        const aa = await autorizarVendas(tx, userId, tenantId, politica, SALES_NEW_SALE_FEATURES);
        conferirPrecoDigitado(aa, dto);
        // Cliente antes da espera: a mesma ordem da unificação.
        if (dto.consumerId) await travarCliente(tx, aa.tenantId, dto.consumerId);
        const espera = await travarEspera(tx, aa, draftId);
        if (espera.kind !== dto.kind) throw esperaNaoEncontrada();
        if (espera.version !== dto.expectedVersion) {
          // O reenvio da mesma atualização (resposta perdida) encontra a
          // própria chave e impressão: devolve a espera como ficou.
          const [ultima] = linhasDe<{ update_request_key: string | null; update_request_fingerprint: string | null }>(
            await tx.query(`SELECT update_request_key, update_request_fingerprint FROM sale_drafts WHERE tenant_id = $1 AND id = $2`, [
              aa.tenantId,
              espera.id,
            ]),
          );
          if (ultima?.update_request_key === dto.requestKey) {
            if (ultima.update_request_fingerprint !== impressao) throw CHAVE_REUTILIZADA();
            return true;
          }
          throw esperaAlterada(espera.version);
        }
        if (dto.kind === 'PRODUTOS') await conferirProdutos(tx, aa.tenantId, dto.items);
        await tx.query(
          `UPDATE sale_drafts
              SET consumer_id = $3, description = $4, amount_cents = $5, version = version + 1, updated_by_membership_id = $6,
                  updated_at = GREATEST($7::timestamptz, created_at), update_request_key = $8, update_request_fingerprint = $9
            WHERE tenant_id = $1 AND id = $2`,
          [
            aa.tenantId,
            espera.id,
            dto.consumerId,
            dto.kind === 'DIGITADA' ? dto.description : null,
            dto.kind === 'DIGITADA' ? dto.amountCents : null,
            aa.membershipId,
            now,
            dto.requestKey,
            impressao,
          ],
        );
        if (dto.kind === 'PRODUTOS') {
          await tx.query(`DELETE FROM sale_draft_lines WHERE tenant_id = $1 AND draft_id = $2`, [aa.tenantId, espera.id]);
          await gravarLinhas(tx, aa.tenantId, espera.id, dto.items);
        }
        return false;
      });
      return { updated: !repetida, draft: await this.ler(manager, a, draftId) };
    } catch (error) {
      if (ehEsperaNaoEncontrada(error)) await this.recusarSeEncerrada(manager, a, dto.kind, draftId);
      const principal = principalDoErroDeUnificado(error);
      if (principal !== undefined) throw clienteUnificado(principal);
      throw error;
    }
  }

  /** Descartar: apaga a espera (sem estoque, caixa ou recebimento a
   * desfazer) e registra quem descartou a espera de quem. */
  async discard(userId: string, tenantId: string, draftId: string, dto: DiscardSaleDraftDto, now = new Date()): Promise<{ discarded: true; id: string }> {
    const manager = this.dataSource.manager;
    await autorizarVendas(manager, userId, tenantId, canUseSaleDrafts, SALES_NEW_SALE_FEATURES);
    await this.dataSource.transaction(async (tx) => {
      const aa = await autorizarVendas(tx, userId, tenantId, canUseSaleDrafts, SALES_NEW_SALE_FEATURES);
      const espera = await travarEspera(tx, aa, draftId);
      if (espera.version !== dto.expectedVersion) throw esperaAlterada(espera.version);
      const [dono] = linhasDe<{ name: string }>(
        await tx.query(`SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND m.id = $2`, [
          aa.tenantId,
          espera.createdByMembershipId,
        ]),
      );
      await encerrarEspera(tx, aa.tenantId, espera.id, 'DESCARTADA', now);
      const propria = espera.createdByMembershipId === aa.membershipId;
      await recordAudit(
        tx,
        {
          action: 'SALE_DRAFT_DISCARDED',
          actor: await loadActor(tx, userId),
          tenantId: aa.tenantId,
          summary: propria ? `Espera ${espera.number} descartada.` : `Espera ${espera.number} de ${dono?.name ?? 'outra pessoa'} descartada.`,
          newData: {
            draftId: espera.id,
            number: espera.number,
            kind: espera.kind,
            createdByMembershipId: espera.createdByMembershipId,
            discardedByMembershipId: aa.membershipId,
            version: espera.version,
          },
        },
        now,
      );
    });
    return { discarded: true, id: draftId };
  }

  /** Atualização de uma espera já encerrada, no alcance de quem pede: 409 com
   * o desfecho. Fora do alcance, nada (quem chama responde 404). */
  private async recusarSeEncerrada(manager: EntityManager, a: AuthorizedTenant, kind: SaleKind, draftId: string): Promise<void> {
    const [l] = linhasDe<{ number: number; outcome: SaleDraftOutcome; created_by_membership_id: string }>(
      await manager.query(
        `SELECT number, outcome, created_by_membership_id FROM sale_draft_requests
          WHERE tenant_id = $1 AND draft_id = $2 AND kind = $3 AND outcome IS NOT NULL`,
        [a.tenantId, draftId, kind],
      ),
    );
    if (l && canHandleSaleDraft(a.subject, a.overrides ?? [], { kind, ownDraft: l.created_by_membership_id === a.membershipId })) {
      throw esperaEncerrada({ number: Number(l.number), outcome: l.outcome });
    }
  }

  /** Espera já guardada com esta chave por este vínculo. Já concluída ou
   * descartada: 409 com o desfecho. `null`: pedido novo. */
  private async repeticaoDaCriacao(manager: EntityManager, a: AuthorizedTenant, chave: string, impressao: string): Promise<SaleDraftView | null> {
    const [l] = linhasDe<{ id: string; request_fingerprint: string }>(
      await manager.query(
        `SELECT id, request_fingerprint FROM sale_drafts WHERE tenant_id = $1 AND created_by_membership_id = $2 AND request_key = $3`,
        [a.tenantId, a.membershipId, chave],
      ),
    );
    if (l) {
      if (l.request_fingerprint !== impressao) throw CHAVE_REUTILIZADA();
      try {
        return await this.ler(manager, a, l.id);
      } catch (error) {
        // Encerrada entre as duas leituras: segue para o desfecho.
        if (!ehEsperaNaoEncontrada(error)) throw error;
      }
    }
    const [pedido] = linhasDe<{ request_fingerprint: string; number: number; outcome: SaleDraftOutcome | null }>(
      await manager.query(
        `SELECT request_fingerprint, number, outcome FROM sale_draft_requests
          WHERE tenant_id = $1 AND created_by_membership_id = $2 AND request_key = $3`,
        [a.tenantId, a.membershipId, chave],
      ),
    );
    if (!pedido?.outcome) return null;
    if (pedido.request_fingerprint !== impressao) throw CHAVE_REUTILIZADA();
    throw esperaEncerrada({ number: Number(pedido.number), outcome: pedido.outcome });
  }

  /** A espera como a retomada mostra, no alcance de quem pede. */
  private async ler(manager: EntityManager, a: AuthorizedTenant, draftId: string): Promise<SaleDraftView> {
    const [l] = linhasDe<EsperaRow>(await manager.query(`${SELECT_ESPERA} WHERE d.tenant_id = $1 AND d.id = $2`, [a.tenantId, draftId]));
    if (!l) throw esperaNaoEncontrada();
    const o = a.overrides ?? [];
    if (!canHandleSaleDraft(a.subject, o, { kind: l.kind, ownDraft: l.created_by_membership_id === a.membershipId })) throw esperaNaoEncontrada();
    const base = resumo(l, a.membershipId);
    const consumer = l.consumer_id && l.consumer_name ? { id: l.consumer_id, name: l.consumer_name, phoneLast4: ultimos4(l.consumer_last4) } : null;
    if (l.kind === 'DIGITADA') {
      return { ...base, consumer, lines: [], amountCents: numero(l.amount_cents!), changes: [] };
    }
    const veSaldo = canViewStock(a.subject, o);
    const modo = actionMode(a.subject, o, 'VENDAS_ALTERAR_PRECO', canOverrideSalePrice);
    const linhas = linhasDe<{
      product_id: string;
      name: string;
      unit: StockUnit;
      saved_unit: StockUnit;
      quantity_milli: string;
      suggested_price_cents: string | null;
      manual_price_cents: string | null;
      sale_price_cents: string | null;
      balance_milli: string;
      sellable: boolean;
      pdv_available: boolean;
      category_id: string;
      category_name: string;
      subcategory_id: string | null;
      subcategory_name: string | null;
    }>(
      await manager.query(
        `SELECT l.product_id, p.name, p.unit, l.unit AS saved_unit, l.quantity_milli::text AS quantity_milli,
                l.suggested_price_cents::text AS suggested_price_cents, l.manual_price_cents::text AS manual_price_cents,
                p.sale_price_cents::text AS sale_price_cents, p.balance_milli::text AS balance_milli,
                COALESCE(${CADASTRO_VENDAVEL.join(' AND ')}, false) AS sellable, p.pdv_available,
                c.id AS category_id, c.name AS category_name, sc.id AS subcategory_id, sc.name AS subcategory_name
           FROM sale_draft_lines l
           JOIN stock_products p ON p.tenant_id = l.tenant_id AND p.id = l.product_id
           JOIN stock_categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id
           LEFT JOIN stock_subcategories sc ON sc.tenant_id = p.tenant_id AND sc.id = p.subcategory_id
          WHERE l.tenant_id = $1 AND l.draft_id = $2
          ORDER BY l.position`,
        [a.tenantId, l.id],
      ),
    );
    const changes: SaleDraftChange[] = [];
    const lines = linhas.map((x): SaleDraftLineView => {
      const atual = x.sale_price_cents === null ? null : numero(x.sale_price_cents);
      const visto = x.suggested_price_cents === null ? null : numero(x.suggested_price_cents);
      const digitado = x.manual_price_cents === null ? null : numero(x.manual_price_cents);
      const quantidade = numero(x.quantity_milli);
      const saldo = numero(x.balance_milli);
      const visible = x.sellable && x.pdv_available;
      const mudanca = (code: SaleDraftChangeCode, extra: Partial<SaleDraftChange> = {}) =>
        changes.push({ productId: x.product_id, name: x.name, code, ...extra });
      if (!x.sellable) mudanca('PRODUTO_INDISPONIVEL');
      else if (!x.pdv_available) mudanca('PRODUTO_PAUSADO_NO_PDV');
      if (x.unit !== x.saved_unit) mudanca('UNIDADE_ALTERADA');
      if (visible && atual !== visto) mudanca('PRECO_ALTERADO', { fromCents: visto, toCents: atual });
      if (visible && saldo < quantidade) mudanca('SALDO_INSUFICIENTE');
      let manual: number | null = null;
      if (digitado !== null) {
        if (modo === 'DIRETO') manual = digitado;
        else if (modo === 'COM_AUTORIZACAO') {
          manual = digitado;
          mudanca('PRECO_DIGITADO_COM_AUTORIZACAO', { toCents: digitado });
        } else mudanca('PRECO_DIGITADO_DESCARTADO', { fromCents: digitado, toCents: atual });
      }
      return {
        productId: x.product_id,
        name: x.name,
        unit: x.unit,
        quantityMilli: quantidade,
        savedSuggestedPriceCents: visto,
        salePriceCents: atual,
        manualPriceCents: manual,
        visible,
        enough: saldo >= quantidade,
        ...(veSaldo ? { balanceMilli: saldo } : {}),
        category: { id: x.category_id, name: x.category_name },
        subcategory: x.subcategory_id && x.subcategory_name ? { id: x.subcategory_id, name: x.subcategory_name } : null,
      };
    });
    return { ...base, consumer, lines, amountCents: null, changes };
  }
}

function ultimos4(v: string | null): string | null {
  return v && /^\d{4}$/.test(v) ? v : null;
}

/** Preço digitado ao guardar: quem não pode alterar o preço nem com
 * autorização não guarda preço diferente do sugerido. Com a ação em "somente
 * com autorização", guarda; a autorização é pedida na confirmação. */
function conferirPrecoDigitado(a: AuthorizedTenant, dto: CreateSaleDraftDto | UpdateSaleDraftDto): void {
  if (dto.kind !== 'PRODUTOS') return;
  const digitados = dto.items.filter((i) => i.unitPriceCents !== i.expectedSuggestedPriceCents);
  if (!digitados.length) return;
  if (actionMode(a.subject, a.overrides ?? [], 'VENDAS_ALTERAR_PRECO', canOverrideSalePrice) === 'BLOQUEADO') {
    throw new ForbiddenException({
      code: 'PRECO_NAO_AUTORIZADO',
      message: 'Você não tem permissão para vender com preço diferente do sugerido.',
      products: digitados.map((i) => ({ productId: i.productId })),
    });
  }
}

/** Os produtos da espera existem neste estabelecimento. Nada de saldo nem de
 * reserva: a espera não ocupa estoque (a confirmação confere tudo). */
async function conferirProdutos(tx: EntityManager, tenantId: string, items: readonly { productId: string }[]): Promise<void> {
  const ids = items.map((i) => i.productId);
  const achados = linhasDe<{ id: string }>(
    await tx.query(`SELECT id FROM stock_products WHERE tenant_id = $1 AND id = ANY($2::varchar[])`, [tenantId, ids]),
  );
  if (achados.length !== new Set(ids).size) throw new NotFoundException('Produto não encontrado.');
}

async function gravarLinhas(
  tx: EntityManager,
  tenantId: string,
  draftId: string,
  items: readonly { productId: string; quantityMilli: number; expectedUnit: StockUnit; expectedSuggestedPriceCents: number | null; unitPriceCents: number }[],
): Promise<void> {
  for (const [indice, i] of items.entries()) {
    // O total da linha só valida o pedido (a conta é a da venda).
    totalDaLinha(i.unitPriceCents, i.quantityMilli);
    await tx.query(
      `INSERT INTO sale_draft_lines (id, tenant_id, draft_id, position, product_id, unit, quantity_milli, suggested_price_cents, manual_price_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        generateId(),
        tenantId,
        draftId,
        indice + 1,
        i.productId,
        i.expectedUnit,
        i.quantityMilli,
        i.expectedSuggestedPriceCents,
        i.unitPriceCents === i.expectedSuggestedPriceCents ? null : i.unitPriceCents,
      ],
    );
  }
}
