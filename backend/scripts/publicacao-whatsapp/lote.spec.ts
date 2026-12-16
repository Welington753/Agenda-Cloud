import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIRED_MIGRATIONS } from '../../src/database/required-migrations.js';
import { WHATSAPP_CONSENT_AUDIT_ACTIONS } from '../../src/migrations/1795824000000-WhatsappConsentAuditAction.js';
import { MANUAL_JOB_STATUSES } from '../../src/migrations/1795910400000-NotificationManualWhatsapp.js';
import {
  CAMINHOS_DO_WEB,
  CAMINHOS_PUBLICADOS,
  FORA_DO_CODIGO_PUBLICADO,
  COLUNAS_DA_TABELA_NOVA,
  ESTADOS_MANUAIS,
  INDICES_NOVOS,
  MIGRATIONS_ANTES,
  MIGRATIONS_DEPOIS,
  PENDENTES,
  RESTRICAO_ALTERADA,
  RESTRICOES_NOVAS,
  TABELA_ALTERADA,
  TABELA_NOVA,
  ULTIMA_ANTES,
  VALOR_NOVO_DO_ENUM,
  avaliarRetorno,
  divergenciasDaMigracao,
  esquemaDoBanco,
  estadoDoBackupAutomatico,
  problemaDoBackupAutomatico,
  type Estrutura,
} from './lote.mjs';

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fonte = (arquivo: string) => readFileSync(path.join(BACKEND, arquivo), 'utf8');
const MIGRATION_43 = fonte('src/migrations/1795910400000-NotificationManualWhatsapp.ts');

const tabela = (colunas: string[], linhas = 1, md5 = 'x') => ({ linhas, md5, colunas });

function fotos(): { antes: Estrutura; depois: Estrutura } {
  const antes: Estrutura = {
    tabelas: {
      typeorm_migrations: tabela(['id'], MIGRATIONS_ANTES),
      notification_jobs: tabela(['id', 'tenant_id', 'status'], 3),
      consumers: tabela(['id'], 2),
    },
    enums: { audit_action: ['CONSUMER_UPDATED'], permission: ['AGENDA_VISUALIZAR'] },
    funcoes: ['pdv_cash_required'],
    gatilhos: ['tenants.trg_tenants_pdv_cash_guard'],
    restricoes: { [RESTRICAO_ALTERADA]: 'a', 'notification_jobs.pk_notification_jobs': 'b' },
    indices: { pk_notification_jobs: 'c' },
    colunaNovaPreenchida: null,
  };
  const depois = structuredClone(antes);
  depois.tabelas.typeorm_migrations.linhas = MIGRATIONS_DEPOIS;
  depois.tabelas.notification_jobs.colunas.push('manual_attempt_id');
  depois.tabelas[TABELA_NOVA] = tabela([...COLUNAS_DA_TABELA_NOVA], 0, '');
  depois.enums.audit_action.push(VALOR_NOVO_DO_ENUM);
  depois.restricoes[RESTRICAO_ALTERADA] = 'a2';
  for (const r of RESTRICOES_NOVAS) depois.restricoes[r] = r;
  for (const i of INDICES_NOVOS) depois.indices[i] = i;
  depois.colunaNovaPreenchida = 0;
  return { antes, depois };
}

/** Arquivos .ts alcançados por imports relativos (estáticos ou dinâmicos). */
function alcancados(inicio: string): Set<string> {
  const vistos = new Set<string>();
  const fila = [path.join(BACKEND, inicio)];
  while (fila.length) {
    const arquivo = fila.pop() as string;
    if (vistos.has(arquivo)) continue;
    vistos.add(arquivo);
    const texto = readFileSync(arquivo, 'utf8');
    for (const [, alvo] of texto.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
      const ts = path.resolve(path.dirname(arquivo), alvo).replace(/\.js$/, '.ts');
      if (existsSync(ts)) fila.push(ts);
    }
  }
  return new Set([...vistos].map((a) => path.relative(BACKEND, a).replaceAll('\\', '/')));
}

describe('publicação do WhatsApp, etapas 1 a 3 (migrations 42 e 43)', () => {
  it('as pendentes são a 42ª e a 43ª do manifesto da API, depois da 41ª esperada', () => {
    expect(REQUIRED_MIGRATIONS.length).toBe(MIGRATIONS_DEPOIS);
    expect(REQUIRED_MIGRATIONS[MIGRATIONS_ANTES - 1]).toBe(ULTIMA_ANTES);
    expect(REQUIRED_MIGRATIONS.slice(MIGRATIONS_ANTES)).toEqual(PENDENTES);
  });

  it('os objetos declarados são os das migrations', () => {
    expect(WHATSAPP_CONSENT_AUDIT_ACTIONS).toEqual([VALOR_NOVO_DO_ENUM]);
    expect([...MANUAL_JOB_STATUSES]).toEqual(ESTADOS_MANUAIS);
    const restricoes = [...MIGRATION_43.matchAll(/CONSTRAINT (\w+)/g)].map(([, n]) => n);
    const declaradas = [...RESTRICOES_NOVAS, RESTRICAO_ALTERADA].map((r) => r.split('.')[1]);
    expect(new Set(restricoes)).toEqual(new Set(declaradas));
    for (const r of RESTRICOES_NOVAS) expect(r.startsWith(`${TABELA_ALTERADA}.`) || r.startsWith(`${TABELA_NOVA}.`)).toBe(true);
    const indices = [...MIGRATION_43.matchAll(/CREATE INDEX (\w+)/g)].map(([, n]) => n);
    const comIndice = declaradas.filter((n) => /^(pk|uq)_/.test(n));
    expect(new Set([...indices, ...comIndice])).toEqual(new Set(INDICES_NOVOS));
    for (const c of COLUNAS_DA_TABELA_NOVA) expect(MIGRATION_43).toContain(`        ${c} `);
  });

  it('a conferência do web usa só caminhos publicados fora do backend', () => {
    expect(CAMINHOS_DO_WEB.every((c) => CAMINHOS_PUBLICADOS.includes(c) && !c.startsWith('backend/'))).toBe(true);
  });

  it('a conferência do código só deixa de fora specs da API, que o build também exclui', () => {
    const build = JSON.parse(fonte('tsconfig.build.json')) as { include: string[]; exclude: string[] };
    expect(build.include).toEqual(['src']);
    expect(build.exclude).toContain('**/*spec.ts');
    expect(FORA_DO_CODIGO_PUBLICADO).toEqual([':(glob,exclude)backend/src/**/*spec.ts']);
  });

  it('envio oficial desligado: a API não alcança o comando da fila nem o provedor da Meta', () => {
    const daApi = alcancados('src/main.ts');
    expect(daApi.has('src/app.module.ts')).toBe(true);
    expect(daApi.has('src/notifications/manual-whatsapp.module.ts')).toBe(true);
    for (const proibido of [
      'src/notifications/executar-fila.ts',
      'src/notifications/executar-fila-lib.ts',
      'src/notifications/whatsapp-meta-provider.ts',
      'src/notifications/whatsapp-config.ts',
    ]) {
      expect(daApi.has(proibido), proibido).toBe(false);
    }
  });

  it('envio oficial desligado: render.yaml com só os dois serviços web, sem Cron Job nem variável do WhatsApp', () => {
    const render = readFileSync(path.join(BACKEND, '../render.yaml'), 'utf8');
    // Serviços: itens de `services:` (dois espaços e hífen); `fromService` não conta.
    expect([...render.matchAll(/^  - type:\s*(\w+)/gm)].map(([, t]) => t)).toEqual(['web', 'web']);
    expect(render.match(/^services:/gm)).toHaveLength(1);
    expect(render).not.toMatch(/^(databases|envVarGroups):/m);
    expect(render).not.toMatch(/cron|worker|schedule:/i);
    expect(render).not.toMatch(/WHATSAPP/);
    expect(fonte('package.json')).toContain('"notifications:run-queue": "node dist/notifications/executar-fila.js"');
  });

  it('banco: só 41, 42 ou 43 migrations, na ordem', () => {
    const todas = [...REQUIRED_MIGRATIONS];
    expect(esquemaDoBanco(todas.slice(0, 41), todas)).toBe(41);
    expect(esquemaDoBanco(todas.slice(0, 42), todas)).toBe(42);
    expect(esquemaDoBanco([...todas], todas)).toBe(43);
    for (const n of [0, 28, 40]) expect(esquemaDoBanco(todas.slice(0, n), todas)).toBeNull();
    expect(esquemaDoBanco([...todas, 'Posterior1'], todas)).toBeNull();
    expect(esquemaDoBanco([...todas.slice(0, 40), 'Outra1'], todas)).toBeNull();
    expect(esquemaDoBanco([...todas.slice(0, 41), PENDENTES[1]], todas)).toBeNull();
  });

  it('migração: aceita só o que a 42 e a 43 declaram, sem mudar linha existente', () => {
    const { antes, depois } = fotos();
    expect(divergenciasDaMigracao(antes, depois)).toEqual([]);
    const mudar = (f: (d: Estrutura) => void) => {
      const d = structuredClone(depois);
      f(d);
      return divergenciasDaMigracao(antes, d);
    };
    expect(mudar((d) => (d.tabelas.consumers.md5 = 'y'))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.notification_jobs.linhas = 4))).toHaveLength(1);
    expect(mudar((d) => d.tabelas.consumers.colunas.push('outra'))).toHaveLength(1);
    expect(mudar((d) => d.tabelas.notification_jobs.colunas.pop())).toHaveLength(1);
    expect(mudar((d) => delete d.tabelas.consumers)).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.outra = tabela(['id'])))).toHaveLength(1);
    expect(mudar((d) => (d.tabelas[TABELA_NOVA].linhas = 1))).toHaveLength(1);
    expect(mudar((d) => (d.colunaNovaPreenchida = 2))).toHaveLength(1);
    expect(mudar((d) => d.enums.permission.push('OUTRA'))).toHaveLength(1);
    expect(mudar((d) => d.enums.audit_action.pop())).toHaveLength(1);
    expect(mudar((d) => (d.tabelas.typeorm_migrations.linhas = 42))).toHaveLength(1);
    expect(mudar((d) => d.funcoes.push('outra'))).toHaveLength(1);
    expect(mudar((d) => d.gatilhos.pop())).toHaveLength(1);
    expect(mudar((d) => (d.restricoes[RESTRICAO_ALTERADA] = 'a'))).toHaveLength(1);
    expect(mudar((d) => (d.restricoes['notification_jobs.pk_notification_jobs'] = 'z'))).toHaveLength(1);
    expect(mudar((d) => delete d.restricoes[RESTRICOES_NOVAS[0]])).toHaveLength(1);
    expect(mudar((d) => (d.restricoes['consumers.ck_outra'] = 'x'))).toHaveLength(1);
    expect(mudar((d) => (d.indices.pk_notification_jobs = 'z'))).toHaveLength(1);
    expect(mudar((d) => (d.indices.idx_outro = 'x'))).toHaveLength(1);
    const comValor = structuredClone(antes);
    comValor.enums.audit_action.push(VALOR_NOVO_DO_ENUM);
    expect(divergenciasDaMigracao(comValor, depois)).toContain(`audit_action já tinha ${VALOR_NOVO_DO_ENUM}`);
  });

  it('retorno: só de código, com o ensaio aprovado; reservas viram aviso', () => {
    const vazio = { tentativas: 0, abertasAgora: 0, reservadas: 0, tarefasManuais: 0 };
    expect(avaliarRetorno(vazio, true)).toEqual({ permitido: true, impedem: [], avisos: [] });
    expect(avaliarRetorno(vazio, false).permitido).toBe(false);
    expect(avaliarRetorno(null, true).permitido).toBe(false);
    const usado = avaliarRetorno({ tentativas: 3, abertasAgora: 1, reservadas: 2, tarefasManuais: 2 }, true);
    expect(usado.permitido).toBe(true);
    expect(usado.avisos).toHaveLength(3);
  });

  it('backup automático: a tabela nova só fica coberta com o privilégio padrão do papel que migra', () => {
    expect(problemaDoBackupAutomatico({ existe: false, padraoDoMigrador: false, leTabelaNova: null }, false)).toBeNull();
    expect(problemaDoBackupAutomatico({ existe: true, padraoDoMigrador: true, leTabelaNova: null }, false)).toBeNull();
    expect(problemaDoBackupAutomatico({ existe: true, padraoDoMigrador: false, leTabelaNova: null }, false)).toBe(
      'ERR_BACKUP_AUTOMATICO_NAO_COBRIRIA_A_TABELA_NOVA',
    );
    expect(problemaDoBackupAutomatico({ existe: true, padraoDoMigrador: true, leTabelaNova: true }, true)).toBeNull();
    expect(problemaDoBackupAutomatico({ existe: true, padraoDoMigrador: true, leTabelaNova: false }, true)).toBe(
      'ERR_BACKUP_AUTOMATICO_NAO_LE_A_TABELA_NOVA',
    );
    expect(problemaDoBackupAutomatico(null, false)).toBe('ERR_PAPEL_DE_BACKUP_NAO_LIDO');
  });

  it('estado do backup automático: não verificado, não configurado, com erro e configurado (nunca "ok" com o papel ausente)', () => {
    expect(estadoDoBackupAutomatico(null, false)).toBe('nao_verificado');
    expect(estadoDoBackupAutomatico({ existe: false, padraoDoMigrador: false, leTabelaNova: null }, false)).toBe('nao_configurado');
    expect(estadoDoBackupAutomatico({ existe: false, padraoDoMigrador: false, leTabelaNova: null }, true)).toBe('nao_configurado');
    expect(estadoDoBackupAutomatico({ existe: true, padraoDoMigrador: false, leTabelaNova: null }, false)).toBe(
      'com_erro:ERR_BACKUP_AUTOMATICO_NAO_COBRIRIA_A_TABELA_NOVA',
    );
    expect(estadoDoBackupAutomatico({ existe: true, padraoDoMigrador: true, leTabelaNova: false }, true)).toBe('com_erro:ERR_BACKUP_AUTOMATICO_NAO_LE_A_TABELA_NOVA');
    expect(estadoDoBackupAutomatico({ existe: true, padraoDoMigrador: true, leTabelaNova: null }, false)).toBe('configurado');
    expect(estadoDoBackupAutomatico({ existe: true, padraoDoMigrador: true, leTabelaNova: true }, true)).toBe('configurado');
  });
});
