// Conferência, no servidor, de um conjunto de permissões que o dono quer
// deixar num acesso de equipe — a mesma na criação e na troca. Quem recebe o
// quê:
//
// - as três ações sobre os PRÓPRIOS atendimentos: quem tem profissional
//   ligado (todo PROFISSIONAL; o GERENTE só se tiver);
// - as áreas do estabelecimento (common/manager-permissions.ts): GERENTE
//   todas; RECEPCIONISTA só as de `RECEPTIONIST_PERMISSIONS` (vender, receber
//   as próprias vendas e alterar o preço numa venda nova). Sempre com as
//   dependências de cada uma junto, para o dono ver e confirmar o conjunto
//   que de fato vale;
// - só o que o próprio dono pode fazer (conferido para o que ENTRA: retirar
//   é sempre possível, mesmo que o dono tenha perdido a permissão depois).
import { ConflictException } from '@nestjs/common';
import {
  MANAGER_PERMISSION_META,
  isManagerPermission,
  isReceptionistPermission,
  missingManagerRequirements,
  type ManagerPermission,
} from '../common/manager-permissions.js';
import { isStaffPermission } from '../common/staff-permissions.js';
import type { TeamRole } from './staff-access.js';
import type { TeamManager } from './team-authorization.js';
import type { TeamPermission } from './team.dto.js';

const conflito = (code: string, message: string) => new ConflictException({ code, message });

// A conferência da permissão de funcionário fica em common/staff-permissions.ts
// (a base comum também a usa); reexportada aqui.
export { isStaffPermission };

/** Receber e estornar (vendas e atendimentos) no modelo anterior. */
export const RECEBER_OU_ESTORNAR = ['VENDAS_RECEBER', 'VENDAS_ESTORNAR_RECEBIMENTO', 'RECEBIMENTOS_REGISTRAR', 'RECEBIMENTOS_ESTORNAR'] as const;

/** Receber e estornar venda no modelo anterior. */
export const RECEBER_OU_ESTORNAR_VENDA = ['VENDAS_RECEBER', 'VENDAS_ESTORNAR_RECEBIMENTO'] as const;

export function validarConcessoes(
  gestor: Pick<TeamManager, 'grantable' | 'grantableManager'> & Partial<Pick<TeamManager, 'managerWithoutFeature' | 'cashControl' | 'pdvCashRequired'>>,
  alvo: { role: TeamRole; withProfessional: boolean },
  conjunto: readonly TeamPermission[],
  novas: readonly TeamPermission[] = conjunto,
): void {
  // Com o controle de caixa ativo, receber e estornar entram no caixa aberto
  // de quem executa, e o modelo anterior não comporta o caixa: concedê-los por
  // aqui deixaria a pessoa com um acesso que nunca funciona (seção 4.1).
  if (gestor.cashControl && novas.some((p) => (RECEBER_OU_ESTORNAR as readonly string[]).includes(p))) {
    throw conflito(
      'CAIXA_EXIGE_ACESSO_INDIVIDUAL',
      'Com o controle de caixa ativo, receber e estornar só se liberam pelas permissões individuais, junto com o caixa.',
    );
  }
  // Com o caixa obrigatório no PDV, receber e estornar venda exigem o caixa
  // aberto de quem executa, que o modelo anterior nunca abre
  // (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4).
  if (gestor.pdvCashRequired && novas.some((p) => (RECEBER_OU_ESTORNAR_VENDA as readonly string[]).includes(p))) {
    throw conflito(
      'CAIXA_EXIGE_ACESSO_INDIVIDUAL',
      'Receber e estornar vendas exigem o caixa aberto de quem recebe: libere pelas permissões individuais, junto com o caixa.',
    );
  }
  const proprias = conjunto.filter(isStaffPermission);
  const areas = conjunto.filter(isManagerPermission);
  if (proprias.length && !alvo.withProfessional) {
    throw conflito(
      'PERMISSAO_NAO_SE_APLICA',
      'As ações sobre os próprios atendimentos valem só para um acesso com profissional ligado.',
    );
  }
  if (alvo.role === 'RECEPCIONISTA') {
    if (areas.some((p) => !isReceptionistPermission(p))) {
      throw conflito(
        'PERMISSAO_NAO_SE_APLICA',
        'Ao perfil Recepcionista só se concedem: registrar vendas, receber vendas e alterar o preço numa venda nova.',
      );
    }
  } else if (areas.length && alvo.role !== 'GERENTE') {
    throw conflito('PERMISSAO_NAO_SE_APLICA', 'As áreas do estabelecimento só podem ser concedidas ao perfil Gerente.');
  }
  const semAdicional = novas.filter((p) => gestor.managerWithoutFeature?.includes(p as ManagerPermission));
  if (semAdicional.length) {
    throw conflito(
      'RECURSO_NAO_CONTRATADO',
      'Esta área depende de um adicional que o estabelecimento não contratou (ex.: Estoque ou Vendas).',
    );
  }
  const indevidas = novas.filter((p) =>
    isStaffPermission(p) ? !gestor.grantable.includes(p) : !gestor.grantableManager.includes(p as ManagerPermission),
  );
  if (indevidas.length) {
    throw conflito(
      'PERMISSAO_NAO_DISPONIVEL',
      'Você só pode liberar o que você mesmo pode fazer neste estabelecimento.',
    );
  }
  const faltam = missingManagerRequirements(areas);
  if (faltam.length) {
    throw conflito(
      'PERMISSOES_INCOMPLETAS',
      `Para valer, este conjunto precisa também de: ${faltam.map((p) => MANAGER_PERMISSION_META[p].label.toLowerCase()).join('; ')}.`,
    );
  }
}
