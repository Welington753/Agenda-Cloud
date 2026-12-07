// O que impede "Remover acesso" (docs/plans/equipe-acessos-e-plano.md,
// "Remover ou suspender"). Uma fonte só para as duas remoções: a do dono
// (team.service.ts) e a da administração (accounts-admin.service.ts).
//
// Remover apaga o vínculo. Vendas, recebimentos e reservas guardam a CONTA de
// quem fez e não impedem. Três tabelas guardam o VÍNCULO e o banco recusa
// apagá-lo (ON DELETE RESTRICT):
//
// - `sale_drafts`: venda em espera que a pessoa guardou ou alterou por último.
//   É pendência: concluída ou descartada a espera, a linha sai. Código
//   `ACESSO_COM_ESPERAS`.
// - `cash_sessions` e `cash_movements`: caixas, movimentos e autorizações.
//   Nunca são apagados, então a remoção nunca mais será possível. Código
//   `ACESSO_COM_HISTORICO`, que vence quando há também esperas: resolvê-las
//   não libera a remoção, e a mensagem não promete isso.
//
// Nada aqui descarta, transfere ou muda autoria. Quem chama já travou o
// vínculo com FOR UPDATE: uma espera ou um caixa em gravação termina antes da
// leitura, e nenhum novo nasce até o fim da transação (a chave estrangeira
// espera a mesma trava). `test/remover-acesso-postgres.db-e2e-spec.ts` reprova
// se uma tabela nova passar a impedir a remoção sem entrar aqui.
import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { linhasDe } from '../common/linhas-de.js';

export interface HeldSaleOfMembership {
  number: number;
  kind: 'PRODUTOS' | 'DIGITADA';
  createdByMembershipId: string;
}

export interface RemovalBlockers {
  heldSales: HeldSaleOfMembership[];
  cashHistory: boolean;
}

export async function removalBlockers(manager: EntityManager, tenantId: string, membershipId: string): Promise<RemovalBlockers> {
  const esperas = linhasDe<{ number: number; kind: HeldSaleOfMembership['kind']; created_by_membership_id: string }>(
    await manager.query(
      `SELECT number, kind, created_by_membership_id FROM sale_drafts
        WHERE tenant_id = $1 AND (created_by_membership_id = $2 OR updated_by_membership_id = $2) ORDER BY number`,
      [tenantId, membershipId],
    ),
  );
  const [caixa] = linhasDe<{ historico: boolean }>(
    await manager.query(
      `SELECT EXISTS (SELECT 1 FROM cash_sessions WHERE tenant_id = $1 AND (membership_id = $2 OR closed_by_membership_id = $2))
           OR EXISTS (SELECT 1 FROM cash_movements WHERE tenant_id = $1 AND (actor_membership_id = $2 OR approved_by_membership_id = $2)) AS historico`,
      [tenantId, membershipId],
    ),
  );
  return {
    heldSales: esperas.map((e) => ({ number: Number(e.number), kind: e.kind, createdByMembershipId: e.created_by_membership_id })),
    cashHistory: caixa.historico,
  };
}

/** Quem pede a remoção, para a mensagem dizer só o que essa pessoa pode fazer. */
export type RemovalRequester =
  /** `canResolve`: alcança todas as esperas agora (permissões e adicionais). */
  | { by: 'DONO'; suspended: boolean; canResolve: boolean }
  | { by: 'PORTAL'; suspended: boolean; targetIsOwner: boolean };

const MAX_NUMEROS = 10;

function listaDeNumeros(numeros: readonly number[]): string {
  const visiveis = numeros.slice(0, MAX_NUMEROS);
  const resto = numeros.length - visiveis.length;
  if (resto > 0) return `nº ${visiveis.join(', ')} e mais ${resto}`;
  return visiveis.length === 1 ? `nº ${visiveis[0]}` : `nº ${visiveis.slice(0, -1).join(', ')} e ${visiveis[visiveis.length - 1]}`;
}

function comoBloquear(quem: RemovalRequester): string {
  if (quem.suspended) return 'O acesso já está suspenso: a pessoa não entra neste estabelecimento, e os registros continuam guardados.';
  if (quem.by === 'DONO') return 'Para impedir a entrada, suspenda o acesso: vale já na próxima ação da pessoa e nada é apagado.';
  return quem.targetIsOwner
    ? 'Para impedir a entrada, bloqueie a conta: isso vale para todos os estabelecimentos dela, e nada é apagado.'
    : 'Para impedir a entrada, o dono suspende o acesso em Equipe e acessos, e nada é apagado.';
}

/** A recusa da remoção, ou `null` quando nada impede. */
export function removalRefusal({ heldSales, cashHistory }: RemovalBlockers, quem: RemovalRequester): ConflictException | null {
  if (!cashHistory && heldSales.length === 0) return null;
  const numeros = heldSales.map((e) => e.number);
  const canResolve = quem.by === 'DONO' && quem.canResolve;
  const corpo = { heldSales: { count: numeros.length, numbers: numeros.slice(0, MAX_NUMEROS), canResolve } };
  if (cashHistory) {
    return new ConflictException({
      code: 'ACESSO_COM_HISTORICO',
      message: [
        'Este acesso não pode ser removido: a pessoa tem histórico de caixa, que fica guardado para sempre com o nome dela.',
        ...(numeros.length ? ['Concluir ou descartar as vendas em espera não muda isso.'] : []),
        comoBloquear(quem),
      ].join(' '),
      ...corpo,
    });
  }
  const uma = numeros.length === 1;
  const oQueHa = uma
    ? `há 1 venda em espera guardada ou alterada por esta pessoa (${listaDeNumeros(numeros)})`
    : `há ${numeros.length} vendas em espera guardadas ou alteradas por esta pessoa (${listaDeNumeros(numeros)})`;
  const comoResolver =
    quem.by === 'PORTAL'
      ? `${uma ? 'Ela precisa' : 'Elas precisam'} ser ${uma ? 'concluída ou descartada' : 'concluídas ou descartadas'} no próprio estabelecimento antes da remoção.`
      : quem.canResolve
        ? `Conclua ou descarte ${uma ? 'essa espera' : 'essas esperas'} e tente remover de novo.`
        : `Sua conta não alcança ${uma ? 'essa espera' : 'todas essas esperas'} agora, por falta do adicional ou por uma restrição.`;
  return new ConflictException({
    code: 'ACESSO_COM_ESPERAS',
    message: [`Este acesso não pode ser removido agora: ${oQueHa}.`, comoResolver, comoBloquear(quem)].join(' '),
    ...corpo,
  });
}
