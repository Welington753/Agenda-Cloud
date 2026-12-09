import { readFileSync } from 'node:fs';
import { REQUIRED_MIGRATIONS } from '../../src/database/required-migrations.js';
import {
  COLUNAS_NOVAS,
  ENUMS_NOVOS,
  MIGRATIONS_ANTES,
  MIGRATIONS_DEPOIS,
  PENDENTES,
  TABELAS_NOVAS,
  avaliarRetorno,
  compararAcessos,
  divergenciasDaMigracao,
  esquemaDoBackup,
  type ColetaDeAcessos,
  type Fotografia,
  type RespostaColetada,
} from './lote.mjs';

const tabela = (colunas: string[], linhas = 1, md5 = 'x') => ({ linhas, md5, colunas });

function fotos(): { antes: Fotografia; depois: Fotografia } {
  const antes: Fotografia = {
    tabelas: { typeorm_migrations: tabela(['id'], MIGRATIONS_ANTES), audit_logs: tabela(['id']) },
    enums: { permission: ['AGENDA_VISUALIZAR'], audit_action: ['X'], permission_mode: ['GRANTED'] },
  };
  for (const t of Object.keys(COLUNAS_NOVAS)) antes.tabelas[t] = tabela(['id']);
  const depois = structuredClone(antes);
  depois.tabelas.typeorm_migrations.linhas = MIGRATIONS_DEPOIS;
  for (const [t, c] of Object.entries(COLUNAS_NOVAS)) depois.tabelas[t].colunas.push(...Object.keys(c));
  for (const t of TABELAS_NOVAS) depois.tabelas[t] = tabela(['id'], 0, '');
  for (const [e, v] of Object.entries(ENUMS_NOVOS)) depois.enums[e].push(...v);
  return { antes, depois };
}

const ok = (resumo: unknown, campos: Record<string, string> = { a: '1' }): RespostaColetada => ({ ok: true, sha256: JSON.stringify(campos), resumo, campos });
const coleta = (role: string, respostas: Record<string, RespostaColetada>): ColetaDeAcessos => ({
  opcoes: {},
  tabelasAlteradas: [],
  vinculos: [{ membershipId: 'm1', role, status: 'ACTIVE', respostas }],
});

describe('lote de permissões individuais e PDV', () => {
  it('as 12 migrations são as de 29 a 40 do manifesto da API', () => {
    expect(PENDENTES).toHaveLength(12);
    expect(REQUIRED_MIGRATIONS.slice(MIGRATIONS_ANTES, MIGRATIONS_DEPOIS)).toEqual(PENDENTES);
  });

  it('backup: só do esquema de antes (28) ou do atual (40), na ordem', () => {
    const todas = REQUIRED_MIGRATIONS.slice(0, MIGRATIONS_DEPOIS);
    expect(esquemaDoBackup(todas.slice(0, MIGRATIONS_ANTES), todas)).toBe(28);
    expect(esquemaDoBackup([...todas], todas)).toBe(40);
    for (const n of [0, 27, 29, 33, 39]) expect(esquemaDoBackup(todas.slice(0, n), todas)).toBeNull();
    expect(esquemaDoBackup([...todas, 'Posterior1'], todas)).toBeNull();
    expect(esquemaDoBackup([...todas.slice(0, 38), todas[39], todas[38]], todas)).toBeNull();
    expect(esquemaDoBackup([...todas.slice(0, 27), 'Outra1'], todas)).toBeNull();
  });

  it('a consulta de retorno tem 21 condições e só lê', () => {
    const sql = readFileSync(new URL('../../../docs/runbooks/consultas/retorno-permissoes-pdv-somente-leitura.sql', import.meta.url), 'utf8');
    expect(sql.match(/^ {2}\(\d+, '/gm)).toHaveLength(21);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/);
  });

  it('migração: aceita só o que o lote declara', () => {
    const { antes, depois } = fotos();
    expect(divergenciasDaMigracao(antes, depois)).toEqual([]);
    const mudar = (f: (d: Fotografia) => void) => {
      const d = structuredClone(depois);
      f(d);
      return divergenciasDaMigracao(antes, d);
    };
    expect(mudar((d) => (d.tabelas.sales.md5 = 'y'))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.sales.linhas = 2))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.memberships.foraDoPadrao = 1))).toHaveLength(1);
    expect(mudar((d) => d.tabelas.audit_logs.colunas.push('outra'))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.cash_sessions.linhas = 1))).toHaveLength(1);
    expect(mudar((d) => delete d.tabelas.audit_logs)).toHaveLength(1);
    expect(mudar((d) => d.enums.permission.push('OUTRA'))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.typeorm_migrations.linhas = 39))).toHaveLength(1);
  });

  it('retorno: exige todas as contagens em zero e o ensaio aprovado', () => {
    const zero = [{ condicao: 'a', total: 0 }, { condicao: 'b', total: 0 }];
    expect(avaliarRetorno(zero, true).permitido).toBe(true);
    expect(avaliarRetorno(zero, false).permitido).toBe(false);
    expect(avaliarRetorno([], true).permitido).toBe(false);
    expect(avaliarRetorno([...zero, { condicao: 'c', total: 1 }], true)).toEqual({ permitido: false, impedem: ['c=1'] });
  });

  it('acessos: área nova só para quem já podia; perda só em Serviços e só para quem está no levantamento', () => {
    const areas = (a: string[]) => ({ 'sessao.areas': ok(a) });
    expect(compararAcessos(coleta('GERENTE', areas(['ESTOQUE_GERENCIAR'])), coleta('GERENTE', areas(['ESTOQUE_CONFERIR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_GERENCIAR', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_PRODUTOS'])), []).inexplicadas).toEqual([]);
    expect(compararAcessos(coleta('GERENTE', areas([])), coleta('GERENTE', areas(['VISAO_GERAL'])), []).inexplicadas).toHaveLength(1);
    expect(compararAcessos(coleta('GERENTE', areas(['AGENDA_VER'])), coleta('GERENTE', areas([])), []).inexplicadas).toHaveLength(1);

    const antes = coleta('GERENTE', { 'servicos.lista': ok([]) });
    const negado = coleta('GERENTE', { 'servicos.lista': { ok: false, status: 403, code: null } });
    expect(compararAcessos(antes, negado, ['m1']).inexplicadas).toEqual([]);
    expect(compararAcessos(antes, negado, []).inexplicadas).toHaveLength(1);
    expect(compararAcessos(antes, antes, ['m1']).inexplicadas).toHaveLength(1);
    expect(compararAcessos(negado, antes, []).inexplicadas).toHaveLength(1);
  });

  it('acessos: campo novo só o declarado, e nenhum campo antigo muda', () => {
    const r = (campos: Record<string, string>) => coleta('DONO', { 'estoque.produtos': ok([], campos) });
    expect(compararAcessos(r({ a: '1' }), r({ a: '1', 'products[].pdvAvailable': '2' }), []).inexplicadas).toEqual([]);
    expect(compararAcessos(r({ a: '1' }), r({ a: '1', outro: '2' }), []).inexplicadas).toHaveLength(1);
    expect(compararAcessos(r({ a: '1' }), r({ a: '2' }), []).inexplicadas).toHaveLength(1);
    expect(compararAcessos(r({ a: '1' }), r({}), []).inexplicadas).toHaveLength(1);
  });
});
