// Preferência de mensagens automáticas pelo WhatsApp, POR NÚMERO e por
// estabelecimento (docs/plans/whatsapp-oficial-etapa-2-consentimento.md,
// seções 3 a 7). Fonte única para o agendamento público, a ficha do cliente e
// o executor da fila.
//
// - Os eventos ficam em `whatsapp_consent_events` (só INSERT; migration
//   ConsumerIdentity). Nada aqui altera ou apaga evento.
// - EQUIVALÊNCIA: dentro do estabelecimento, eventos de números com a mesma
//   `consumer_phone_match_key` contam como do mesmo número (as formas de 8 e
//   9 dígitos do mesmo celular). Número sem chave compara só o texto exato.
//   A comparação usa a função do banco, nunca uma cópia em TypeScript.
// - Evento atual: o mais recente; no empate de horário, a retirada; depois o
//   maior id. É a regra de `whatsapp_consent_current`, que continua no banco
//   para a API anterior.
// - Nada aqui escreve log: nem telefone, nem nome, nem id de evento.
import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { linhasDe } from '../common/linhas-de.js';

export type TipoDoEvento = 'OPT_IN' | 'OPT_OUT';

/** Canal pelo qual o cliente deu o aceite ao estabelecimento (D4). */
export const CANAIS_DO_ACEITE = ['PRESENCIAL', 'TELEFONE', 'MENSAGEM'] as const;
export type CanalDoAceite = (typeof CANAIS_DO_ACEITE)[number];

/** Origens gravadas por esta etapa (`source`, `varchar(40)` sem CHECK). */
export const ORIGEM_AGENDAMENTO_PUBLICO = 'AGENDAMENTO_PUBLICO';
export const ORIGEM_RETIRADA_PELO_ESTABELECIMENTO = 'ESTABELECIMENTO_RETIRADA';

export function origemDoAceite(canal: CanalDoAceite, retomada: boolean): string {
  return retomada ? `ESTABELECIMENTO_RETOMADA_${canal}` : `ESTABELECIMENTO_${canal}`;
}

export interface EventoDoNumero {
  /** `bigint` do banco, como texto. */
  id: string;
  kind: TipoDoEvento;
  source: string;
  occurredAt: Date;
  recordedByUserId: string | null;
}

export interface EventoDoHistorico extends EventoDoNumero {
  recordedByName: string | null;
}

/** Filtro do número equivalente: `$1` = estabelecimento; `telefone` é a
 * expressão SQL do telefone normalizado (parâmetro ou coluna). */
function filtroDoNumero(telefone: string): string {
  return `e.tenant_id = $1
  AND (e.whatsapp_normalized = ${telefone}
       OR (consumer_phone_match_key(${telefone}) IS NOT NULL
           AND consumer_phone_match_key(e.whatsapp_normalized) = consumer_phone_match_key(${telefone})))`;
}

/** `$1` = estabelecimento, `$2` = telefone normalizado. */
const DO_NUMERO = filtroDoNumero('$2::text');

const ORDEM = `ORDER BY e.occurred_at DESC, (e.kind = 'OPT_OUT') DESC, e.id DESC`;

interface LinhaDoEvento {
  id: string;
  kind: TipoDoEvento;
  source: string;
  occurred_at: Date | string;
  recorded_by_user_id: string | null;
  recorded_by_name?: string | null;
}

function eventoDaLinha(linha: LinhaDoEvento): EventoDoNumero {
  return {
    id: String(linha.id),
    kind: linha.kind,
    source: linha.source,
    occurredAt: new Date(linha.occurred_at),
    recordedByUserId: linha.recorded_by_user_id ?? null,
  };
}

/**
 * Serializa, até o fim da transação, quem decide sobre a preferência do MESMO
 * número (pela chave de equivalência) no estabelecimento. A trava de
 * `travarTelefoneDoCliente` é pelo texto exato e não alcança a outra forma do
 * número. Tomada SEMPRE por último: depois da trava do telefone e das linhas
 * de cadastro e de reserva.
 */
export async function travarPreferenciaDoNumero(
  manager: EntityManager,
  tenantId: string,
  telefoneNormalizado: string,
): Promise<void> {
  await manager.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(
       'whatsapp-consent:' || $1::text || ':' || coalesce(consumer_phone_match_key($2::text), $2::text), 0))`,
    [tenantId, telefoneNormalizado],
  );
}

/** Evento atual do número equivalente no estabelecimento, ou `null`. */
export async function eventoAtualDoNumero(
  manager: EntityManager,
  tenantId: string,
  telefoneNormalizado: string,
): Promise<EventoDoNumero | null> {
  const [linha] = linhasDe<LinhaDoEvento>(
    await manager.query(
      `SELECT e.id, e.kind, e.source, e.occurred_at, e.recorded_by_user_id
         FROM whatsapp_consent_events e
        WHERE ${DO_NUMERO}
        ${ORDEM}
        LIMIT 1`,
      [tenantId, telefoneNormalizado],
    ),
  );
  return linha ? eventoDaLinha(linha) : null;
}

/**
 * Evento atual de vários números de uma vez (central de mensagens), pela
 * mesma regra de `eventoAtualDoNumero`: o número equivalente, o mais
 * recente e, no empate, a retirada. Número sem evento fica de fora do mapa.
 */
export async function tiposAtuaisDosNumeros(
  manager: EntityManager,
  tenantId: string,
  telefones: readonly string[],
): Promise<Map<string, TipoDoEvento>> {
  const distintos = [...new Set(telefones)];
  if (distintos.length === 0) return new Map();
  const linhas = linhasDe<{ telefone: string; kind: TipoDoEvento }>(
    await manager.query(
      `SELECT p.telefone, ev.kind
         FROM unnest($2::text[]) AS p(telefone)
         JOIN LATERAL (
           SELECT e.kind
             FROM whatsapp_consent_events e
            WHERE ${filtroDoNumero('p.telefone')}
            ${ORDEM}
            LIMIT 1
         ) ev ON true`,
      [tenantId, distintos],
    ),
  );
  return new Map(linhas.map((l) => [l.telefone, l.kind]));
}

/** Mesmo número pela regra de equivalência (formas de 8 e 9 dígitos). */
export async function mesmoNumero(manager: EntityManager, a: string, b: string): Promise<boolean> {
  if (a === b) return true;
  const [linha] = linhasDe<{ igual: boolean }>(
    await manager.query(
      `SELECT (consumer_phone_match_key($1::text) IS NOT NULL
               AND consumer_phone_match_key($1::text) = consumer_phone_match_key($2::text)) AS igual`,
      [a, b],
    ),
  );
  return linha?.igual === true;
}

export const LIMITE_DO_HISTORICO = 20;

/**
 * Os eventos mais recentes do número equivalente no estabelecimento, com o
 * nome de quem registrou. Nunca devolve o telefone.
 */
export async function historicoDoNumero(
  manager: EntityManager,
  tenantId: string,
  telefoneNormalizado: string,
  limite: number = LIMITE_DO_HISTORICO,
): Promise<{ eventos: EventoDoHistorico[]; total: number }> {
  const linhas = linhasDe<LinhaDoEvento & { total: number }>(
    await manager.query(
      `SELECT e.id, e.kind, e.source, e.occurred_at, e.recorded_by_user_id,
              u.name AS recorded_by_name, count(*) OVER ()::int AS total
         FROM whatsapp_consent_events e
         LEFT JOIN users u ON u.id = e.recorded_by_user_id
        WHERE ${DO_NUMERO}
        ${ORDEM}
        LIMIT $3`,
      [tenantId, telefoneNormalizado, limite],
    ),
  );
  return {
    eventos: linhas.map((l) => ({ ...eventoDaLinha(l), recordedByName: l.recorded_by_name ?? null })),
    total: linhas[0]?.total ?? 0,
  };
}

/** Cadastros ATIVOS do estabelecimento com o número equivalente. */
export async function cadastrosComONumero(
  manager: EntityManager,
  tenantId: string,
  telefoneNormalizado: string,
): Promise<number> {
  const [linha] = linhasDe<{ n: number }>(
    await manager.query(
      `SELECT count(*)::int AS n FROM consumers c
        WHERE c.tenant_id = $1 AND c.merged_into_consumer_id IS NULL
          AND (c.whatsapp_normalized = $2::text
               OR (consumer_phone_match_key($2::text) IS NOT NULL
                   AND c.phone_match_key = consumer_phone_match_key($2::text)))`,
      [tenantId, telefoneNormalizado],
    ),
  );
  return linha?.n ?? 0;
}

/**
 * Motivo para não enviar pela preferência do número (D7), ou `null` quando
 * há autorização. `BLOQUEADO_PELO_NUMERO` ("SAIR") entra na etapa do webhook.
 */
export function motivoDaPreferencia(evento: Pick<EventoDoNumero, 'kind'> | null): string | null {
  if (!evento) return 'SEM_AUTORIZACAO';
  if (evento.kind === 'OPT_OUT') return 'AUTORIZACAO_RETIRADA';
  return null;
}

/**
 * O formulário público só grava aceite quando o número não tem NENHUM evento
 * no estabelecimento: com aceite, já está; com retirada, o público não a
 * desfaz (D2).
 */
export function publicoGravaAceite(aceita: boolean | undefined, atual: EventoDoNumero | null): boolean {
  return aceita === true && atual === null;
}

/**
 * Instante do evento novo: o do servidor, nunca retroativo. Se coincidir com
 * o evento atual (mesmo milissegundo), avança 1 ms para que a mudança de
 * estado seja de fato a mais recente: no empate a retirada venceria, e uma
 * nova autorização gravada logo depois dela não valeria.
 */
export function instanteDoNovoEvento(agora: Date, atual: Pick<EventoDoNumero, 'occurredAt'> | null): Date {
  if (!atual || agora.getTime() > atual.occurredAt.getTime()) return agora;
  return new Date(atual.occurredAt.getTime() + 1);
}

export const RETIRADA_ANTERIOR_MESSAGE =
  'O cliente retirou a autorização de mensagens automáticas. Para voltar, registre a nova autorização com o canal e a confirmação.';
export const RETIRADA_ALTERADA_MESSAGE =
  'A situação das mensagens deste cliente mudou enquanto a tela estava aberta. Confira de novo antes de registrar.';
export const SEM_TELEFONE_PARA_MENSAGENS_MESSAGE =
  'Este cliente não tem telefone cadastrado. Inclua o telefone na ficha antes de registrar a preferência de mensagens.';

/** A retirada atual, como a tela precisa para o passo de nova autorização. */
export interface RetiradaAtual {
  id: string;
  desde: string;
  origem: string;
}

export function retiradaDoEvento(evento: EventoDoNumero): RetiradaAtual {
  return { id: evento.id, desde: evento.occurredAt.toISOString(), origem: evento.source };
}

/** Aceite simples com retirada atual (D3): a tela abre o passo próprio. */
export function retiradaAnterior(atual: EventoDoNumero): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: 'RETIRADA_ANTERIOR',
    message: RETIRADA_ANTERIOR_MESSAGE,
    retirada: retiradaDoEvento(atual),
  });
}

/** A retirada que a tela mostrou não é mais a atual: o passo recomeça. */
export function retiradaAlterada(atual: EventoDoNumero | null): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: 'RETIRADA_ALTERADA',
    message: RETIRADA_ALTERADA_MESSAGE,
    ...(atual?.kind === 'OPT_OUT' ? { retirada: retiradaDoEvento(atual) } : {}),
  });
}

/** Mesmo `code` do cadastro sem telefone; texto desta finalidade. */
export function semTelefoneParaMensagens(): ConflictException {
  return new ConflictException({ statusCode: 409, code: 'CLIENTE_SEM_TELEFONE', message: SEM_TELEFONE_PARA_MENSAGENS_MESSAGE });
}
