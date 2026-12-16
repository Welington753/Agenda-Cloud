// Guarda do repositório PÚBLICO (lote B1): nenhum backup, chave ou segredo de
// operação versionado. Lê os arquivos versionados e os novos não ignorados
// (`git ls-files -co --exclude-standard`) e reprova:
//
// - arquivo de backup ou de chave (.dump, .age, .key, .sql.gz);
// - chave privada age (AGE-SECRET-KEY-1..., inclusive a pós-quântica) ou
//   bloco PRIVATE KEY;
// - URL de ping do Healthchecks real (`hc-ping.com/<uuid>` ou
//   `hc-ping.com/<chave-de-ping>/<slug>`); os testes usam UUIDs começando
//   por 00000000-0000-, que um UUID aleatório nunca tem;
// - chave da Backblaze (applicationKey `K00...` ou keyID de 25 hex);
// - URL de banco com senha literal (letras e dígitos, 8+ caracteres) que não
//   se declara fictícia ("senha", "ficticia"...) fora de host fictício;
// - token do GitHub.
//
// Os segredos de verdade vivem só nos secrets do repositório privado de
// operação, no gerenciador de senhas e na cópia offline da chave (roteiro:
// docs/runbooks/backup-piloto-automatico.md).
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const ARQUIVO_PROIBIDO = /\.(dump|age|key|sql\.gz)$/i;
const SENHA_FICTICIA = /(senha|ficti|fake|teste|exemplo|password|dummy)/i;
const HOST_FICTICIO = /^(127\.0\.0\.1|localhost|\[::1\]|h|x|host|HOST|.*exemplo.*|.*example.*|.*\.invalid)(:\d+)?$/;

const REGRAS: { nome: string; achar: (texto: string) => string[] }[] = [
  { nome: 'chave privada age', achar: (t) => t.match(/AGE-SECRET-KEY-(PQ-)?1[0-9A-Z]{50,}/g) ?? [] },
  { nome: 'bloco de chave privada', achar: (t) => t.match(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g) ?? [] },
  {
    nome: 'ping do Healthchecks real',
    achar: (t) => [
      ...(t.match(/hc-ping\.com\/(?!00000000-0000-)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? []),
      ...(t.match(/hc-ping\.com\/[A-Za-z0-9_-]{22}\//g) ?? []),
    ],
  },
  { nome: 'applicationKey da Backblaze', achar: (t) => t.match(/\bK00\d[A-Za-z0-9+/]{27}(?![A-Za-z0-9+/])/g) ?? [] },
  { nome: 'keyID da Backblaze', achar: (t) => t.match(/\b00[0-9a-f]{23}\b/g) ?? [] },
  {
    nome: 'URL de banco com senha',
    achar: (t) =>
      [...t.matchAll(/postgres(?:ql)?:\/\/[^:/@\s'"`]+:([^@\s'"`$<{]{8,})@([^/\s'"`?]+)/g)]
        .filter(([, senha, host]) => /[A-Za-z]/.test(senha) && /\d/.test(senha) && !SENHA_FICTICIA.test(senha) && !HOST_FICTICIO.test(host))
        .map(([m]) => m),
  },
  { nome: 'token do GitHub', achar: (t) => t.match(/\bgh[pousr]_[A-Za-z0-9]{36,}\b/g) ?? [] },
];

function arquivosDoRepositorio() {
  const r = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('git ls-files falhou: a guarda precisa do repositório');
  return r.stdout.split('\0').filter(Boolean);
}

function achados(texto: string) {
  return REGRAS.flatMap((r) => r.achar(texto).map(() => r.nome));
}

describe('repositório público sem backup, chave ou segredo de operação', () => {
  const arquivos = arquivosDoRepositorio();

  it('nenhum arquivo de backup ou de chave', () => {
    expect(arquivos.length).toBeGreaterThan(100);
    expect(arquivos.filter((a) => ARQUIVO_PROIBIDO.test(a))).toEqual([]);
  });

  it('nenhum segredo nos arquivos de texto', () => {
    const problemas: string[] = [];
    for (const arquivo of arquivos) {
      const completo = path.join(RAIZ, arquivo);
      let tamanho: number;
      try {
        tamanho = statSync(completo).size;
      } catch {
        continue; // apagado no disco e ainda no índice
      }
      if (tamanho > 4 * 1024 * 1024) continue;
      const bruto = readFileSync(completo);
      if (bruto.subarray(0, 8000).includes(0)) continue; // binário
      // Só o nome da regra e o arquivo: o valor achado nunca vai para o log.
      for (const nome of achados(bruto.toString('utf8'))) problemas.push(`${arquivo}: ${nome}`);
    }
    expect(problemas).toEqual([]);
  });

  it('as regras pegam os formatos reais (amostras montadas aqui, nunca versionadas inteiras)', () => {
    const uuid = ['3f2a9c1e', '7b4d', '4e8a', '9c2f', '1a2b3c4d5e6f'].join('-');
    const amostras: [string, string][] = [
      ['AGE-SECRET-KEY-1' + 'Q'.repeat(58), 'chave privada age'],
      ['AGE-SECRET-KEY-PQ-1' + 'Q'.repeat(58), 'chave privada age'],
      ['-----BEGIN OPENSSH ' + 'PRIVATE KEY-----', 'bloco de chave privada'],
      [`https://hc-ping.com/${uuid}`, 'ping do Healthchecks real'],
      [`https://hc-ping.com/${'a1B2'.repeat(5)}x_/backup-diario`, 'ping do Healthchecks real'],
      ['K005' + 'aB3'.repeat(9), 'applicationKey da Backblaze'],
      ['005' + '4fd2b2e1a7bc' + '0000000003', 'keyID da Backblaze'],
      ['postgresql://neondb_owner:' + 'npg_Ab12Cd34Ef56' + '@ep-real-123.sa-east-1.aws.neon.tech/neondb', 'URL de banco com senha'],
      ['ghp_' + 'A1'.repeat(18), 'token do GitHub'],
    ];
    for (const [texto, nome] of amostras) expect(achados(texto), texto.slice(0, 20)).toEqual([nome]);
    // O que os testes e os roteiros usam de propósito passa.
    for (const ok of [
      'https://hc-ping.com/00000000-0000-4000-8000-00000000b0a1',
      'https://hc-ping.com/<uuid-do-check>',
      'postgresql://u:p@ep-prod-1.neon.tech/db',
      'postgresql://USUARIO:SENHA@HOST:5432/NOME_DO_BANCO',
      'postgresql://disposable_user:disposable_pass@127.0.0.1:55433/disposable_db',
      'postgresql://neondb_owner:${SENHA}@ep-x.neon.tech/neondb',
      'postgresql://leitor:senha123x@db.exemplo.invalid/banco',
      'postgresql://user:senha123@ep-abc-123.sa-east-1.aws.neon.tech/db',
      'postgresql://agenda_backup:senha-ficticia-1@${HOST}/neondb',
      'texto com AGE-SECRET-KEY- no meio, sem chave',
      'K004chaveficticiadeaplicacao',
      'sha ' + 'f'.repeat(40),
    ]) {
      expect(achados(ok), ok).toEqual([]);
    }
  });
});
