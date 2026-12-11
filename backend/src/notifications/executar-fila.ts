// Entrada do comando avulso da fila de notificações:
//
//   npm run notifications:run-queue -- [--max-mensagens N] [--tempo-maximo-s N]
//
// (compilado em dist/notifications/executar-fila.js). Um agendador externo
// (Render Cron Job ou GitHub Actions — ainda NÃO configurado) o chama de
// tempos em tempos; cada execução termina sozinha. Regras e códigos de
// saída em `executar-fila-lib.ts`; plano em
// docs/plans/whatsapp-oficial-etapa-1.md.
import { DataSource } from 'typeorm';
import { buildRuntimeDataSourceOptions } from '../database/runtime-data-source.js';
import { generateId } from '../entities/common/generate-id.js';
import { ExecutorDeNotificacoes } from './notification-dispatcher.js';
import { executarComando, SAIDA } from './executar-fila-lib.js';
import { ProvedorWhatsappMeta } from './whatsapp-meta-provider.js';

let parar = false;
const pedirParada = () => {
  parar = true;
};
process.once('SIGTERM', pedirParada);
process.once('SIGINT', pedirParada);

// Identificador desta execução em `locked_by`: sem hostname nem dado pessoal.
const executor = `cron-${generateId()}`;

executarComando(process.env, process.argv.slice(2), {
  agora: () => new Date(),
  deveParar: () => parar,
  escrever: (linha) => process.stdout.write(`${linha}\n`),
  escreverErro: (linha) => process.stderr.write(`${linha}\n`),
  conectar: async (databaseUrl, configuracaoDoProvedor) => {
    // Só SQL explícito: nenhuma entidade é carregada. TLS verificado e
    // logger sem valores vêm de `buildRuntimeDataSourceOptions`.
    const dataSource = new DataSource({ ...buildRuntimeDataSourceOptions(databaseUrl), entities: [] });
    await dataSource.initialize();
    const provedor = new ProvedorWhatsappMeta(configuracaoDoProvedor);
    return {
      processarLote: ({ limite, prazoFinal }) =>
        new ExecutorDeNotificacoes(dataSource, {
          envioHabilitado: true,
          provedor,
          executor,
          limite,
          prazoFinal,
          deveParar: () => parar,
          timeoutDoEnvioMs: configuracaoDoProvedor.timeoutMs,
        }).processarLote(),
      encerrar: () => dataSource.destroy(),
    };
  },
})
  .then((codigo) => {
    process.exitCode = codigo;
  })
  .catch(() => {
    process.stderr.write(`${JSON.stringify({ erro: 'FALHA_INESPERADA' })}\n`);
    process.exitCode = SAIDA.ERRO_INESPERADO;
  });
