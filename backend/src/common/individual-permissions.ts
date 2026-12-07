// Catálogo e dependências do modelo INDIVIDUAL (docs/plans/permissoes-individuais.md,
// seções 2.2, 2.3, 5.2 e 5.3). Função pura, sem Nest e sem banco.
//
// INDIVIDUAL: vale só o que está concedido (`GRANTED` sem `DENIED`), com as
// dependências técnicas desta tabela. O papel antigo não limita nada e o
// cargo não entra no cálculo. `APPROVAL` não é `GRANTED`: até a autorização
// pontual (etapa 4), uma linha nesse modo é lida como não concedida.
//
// FORA do catálogo nesta etapa, e por isso nunca concedidos no INDIVIDUAL:
// - `ESTOQUE_GERENCIAR`: no modelo novo só valem os quatro códigos de
//   estoque (seção 5.3); no LEGADO ele continua valendo como os quatro;
// - os `*_AUTORIZAR`: só com a autorização pontual (etapa 4);
// - as áreas administrativas ainda não delegadas (escolha 2: configurações e
//   gestão da equipe): continuam só do dono até a etapa que implementar cada
//   delegação. As comissões de todos e a Visão geral já são concedíveis
//   (docs/plans/delegacoes-administrativas.md, etapas A e B);
// - `CAIXA_*`: etapa 5.
import type { ManagerPermission } from './manager-permissions.js';
import { STAFF_PERMISSIONS, type StaffPermission } from './staff-permissions.js';

/** Códigos do modelo novo que o LEGADO deriva das concessões de hoje
 * (seção 5.2) e que o INDIVIDUAL lê diretamente. Valores da migration 29. */
export const NEW_MODEL_PERMISSIONS = [
  'ESTOQUE_PRODUTOS',
  'ESTOQUE_MOVIMENTAR',
  'ESTOQUE_ESTORNAR',
  'ESTOQUE_CONFERIR',
  'VENDAS_RECEBER_OUTRAS',
] as const;
export type NewModelPermission = (typeof NEW_MODEL_PERMISSIONS)[number];

/** Códigos que só o modelo INDIVIDUAL concede (docs/plans/pdv-balcao.md,
 * seção 3.3): nenhuma concessão de hoje os deriva. No LEGADO, só o dono os
 * tem, barrado pelos `DENIED` desta tabela; gerente e recepcionista nunca,
 * nem com linha gravada. Sem concessão automática: a conversão de um vínculo
 * LEGADO também não os inclui (team/individual-team-access.ts). */
export const INDIVIDUAL_ONLY_OWNER_DENIALS = {
  // Venda digitada: a própria permissão e a de registrar vendas (a
  // dependência técnica).
  VENDAS_DIGITAR: ['VENDAS_DIGITAR', 'VENDAS_REGISTRAR'],
  // Esperas de outras pessoas (seção 3.4 do plano do PDV): o dono vê todas;
  // só o `DENIED` de registrar vendas o barra, como em toda nova venda.
  VENDAS_ESPERA_OUTRAS: ['VENDAS_REGISTRAR'],
  // Comissões de todos (docs/plans/delegacoes-administrativas.md, etapa A): as
  // restrições que o dono já tinha nas duas ações. Ver os recebimentos, no
  // dono, olha só `AGENDA_VISUALIZAR` (payments/payment-access.ts).
  COMISSOES_VISUALIZAR: ['COMISSOES_VISUALIZAR', 'AGENDA_VISUALIZAR'],
  COMISSOES_GERENCIAR: [
    'COMISSOES_VISUALIZAR',
    'AGENDA_VISUALIZAR',
    'COMISSOES_GERENCIAR',
    'PROFISSIONAIS_VISUALIZAR',
    'SERVICOS_VISUALIZAR',
  ],
  // Visão geral (etapa B do mesmo plano): no dono, a política de ver a agenda,
  // como sempre. Um `DENIED` do próprio código nunca teve efeito no dono.
  DASHBOARD_VISUALIZAR: ['AGENDA_VISUALIZAR'],
} as const satisfies Readonly<Record<string, readonly string[]>>;
export type IndividualOnlyPermission = keyof typeof INDIVIDUAL_ONLY_OWNER_DENIALS;

export function isIndividualOnlyPermission(valor: string): valor is IndividualOnlyPermission {
  return Object.hasOwn(INDIVIDUAL_ONLY_OWNER_DENIALS, valor);
}

/** O que as políticas perguntam a `accessCan`: as concessões de gerente de
 * hoje, os códigos novos e os que só o INDIVIDUAL concede. */
export type ModelPermission = ManagerPermission | NewModelPermission | IndividualOnlyPermission;

/** A própria agenda concedível no INDIVIDUAL (escolha 7). No LEGADO ela
 * continua automática pelo papel e pela confirmação (`ownAgenda`). */
export const OWN_AGENDA_PERMISSION = 'ATENDIMENTO_PROPRIO_VER';
export type OwnAgendaPermission = typeof OWN_AGENDA_PERMISSION;

/** Equivalência LEGADO dos códigos novos: o código vale quando TODAS estas
 * ações valem pela regra de hoje (com as dependências delas). No dono, os
 * `DENIED` que barram o código são os que barram estas ações. */
export const LEGACY_EQUIVALENTS: Readonly<Record<NewModelPermission, readonly ManagerPermission[]>> = {
  ESTOQUE_PRODUTOS: ['ESTOQUE_GERENCIAR'],
  ESTOQUE_MOVIMENTAR: ['ESTOQUE_GERENCIAR'],
  ESTOQUE_ESTORNAR: ['ESTOQUE_GERENCIAR'],
  ESTOQUE_CONFERIR: ['ESTOQUE_GERENCIAR'],
  // Receber a venda de outra pessoa hoje: receber e a consulta geral.
  VENDAS_RECEBER_OUTRAS: ['VENDAS_RECEBER', 'VENDAS_VISUALIZAR'],
};

/** Concessões de área do INDIVIDUAL (alcance de todos, e o de vendas, que é
 * o que a pessoa registrou), na ordem em que a matriz as agrupa. */
export const INDIVIDUAL_GRANTS = [
  'AGENDA_VISUALIZAR',
  'AGENDA_GERENCIAR',
  'AGENDAMENTO_CRIAR',
  'AGENDAMENTO_EDITAR',
  'AGENDAMENTO_CANCELAR',
  'SOLICITACOES_VISUALIZAR',
  'SOLICITACOES_TRATAR',
  'CONSUMIDORES_VISUALIZAR',
  'CONSUMIDORES_GERENCIAR',
  'SERVICOS_VISUALIZAR',
  'SERVICOS_GERENCIAR',
  'PROFISSIONAIS_VISUALIZAR',
  'PROFISSIONAIS_GERENCIAR',
  'RECEBIMENTOS_VISUALIZAR',
  'RECEBIMENTOS_REGISTRAR',
  'RECEBIMENTOS_ESTORNAR',
  'COMISSOES_VISUALIZAR',
  'COMISSOES_GERENCIAR',
  'DASHBOARD_VISUALIZAR',
  'ESTOQUE_VISUALIZAR',
  'ESTOQUE_PRODUTOS',
  'ESTOQUE_MOVIMENTAR',
  'ESTOQUE_ESTORNAR',
  'ESTOQUE_CONFERIR',
  'VENDAS_REGISTRAR',
  'VENDAS_DIGITAR',
  'VENDAS_ESPERA_OUTRAS',
  'VENDAS_RECEBER',
  'VENDAS_RECEBER_OUTRAS',
  'VENDAS_ALTERAR_PRECO',
  'VENDAS_VISUALIZAR',
  'VENDAS_CANCELAR',
  'VENDAS_ESTORNAR_RECEBIMENTO',
] as const satisfies readonly ModelPermission[];
export type IndividualGrant = (typeof INDIVIDUAL_GRANTS)[number];

/** Dependências técnicas no INDIVIDUAL (seção 2.3), já com o fechamento: a
 * lista de cada uma inclui as dependências das dependências. Dependência de
 * conveniência (VENDAS_RECEBER sem VENDAS_REGISTRAR) não entra: é sugestão
 * da tela, nunca imposta pelo servidor. */
export const INDIVIDUAL_PERMISSION_REQUIRES: Readonly<Record<IndividualGrant, readonly IndividualGrant[]>> = {
  AGENDA_VISUALIZAR: ['PROFISSIONAIS_VISUALIZAR'],
  AGENDA_GERENCIAR: ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  AGENDAMENTO_CRIAR: ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'SERVICOS_VISUALIZAR', 'CONSUMIDORES_VISUALIZAR'],
  AGENDAMENTO_EDITAR: ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'SERVICOS_VISUALIZAR'],
  AGENDAMENTO_CANCELAR: ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  SOLICITACOES_VISUALIZAR: [],
  SOLICITACOES_TRATAR: ['SOLICITACOES_VISUALIZAR'],
  CONSUMIDORES_VISUALIZAR: [],
  CONSUMIDORES_GERENCIAR: ['CONSUMIDORES_VISUALIZAR'],
  SERVICOS_VISUALIZAR: [],
  SERVICOS_GERENCIAR: ['SERVICOS_VISUALIZAR'],
  PROFISSIONAIS_VISUALIZAR: [],
  PROFISSIONAIS_GERENCIAR: ['PROFISSIONAIS_VISUALIZAR'],
  RECEBIMENTOS_VISUALIZAR: ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  RECEBIMENTOS_REGISTRAR: ['RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  RECEBIMENTOS_ESTORNAR: ['RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  // O relatório de todos mostra atendimentos, clientes e dinheiro: exige as
  // duas consultas. Configurar exige consultar e, como no dono, ver os
  // profissionais e os serviços das regras.
  COMISSOES_VISUALIZAR: ['RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  COMISSOES_GERENCIAR: [
    'COMISSOES_VISUALIZAR',
    'RECEBIMENTOS_VISUALIZAR',
    'AGENDA_VISUALIZAR',
    'PROFISSIONAIS_VISUALIZAR',
    'SERVICOS_VISUALIZAR',
  ],
  // Só abre a página: não exige nem traz nenhuma consulta. O que aparece nela
  // depende das consultas que a pessoa já tem (dashboard/dashboard-access.ts).
  DASHBOARD_VISUALIZAR: [],
  ESTOQUE_VISUALIZAR: [],
  ESTOQUE_PRODUTOS: ['ESTOQUE_VISUALIZAR'],
  ESTOQUE_MOVIMENTAR: ['ESTOQUE_VISUALIZAR'],
  ESTOQUE_ESTORNAR: ['ESTOQUE_VISUALIZAR'],
  ESTOQUE_CONFERIR: ['ESTOQUE_VISUALIZAR'],
  VENDAS_REGISTRAR: [],
  // Venda digitada: dependência técnica em registrar vendas (seção 3.3 do
  // plano do PDV).
  VENDAS_DIGITAR: ['VENDAS_REGISTRAR'],
  // Ver, retomar, atualizar e descartar a espera de outra pessoa (seção 3.4
  // do plano do PDV): dependência técnica em registrar vendas.
  VENDAS_ESPERA_OUTRAS: ['VENDAS_REGISTRAR'],
  VENDAS_RECEBER: [],
  VENDAS_RECEBER_OUTRAS: ['VENDAS_RECEBER'],
  VENDAS_ALTERAR_PRECO: ['VENDAS_REGISTRAR'],
  VENDAS_VISUALIZAR: [],
  // Cancelar a própria venda não exige a consulta geral (escolha 6). A de
  // outra pessoa exige, e quem confere é a rota, que sabe de quem é a venda
  // (`canCancelSale` em sales/sales-access.ts).
  VENDAS_CANCELAR: [],
  VENDAS_ESTORNAR_RECEBIMENTO: ['VENDAS_VISUALIZAR'],
};

/** Tudo o que uma linha `GRANTED` pode liberar no INDIVIDUAL. */
export const INDIVIDUAL_PERMISSIONS = [...INDIVIDUAL_GRANTS, OWN_AGENDA_PERMISSION, ...STAFF_PERMISSIONS] as const;
export type IndividualPermission = IndividualGrant | OwnAgendaPermission | StaffPermission;

export function isIndividualGrant(valor: string): valor is IndividualGrant {
  return (INDIVIDUAL_GRANTS as readonly string[]).includes(valor);
}

export function isNewModelPermission(valor: string): valor is NewModelPermission {
  return (NEW_MODEL_PERMISSIONS as readonly string[]).includes(valor);
}
