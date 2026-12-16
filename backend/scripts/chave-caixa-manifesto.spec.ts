// O lançador da chave do caixa obrigatório (docs/runbooks/chave-caixa-obrigatorio/
// chave.mjs) lê as migrations esperadas do TEXTO do manifesto do SHA publicado
// (`git show <sha>:backend/src/database/required-migrations.ts`), sem executar
// TypeScript. Este teste garante que a leitura dele dá exatamente a lista que a
// API exige (REQUIRED_MIGRATIONS), para que uma migration nova, ou um `name`
// diferente do nome da classe, quebre o CI em vez de o lançador aceitar ou
// recusar o banco errado.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REQUIRED_MIGRATIONS } from '../src/database/required-migrations.js';
import {
  MANIFESTO,
  MIGRACAO_DA_CHAVE,
  contratosAplicaveis,
  lerContratos,
  lerManifesto,
} from '../../docs/runbooks/chave-caixa-obrigatorio/chave.mjs';

const raiz = new URL('../../', import.meta.url);

describe('lançador da chave do caixa: manifesto e contrato', () => {
  it('lê do texto do manifesto exatamente REQUIRED_MIGRATIONS, na mesma ordem', () => {
    const texto = readFileSync(new URL(MANIFESTO, raiz), 'utf8');
    expect(lerManifesto(texto)).toEqual([...REQUIRED_MIGRATIONS]);
    expect(REQUIRED_MIGRATIONS).toContain(MIGRACAO_DA_CHAVE);
  });

  it('contrato.json tem uma impressão válida para o manifesto atual', () => {
    const json = readFileSync(new URL('docs/runbooks/chave-caixa-obrigatorio/contrato.json', raiz), 'utf8');
    const aplicaveis = contratosAplicaveis(lerContratos(json), REQUIRED_MIGRATIONS);
    expect(aplicaveis.length).toBeGreaterThan(0);
  });
});
