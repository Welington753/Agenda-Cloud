// Contrato com o provedor de WhatsApp. A implementação real é a Cloud API
// oficial da Meta (`whatsapp-meta-provider.ts`), montada só pelo comando
// avulso da fila (`executar-fila.ts`) com envio LIGADO por configuração
// explícita. O provedor simulado dos testes mora em `testing/`, pasta que o
// build de produção (tsconfig.build.json) não compila: nenhum caminho de
// produção consegue instanciá-lo. Ver docs/plans/whatsapp-oficial-etapa-1.md.
import type { ParametrosNomeados } from './notification-messages.js';
import type { TipoDeNotificacao } from './notification-policy.js';

export interface MensagemParaEnviar {
  /** Telefone internacional só com dígitos (ex.: 5511900000000). */
  para: string;
  /** Modelo (template) da mensagem — na API oficial, um template aprovado. */
  modelo: TipoDeNotificacao;
  /** Valores do modelo, na ordem. Nunca dados do serviço. */
  parametros: string[];
  /** Os mesmos valores, por nome; o modelo escolhe quais usa
   * (`PARAMETROS_DO_MODELO`). */
  parametrosNomeados: ParametrosNomeados;
  /** Texto equivalente, para registro e para provedores sem template. Nunca
   * vai para log. */
  texto: string;
  /** Mesma chave para a mesma tarefa: provedor idempotente descarta repetição. */
  chaveDeIdempotencia: string;
  /** Id da tarefa (`notification_jobs.id`), sem dado pessoal: o provedor o
   * devolve no retorno de status, para reconciliar a tarefa depois. */
  referencia: string;
}

/**
 * Resultado de UMA tentativa. Todo `erro` e todo `motivo` são CÓDIGOS
 * curtos (ex.: `META_131026`, `TEMPO_ESGOTADO`), nunca texto vindo de fora:
 * vão para `notification_jobs.last_error` e para a saída do comando.
 *
 * - `aceita`: o provedor aceitou e devolveu o id da mensagem. NÃO é entrega —
 *   a entrega chega depois, pelo retorno do provedor (`DELIVERED`). `motivo`
 *   marca aceite com ressalva (mensagem retida ou pausada pela Meta).
 * - `recusada`: o provedor respondeu que NÃO aceitou, por motivo conhecido.
 *   `definitiva` (destinatário sem WhatsApp, bloqueio) não é repetida; a
 *   temporária (indisponível, limite) volta para a fila. `pausarLote`: limite
 *   de taxa da conta — continuar o lote só gastaria tentativas.
 * - `incerta`: sem resposta conclusiva (tempo esgotado, conexão caiu depois
 *   de enviar, resposta ilegível). Pode ter sido aceita: nunca é reenviada
 *   por provedor não idempotente.
 * - `interromper`: recusa explícita que não é do destinatário (token,
 *   permissão, template, conta) ou que ninguém classificou. A tarefa volta
 *   para a fila sem gastar tentativa e o lote para: um problema de
 *   configuração não pode inutilizar a fila inteira.
 */
export type ResultadoDoEnvio =
  | { tipo: 'aceita'; idDaMensagem: string; motivo?: string }
  | { tipo: 'recusada'; definitiva: boolean; erro: string; pausarLote?: boolean }
  | { tipo: 'incerta'; erro: string }
  | { tipo: 'interromper'; erro: string };

export interface ProvedorWhatsapp {
  /** `true` só se o provedor garante descartar a mesma `chaveDeIdempotencia`
   * repetida. Sem isso, resultado incerto nunca é reenviado sozinho. */
  readonly idempotente: boolean;
  enviar(mensagem: MensagemParaEnviar): Promise<ResultadoDoEnvio>;
}
