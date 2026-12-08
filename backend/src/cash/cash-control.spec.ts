import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';
import { accessSubject } from '../common/access-evaluation.js';
import { cashAreas } from './cash-areas.js';
import { cashControlContracted } from './cash-control.js';

const COM_VENDAS = new Set(['AGENDA', 'ESTOQUE', 'VENDAS']);
const SEM_VENDAS = new Set(['AGENDA', 'ESTOQUE']);
const TODAS_DO_CAIXA = ['CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA'].map((permission) => ({ permission, mode: 'GRANTED' }));

async function areas(papel: string, modelo: string, ligados: ReadonlySet<string>, estado: { ativo?: boolean; historico?: boolean } = {}) {
  const manager = { query: async () => [{ ativo: false, historico: false, aberto: false, ...estado }] } as unknown as EntityManager;
  return cashAreas(manager, 't1', 'm1', accessSubject(papel as never, modelo), TODAS_DO_CAIXA as never, ligados);
}

describe('quem vê a ativação do controle de caixa', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('o dono com o adicional Vendas, sem nada ligado sozinho', async () => {
    expect(await areas('DONO', 'LEGADO', COM_VENDAS)).toEqual(['CAIXA_CONTROLE']);
  });

  it('sem o adicional, ninguém', async () => {
    expect(await areas('DONO', 'LEGADO', SEM_VENDAS)).toEqual([]);
  });

  it('com o adicional, quem não é dono não vê, nem com todas as permissões de caixa', async () => {
    for (const [papel, modelo] of [
      ['GERENTE', 'LEGADO'],
      ['GERENTE', 'INDIVIDUAL'],
      ['RECEPCIONISTA', 'LEGADO'],
      ['PROFISSIONAL', 'LEGADO'],
    ]) {
      expect(await areas(papel, modelo, COM_VENDAS), `${papel} ${modelo}`).toEqual([]);
    }
  });

  it('já ativo, o dono mantém a operação e a tela de desativar sem o adicional', async () => {
    expect(await areas('DONO', 'LEGADO', SEM_VENDAS, { ativo: true })).toEqual(await areas('DONO', 'LEGADO', COM_VENDAS, { ativo: true }));
    expect(await areas('DONO', 'LEGADO', SEM_VENDAS, { ativo: true })).toEqual(expect.arrayContaining(['CAIXA_ATIVO', 'CAIXA_MEU', 'CAIXAS_VER', 'CAIXA_CONTROLE']));
  });

  it('desativado e sem o adicional, fica só o histórico', async () => {
    expect(await areas('DONO', 'LEGADO', SEM_VENDAS, { historico: true })).toEqual(['CAIXAS_VER']);
  });

  it('as variáveis das versões anteriores não dão nem tiram', async () => {
    vi.stubEnv('CASH_CONTROL_ACTIVATION_ENABLED', 'true');
    vi.stubEnv('CASH_CONTROL_ACTIVATION_TENANTS', 't1');
    expect(await areas('DONO', 'LEGADO', SEM_VENDAS)).toEqual([]);
    vi.stubEnv('CASH_CONTROL_ACTIVATION_ENABLED', 'false');
    vi.stubEnv('CASH_CONTROL_ACTIVATION_TENANTS', '');
    expect(await areas('DONO', 'LEGADO', COM_VENDAS)).toEqual(['CAIXA_CONTROLE']);
  });

  it('a conferência da ativação pergunta pelo recurso VENDAS deste estabelecimento', async () => {
    const query = vi.fn(async () => [{ enabled: true }]);
    expect(await cashControlContracted({ query } as unknown as EntityManager, 't1')).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.any(String), ['t1', 'VENDAS']);
  });
});
