import { REQUIRED_MIGRATIONS } from '../../src/database/required-migrations.js';
import { PDV_CASH_FUNCTIONS } from '../../src/migrations/1795737600000-PdvCashRequirement.js';
import {
  CAMINHOS_DA_API,
  FUNCOES_NOVAS,
  GATILHOS_NOVOS,
  MIGRATIONS_ANTES,
  MIGRATIONS_DEPOIS,
  PENDENTE,
  TABELA_NOVA,
  avaliarRetorno,
  divergenciasDaMigracao,
  esquemaDoBanco,
  type Estrutura,
} from './lote.mjs';

const tabela = (colunas: string[], linhas = 1, md5 = 'x') => ({ linhas, md5, colunas });

function fotos(): { antes: Estrutura; depois: Estrutura } {
  const antes: Estrutura = {
    tabelas: { typeorm_migrations: tabela(['id'], MIGRATIONS_ANTES), sale_payments: tabela(['id', 'cash_session_id'], 3), tenants: tabela(['id'], 2) },
    enums: { permission: ['CAIXA_ABRIR'] },
    funcoes: ['cash_sessions_guard'],
    gatilhos: ['cash_sessions.trg_cash_sessions_guard'],
    chave: null,
  };
  const depois = structuredClone(antes);
  depois.tabelas.typeorm_migrations.linhas = MIGRATIONS_DEPOIS;
  depois.tabelas[TABELA_NOVA] = tabela(['id', 'enabled_at', 'changed_at', 'change_note'], 1, 'k');
  depois.funcoes.push(...FUNCOES_NOVAS);
  depois.gatilhos.push(...GATILHOS_NOVOS);
  depois.chave = { linhas: 1, ligada: false };
  return { antes, depois };
}

describe('publicação do caixa obrigatório no PDV (migration 41)', () => {
  // As migrations posteriores (a 42 em diante) não mudam o kit: ele confere
  // só o prefixo até a 41.
  it('a pendente é a 41ª do manifesto da API', () => {
    expect(REQUIRED_MIGRATIONS.length).toBeGreaterThanOrEqual(MIGRATIONS_DEPOIS);
    expect(REQUIRED_MIGRATIONS[MIGRATIONS_ANTES]).toBe(PENDENTE);
  });

  it('as funções novas são as da migration, mais a que decide', () => {
    expect([...FUNCOES_NOVAS].sort()).toEqual([...PDV_CASH_FUNCTIONS, 'pdv_cash_required'].sort());
  });

  it('a conferência da API usa só caminhos do backend', () => {
    expect(CAMINHOS_DA_API.length).toBeGreaterThan(0);
    expect(CAMINHOS_DA_API.every((c) => c.startsWith('backend/'))).toBe(true);
  });

  it('banco: só 40 ou 41 migrations, na ordem', () => {
    const todas = REQUIRED_MIGRATIONS.slice(0, MIGRATIONS_DEPOIS);
    expect(esquemaDoBanco(todas.slice(0, MIGRATIONS_ANTES), todas)).toBe(40);
    expect(esquemaDoBanco([...todas], todas)).toBe(41);
    for (const n of [0, 28, 39]) expect(esquemaDoBanco(todas.slice(0, n), todas)).toBeNull();
    expect(esquemaDoBanco([...todas, 'Posterior1'], todas)).toBeNull();
    expect(esquemaDoBanco([...todas.slice(0, 39), 'Outra1'], todas)).toBeNull();
  });

  it('migração: aceita só o que a 41 declara, com a chave desligada', () => {
    const { antes, depois } = fotos();
    expect(divergenciasDaMigracao(antes, depois)).toEqual([]);
    const mudar = (f: (d: Estrutura) => void) => {
      const d = structuredClone(depois);
      f(d);
      return divergenciasDaMigracao(antes, d);
    };
    expect(mudar((d) => (d.tabelas.sale_payments.md5 = 'y'))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.sale_payments.linhas = 4))).toHaveLength(1);
    expect(mudar((d) => d.tabelas.tenants.colunas.push('outra'))).toHaveLength(1);
    expect(mudar((d) => delete d.tabelas.tenants)).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.outra = tabela(['id'])))).toHaveLength(1);
    expect(mudar((d) => d.enums.permission.push('OUTRA'))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.typeorm_migrations.linhas = 42))).toHaveLength(1);
    expect(mudar((d) => d.funcoes.pop())).toHaveLength(1);
    expect(mudar((d) => d.funcoes.shift())).toHaveLength(1);
    expect(mudar((d) => d.gatilhos.push('sales.trg_outro'))).toHaveLength(1);
    expect(mudar((d) => (d.chave = { linhas: 1, ligada: true }))).toHaveLength(1);
    expect(mudar((d) => (d.chave = { linhas: 2, ligada: false }))).toHaveLength(1);
    expect(mudar((d) => (d.chave = null))).toHaveLength(1);
  });

  it('retorno: só com a chave desligada, lida na hora, e o ensaio aprovado', () => {
    expect(avaliarRetorno({ linhas: 1, ligada: false }, true)).toEqual({ permitido: true, impedem: [] });
    expect(avaliarRetorno({ linhas: 1, ligada: false }, false).permitido).toBe(false);
    expect(avaliarRetorno({ linhas: 1, ligada: true }, true)).toEqual({ permitido: false, impedem: ['chave LIGADA'] });
    expect(avaliarRetorno({ linhas: 0, ligada: null }, true).permitido).toBe(false);
    expect(avaliarRetorno(null, true).permitido).toBe(false);
  });
});
