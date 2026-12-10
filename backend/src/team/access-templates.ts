// Modelos de acesso em "Equipe e acessos" (Gerente, Profissional e
// Recepcionista): SUGESTÕES de permissões individuais que a tela do dono
// aplica ao formulário, para ele conferir, marcar ou desmarcar antes de salvar.
// Plano: docs/plans/modelos-de-acesso.md (tabela aprovada em 09/12/2026).
//
// O QUE UM MODELO NÃO É:
// - não é gravado: o vínculo guarda só as permissões individuais escolhidas
//   (linhas `GRANTED` e `APPROVAL`), conferidas pelo servidor como qualquer
//   outro conjunto (`validarConcessoesIndividuais`). Mudar um modelo aqui
//   nunca altera um acesso já cadastrado;
// - não concede nada sozinho nem limita nada: o acesso efetivo vem só das
//   permissões salvas;
// - não é o perfil antigo (`RECEPTIONIST_PERMISSIONS`, papel GERENTE): os
//   vínculos INDIVIDUAL ignoram o papel, e nada aqui converte um vínculo
//   LEGADO.
//
// Cada modelo é um conjunto FECHADO pelas dependências técnicas, com e sem o
// controle de caixa e com e sem profissional ligado (access-templates.spec.ts).
// A tela aplica só o que este dono pode conceder agora e diz o que ficou de
// fora e por quê. Personalizado não é um modelo: não sugere nada.
import { AUTHORIZE_PERMISSIONS, type ApprovableAction } from '../common/approval-access.js';
import { CASH_NOT_ENABLED_ITEM, isCashOffer, ordenarAutorizacoes, ordenarOferta, type OfferedPermission } from './individual-team-access.js';

export const ACCESS_TEMPLATE_KEYS = ['GERENTE', 'PROFISSIONAL', 'RECEPCIONISTA'] as const;
export type AccessTemplateKey = (typeof ACCESS_TEMPLATE_KEYS)[number];

export interface AccessTemplate {
  key: AccessTemplateKey;
  label: string;
  /** Em linguagem do dono: para quem serve e o que fica de fora. */
  description: string;
  /** Sugeridas como "permitida diretamente". */
  granted: readonly OfferedPermission[];
  /** Sugeridas como "somente com autorização" (só ações com três níveis). */
  approval: readonly ApprovableAction[];
}

const AGENDA_PROPRIA: readonly OfferedPermission[] = [
  'ATENDIMENTO_PROPRIO_VER',
  'ATENDIMENTO_PROPRIO_INICIAR',
  'ATENDIMENTO_PROPRIO_CONCLUIR',
  'ATENDIMENTO_PROPRIO_FALTA',
  'COMISSOES_PROPRIAS_VISUALIZAR',
];

export const ACCESS_TEMPLATES: readonly AccessTemplate[] = [
  {
    key: 'GERENTE',
    label: 'Gerente',
    description:
      'Cuida da operação inteira: agenda de todos, cadastros, recebimentos, estoque, vendas e caixa, e autoriza o que outras pessoas fazem somente com autorização. Não configura comissões. A equipe, as configurações e unificar clientes continuam só do dono.',
    granted: [
      ...AGENDA_PROPRIA,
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
      'CAIXA_ABRIR',
      'CAIXA_FECHAR',
      'CAIXA_ENTRADA',
      'CAIXA_SANGRIA',
      // As cinco permissões de autorizar pedidos de outra pessoa.
      ...AUTHORIZE_PERMISSIONS,
    ],
    approval: [],
  },
  {
    key: 'PROFISSIONAL',
    label: 'Profissional',
    description:
      'Atende os próprios clientes: vê a própria agenda, inicia, conclui e marca falta nos próprios atendimentos e vê as próprias comissões (com um profissional da Agenda ligado). Registra vendas e cancela as próprias somente com autorização. Não recebe pagamentos.',
    granted: [...AGENDA_PROPRIA, 'VENDAS_REGISTRAR'],
    approval: ['VENDAS_CANCELAR'],
  },
  {
    key: 'RECEPCIONISTA',
    label: 'Recepcionista',
    description:
      'Cuida do balcão: agenda de todos, solicitações, clientes, recebimentos, vendas e o próprio caixa. Consulta o estoque sem alterar produtos ou quantidades. Estorno, preço diferente, cancelamento e sangria, somente com autorização. Sem a Visão geral.',
    granted: [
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
      'PROFISSIONAIS_VISUALIZAR',
      'RECEBIMENTOS_VISUALIZAR',
      'RECEBIMENTOS_REGISTRAR',
      'ESTOQUE_VISUALIZAR',
      'VENDAS_REGISTRAR',
      'VENDAS_ESPERA_OUTRAS',
      'VENDAS_RECEBER',
      'VENDAS_RECEBER_OUTRAS',
      'CAIXA_ABRIR',
      'CAIXA_FECHAR',
      'CAIXA_ENTRADA',
    ],
    approval: ['RECEBIMENTOS_ESTORNAR', 'VENDAS_ALTERAR_PRECO', 'VENDAS_CANCELAR', 'CAIXA_SANGRIA'],
  },
];

/** O que a visão da Equipe manda à tela: cada modelo com o que vale NESTE
 * estabelecimento. Sem o controle de caixa, os itens do caixa saem (o
 * catálogo também não os mostra) e voltam explicados em `omitted`. O que
 * depende do dono, de adicional ou de profissional ligado a tela confere com
 * o catálogo, que já traz isso item a item. */
export function accessTemplatesView(cashControl: boolean): {
  key: AccessTemplateKey;
  label: string;
  description: string;
  granted: OfferedPermission[];
  approval: ApprovableAction[];
  omitted: { label: string; reason: string }[];
}[] {
  return ACCESS_TEMPLATES.map((m) => {
    const semCaixa = [...m.granted, ...m.approval].some(isCashOffer) && !cashControl;
    return {
      key: m.key,
      label: m.label,
      description: m.description,
      granted: ordenarOferta(m.granted.filter((p) => cashControl || !isCashOffer(p))),
      approval: ordenarAutorizacoes(m.approval.filter((a) => cashControl || !isCashOffer(a))),
      omitted: semCaixa ? [{ label: CASH_NOT_ENABLED_ITEM.label, reason: CASH_NOT_ENABLED_ITEM.reason }] : [],
    };
  });
}
