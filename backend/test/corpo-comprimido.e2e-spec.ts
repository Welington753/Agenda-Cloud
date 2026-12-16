// Corpo comprimido com bytes sobrando depois do fim do gzip (GHSA-27r3-jxmh-p828).
//
// O body-parser anterior à 2.4.0 deixava o descompressor ligado ao pedido sem
// tratar erro: os bytes depois do fim do gzip chegavam ao descompressor já
// encerrado, e o erro virava exceção não tratada, que derruba o processo da
// API. O parser roda antes das rotas, então bastava um pedido sem login a
// qualquer endereço. AppModule inteiro, sem banco, como em health.e2e-spec.ts.
//
// O pedido vai por `node:http`, com os bytes exatos: o cliente do supertest
// não manda um corpo binário intacto com `Content-Encoding`.
import { readFileSync } from 'node:fs';
import { request as pedirHttp } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from './../src/app.module.js';

async function subir(): Promise<INestApplication> {
  const dataSource = {
    isInitialized: false,
    destroy: async () => {},
    query: async () => [{ '?column?': 1 }],
  } as unknown as DataSource;
  const modulo = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(dataSource)
    .compile();
  const app = modulo.createNestApplication();
  await app.listen(0, '127.0.0.1');
  return app;
}

function pedir(app: INestApplication, metodo: string, caminho: string, corpo?: Buffer): Promise<number> {
  const { port } = (app.getHttpServer() as { address(): AddressInfo }).address();
  const cabecalhos: Record<string, string | number> = {};
  if (corpo) {
    cabecalhos['Content-Type'] = 'application/json';
    cabecalhos['Content-Encoding'] = 'gzip';
    cabecalhos['Content-Length'] = corpo.length;
  }
  return new Promise((resolver, rejeitar) => {
    const pedido = pedirHttp({ host: '127.0.0.1', port, method: metodo, path: caminho, headers: cabecalhos }, (resposta) => {
      resposta.resume();
      resposta.on('end', () => resolver(resposta.statusCode ?? 0));
    });
    pedido.on('error', rejeitar);
    pedido.end(corpo);
  });
}

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

describe('corpo gzip com bytes sobrando (e2e)', () => {
  let app: INestApplication;
  const naoTratadas: unknown[] = [];
  const registrar = (erro: unknown) => naoTratadas.push(erro);

  beforeEach(async () => {
    naoTratadas.length = 0;
    process.on('uncaughtException', registrar);
    app = await subir();
  });

  afterEach(async () => {
    process.off('uncaughtException', registrar);
    await app.close();
  });

  it('não gera exceção não tratada e a API continua respondendo', async () => {
    const corpo = Buffer.concat([gzipSync(Buffer.from('{"a":1}')), Buffer.from('bytes-depois-do-fim-do-gzip')]);

    const status = await pedir(app, 'POST', '/rota-que-nao-existe', corpo);
    expect(status).toBeGreaterThanOrEqual(400);
    expect(status).toBeLessThan(500);

    // O erro do descompressor chegava depois da resposta.
    await esperar(200);
    expect(naoTratadas).toEqual([]);
    expect(await pedir(app, 'GET', '/health')).toBe(200);
  });

  it('o corpo gzip válido, sem bytes sobrando, continua aceito', async () => {
    // Corpo lido; a rota não existe.
    expect(await pedir(app, 'POST', '/rota-que-nao-existe', gzipSync(Buffer.from('{"a":1}')))).toBe(404);
    await esperar(200);
    expect(naoTratadas).toEqual([]);
  });
});

// No Node 24.16, o body-parser 2.3.0 não derrubou o processo nos ensaios
// locais (gzip, deflate e br; bytes sobrando pequenos e grandes; com e sem
// atraso). O teste acima guarda o comportamento; este impede que o lockfile
// volte a uma versão com aviso de segurança publicado.
describe('versões mínimas das dependências de produção corrigidas', () => {
  // Pacote, primeira versão corrigida e aviso (GitHub Advisory Database).
  const MINIMAS: [string, string, string][] = [
    ['body-parser', '2.4.0', 'GHSA-27r3-jxmh-p828'],
    ['proxy-addr', '2.0.8', 'GHSA-jqcg-44mw-7w3h'],
    ['cross-spawn', '7.1.1', 'GHSA-w3gc-668g-rf8f'],
    ['zod', '4.6.6', 'GHSA-mrhx-c7xc-m3w5'],
    ['ip-address', '10.7.4', 'GHSA-rxp7-6hxx-x8q5'],
    ['qs', '6.16.1', 'GHSA-6pq8-jhm2-2vcw'],
  ];
  const numeros = (versao: string) => versao.split('.').map(Number);
  const peloMenos = (versao: string, minima: string) => {
    const [a, b] = [numeros(versao), numeros(minima)];
    for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
    return true;
  };
  const pacotes = (
    JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
      packages: Record<string, { version?: string }>;
    }
  ).packages;

  it.each(MINIMAS)('%s resolve em %s ou mais nova (%s), em toda cópia do lockfile', (nome, minima) => {
    const copias = Object.entries(pacotes).filter(([caminho]) => caminho.endsWith(`node_modules/${nome}`));
    expect(copias.length).toBeGreaterThan(0);
    for (const [caminho, { version }] of copias) {
      expect(peloMenos(version ?? '0.0.0', minima), `${caminho}@${version}`).toBe(true);
    }
  });
});
