// Conferência mensal de restauração do backup do piloto (lote B1), num
// PostgreSQL descartável LOCAL criado por ela mesma: nada aqui fala com o
// Neon, o GitHub ou o B2, e nenhum banco existente é usado como destino.
// Prova o que o job diário não consegue provar sem a chave privada: que a
// chave offline abre o arquivo cifrado e que ele restaura igual ao
// manifesto. Roteiro: docs/runbooks/backup-piloto-automatico.md, seção 6.
//
// 1. confere a pasta baixada do B2 (resumo.json e os dois .age);
// 2. cria um PostgreSQL 17 descartável em 127.0.0.1, com TLS e senha
//    aleatória (RECUPERACAO_URL e RECUPERACAO_CA do ambiente são ignoradas);
// 3. roda recuperar-backup-piloto.mjs (sha256 dos .age contra o resumo,
//    decifra, sha256 do dump, pg_restore numa transação, fotografia igual);
// 4. apaga o servidor e os decifrados, também em erro ou interrupção;
// 5. grava um registro SEM dados em <AGENDA_OPS_DIR>/conferencia-mensal-<quando>/;
// 6. avisa o check `conferencia-mensal` do Healthchecks: sucesso, ou /fail
//    em QUALQUER falha, uma vez só, com o código do primeiro erro.
//
// Ambiente: CONFERENCIA_PASTA (pasta com resumo.json,
// piloto-neondb.dump.age e manifesto.json.age), RECUPERACAO_IDENTIDADE
// (arquivo temporário da chave privada; nunca copiado nem impresso),
// AGE_BIN, PG_BIN (com initdb e pg_ctl). Opcionais: HC_PING_CONFERENCIA (URL
// de ping do check), CONFERENCIA_MODO (`real`, padrão, exige hc-ping.com;
// `ensaio`, só 127.0.0.1), AGENDA_OPS_DIR (padrão ~/AgendaCloud-operacoes).
//
// Saída 0 só com a restauração conferida e tudo apagado. A lógica está em
// conferencia-mensal-lib.mjs.
import { encerrarTodas } from "./operacao-piloto.mjs";
import { executarConferencia } from "./conferencia-mensal-lib.mjs";

executarConferencia(process.env, { processo: process })
  .then(({ aprovada }) => {
    if (!aprovada) process.exitCode = 1;
  })
  .catch(() => {
    console.log("ERRO: ERR_INESPERADO");
    console.log("RESULTADO: conferencia_reprovada");
    process.exitCode = 1;
  })
  .finally(() => encerrarTodas());
