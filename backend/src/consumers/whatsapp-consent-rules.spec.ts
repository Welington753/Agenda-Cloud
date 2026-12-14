// Regras puras da preferência do número e a forma das consultas (manager
// falso). O comportamento contra PostgreSQL real, inclusive a equivalência de
// 8/9 dígitos e a concorrência: test/whatsapp-consent-postgres.db-e2e-spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';
import {
  CANAIS_DO_ACEITE,
  eventoAtualDoNumero,
  motivoDaPreferencia,
  origemDoAceite,
  publicoGravaAceite,
  travarPreferenciaDoNumero,
  type EventoDoNumero,
} from './whatsapp-consent-rules.js';

function managerFalso(linhas: unknown[] = []) {
  const query = vi.fn().mockResolvedValue(linhas);
  return { manager: { query } as unknown as EntityManager, query };
}

const evento = (kind: EventoDoNumero['kind']): EventoDoNumero => ({
  id: '1',
  kind,
  source: 'X',
  occurredAt: new Date('2026-12-14T12:00:00.000Z'),
  recordedByUserId: null,
});

describe('origens do aceite', () => {
  it('canal obrigatório entre os três, com e sem retomada; cabem em varchar(40)', () => {
    expect(CANAIS_DO_ACEITE).toEqual(['PRESENCIAL', 'TELEFONE', 'MENSAGEM']);
    expect(origemDoAceite('PRESENCIAL', false)).toBe('ESTABELECIMENTO_PRESENCIAL');
    expect(origemDoAceite('MENSAGEM', true)).toBe('ESTABELECIMENTO_RETOMADA_MENSAGEM');
    for (const canal of CANAIS_DO_ACEITE) {
      expect(origemDoAceite(canal, true).length).toBeLessThanOrEqual(40);
    }
  });
});

describe('motivoDaPreferencia (D7)', () => {
  it('sem evento, retirada e aceite', () => {
    expect(motivoDaPreferencia(null)).toBe('SEM_AUTORIZACAO');
    expect(motivoDaPreferencia(evento('OPT_OUT'))).toBe('AUTORIZACAO_RETIRADA');
    expect(motivoDaPreferencia(evento('OPT_IN'))).toBeNull();
  });
});

describe('publicoGravaAceite (D1, D2)', () => {
  it('só com a caixa marcada e sem nenhum evento do número', () => {
    expect(publicoGravaAceite(true, null)).toBe(true);
    expect(publicoGravaAceite(undefined, null)).toBe(false);
    expect(publicoGravaAceite(false, null)).toBe(false);
    expect(publicoGravaAceite(true, evento('OPT_IN'))).toBe(false);
    // O formulário público nunca desfaz uma retirada.
    expect(publicoGravaAceite(true, evento('OPT_OUT'))).toBe(false);
  });
});

describe('consultas', () => {
  it('a trava usa a chave de equivalência do banco, ou o texto exato sem chave', async () => {
    const { manager, query } = managerFalso();
    await travarPreferenciaDoNumero(manager, 't1', '+5511912345678');
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('pg_advisory_xact_lock');
    expect(sql).toContain("coalesce(consumer_phone_match_key($2::text), $2::text)");
    expect(params).toEqual(['t1', '+5511912345678']);
  });

  it('o evento atual filtra o estabelecimento, compara pela chave e desempata pela retirada', async () => {
    const { manager, query } = managerFalso([
      { id: '7', kind: 'OPT_OUT', source: 'ESTABELECIMENTO_RETIRADA', occurred_at: '2026-12-14T12:00:00.000Z', recorded_by_user_id: 'u1' },
    ]);
    const atual = await eventoAtualDoNumero(manager, 't1', '+5511912345678');
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('e.tenant_id = $1');
    expect(sql).toContain('consumer_phone_match_key(e.whatsapp_normalized) = consumer_phone_match_key($2::text)');
    expect(sql).toContain("ORDER BY e.occurred_at DESC, (e.kind = 'OPT_OUT') DESC, e.id DESC");
    expect(params).toEqual(['t1', '+5511912345678']);
    expect(atual).toEqual({
      id: '7',
      kind: 'OPT_OUT',
      source: 'ESTABELECIMENTO_RETIRADA',
      occurredAt: new Date('2026-12-14T12:00:00.000Z'),
      recordedByUserId: 'u1',
    });
  });

  it('sem evento, null', async () => {
    const { manager } = managerFalso([]);
    expect(await eventoAtualDoNumero(manager, 't1', '+5511912345678')).toBeNull();
  });
});
