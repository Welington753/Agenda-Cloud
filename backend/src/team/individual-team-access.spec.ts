// Catálogo, disponibilidade, conferência e conversão das permissões
// individuais na tela do dono. Os esperados são listas escritas à mão a
// partir do plano (docs/plans/permissoes-individuais.md, seções 2.2, 2.3,
// 5.2 e 5.3), nunca recalculadas pelo código avaliado.
import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { effectiveOverrides, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import type { AccessSubject } from '../common/access-evaluation.js';
import {
  INDIVIDUAL_OFFER,
  NOT_YET_AVAILABLE,
  notYetAvailable,
  isCashOffer,
  OFFER_REQUIRES,
  accessVersion,
  faltamNoConjunto,
  individualAvailability,
  individualApprovalFromRows,
  individualGrantedFromRows,
  individualMeta,
  legacyAccessAsIndividual,
  storedGrantsFor,
  validarConcessoesIndividuais,
  type OfferedPermission,
} from './individual-team-access.js';

const OFERTA_ESPERADA = [
  'ATENDIMENTO_PROPRIO_VER',
  'ATENDIMENTO_PROPRIO_INICIAR',
  'ATENDIMENTO_PROPRIO_CONCLUIR',
  'ATENDIMENTO_PROPRIO_FALTA',
  'COMISSOES_PROPRIAS_VISUALIZAR',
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
  // Comissões de todos (plano das delegações administrativas, etapa A).
  'COMISSOES_VISUALIZAR',
  'COMISSOES_GERENCIAR',
  // Visão geral (etapa B do mesmo plano).
  'DASHBOARD_VISUALIZAR',
  'ESTOQUE_VISUALIZAR',
  'ESTOQUE_PRODUTOS',
  'ESTOQUE_MOVIMENTAR',
  'ESTOQUE_ESTORNAR',
  'ESTOQUE_CONFERIR',
  'VENDAS_REGISTRAR',
  // Venda digitada (plano do PDV, seção 3.3).
  'VENDAS_DIGITAR',
  // Esperas de outras pessoas (plano do PDV, seção 3.4).
  'VENDAS_ESPERA_OUTRAS',
  'VENDAS_RECEBER',
  'VENDAS_RECEBER_OUTRAS',
  'VENDAS_ALTERAR_PRECO',
  'VENDAS_VISUALIZAR',
  'VENDAS_CANCELAR',
  'VENDAS_ESTORNAR_RECEBIMENTO',
  // Etapa 5: o próprio caixa (só com o controle de caixa ativo).
  'CAIXA_ABRIR',
  'CAIXA_FECHAR',
  'CAIXA_ENTRADA',
  'CAIXA_SANGRIA',
  // Etapa 4: autorizar pedidos de outra pessoa (e a sangria, etapa 5).
  'VENDAS_ALTERAR_PRECO_AUTORIZAR',
  'VENDAS_CANCELAR_AUTORIZAR',
  'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
  'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
  'CAIXA_SANGRIA_AUTORIZAR',
];

const DONO: AccessSubject = { role: EstablishmentRole.DONO, accessModel: 'LEGADO' };
const TODOS = new Set([FeatureKey.ESTOQUE, FeatureKey.VENDAS, FeatureKey.COMISSOES]);
const g = (...ps: string[]): PermissionOverrideLike[] => ps.map((permission) => ({ permission, mode: 'GRANTED' }) as PermissionOverrideLike);
const d = (...ps: string[]): PermissionOverrideLike[] => ps.map((permission) => ({ permission, mode: 'DENIED' }) as PermissionOverrideLike);
const indisponiveis = (m: ReadonlyMap<OfferedPermission, string | null>) =>
  [...m].filter(([, motivo]) => motivo !== null).map(([p, motivo]) => `${p}:${motivo}`);

function codigo(fn: () => void): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof ConflictException) return (e.getResponse() as { code: string }).code;
    throw e;
  }
  return undefined;
}

describe('catálogo oferecido ao dono', () => {
  it('só o que está implementado de ponta a ponta, na ordem da tela', () => {
    expect([...INDIVIDUAL_OFFER]).toEqual(OFERTA_ESPERADA);
  });

  it('nada de gestão da equipe, configurações nem ESTOQUE_GERENCIAR; o caixa só com o controle ativo', () => {
    for (const fora of [
      'ESTOQUE_GERENCIAR',
      'EQUIPE_GERENCIAR',
      'EQUIPE_VISUALIZAR',
      'CONFIGURACOES_GERENCIAR',
      'RELATORIOS_VISUALIZAR',
    ]) {
      expect(INDIVIDUAL_OFFER as readonly string[]).not.toContain(fora);
    }
    expect(NOT_YET_AVAILABLE.map((n) => n.key)).toEqual(['EQUIPE', 'ADMINISTRACAO', 'UNIFICAR_CLIENTES']);
    expect(notYetAvailable(false).map((n) => n.key)).toEqual(['CAIXA', 'EQUIPE', 'ADMINISTRACAO', 'UNIFICAR_CLIENTES']);
    expect(notYetAvailable(true).map((n) => n.key)).toEqual(['EQUIPE', 'ADMINISTRACAO', 'UNIFICAR_CLIENTES']);
    expect(INDIVIDUAL_OFFER.filter(isCashOffer)).toEqual(['CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA', 'CAIXA_SANGRIA_AUTORIZAR']);
  });

  it('cada item tem rótulo e explicação do alcance', () => {
    for (const p of INDIVIDUAL_OFFER) {
      const meta = individualMeta(p);
      expect(meta.label.length).toBeGreaterThan(5);
      expect(meta.detail.length).toBeGreaterThan(20);
    }
    expect(individualMeta('VENDAS_RECEBER').label).toBe('Receber as próprias vendas');
    expect(individualMeta('VENDAS_RECEBER').suggests).toEqual(['VENDAS_REGISTRAR']);
    expect(individualMeta('ESTOQUE_MOVIMENTAR').area).toBe('ESTOQUE');
    expect(individualMeta('ATENDIMENTO_PROPRIO_FALTA').area).toBe('AGENDA_PROPRIA');
  });

  it('dependências técnicas: as ações próprias exigem a agenda própria; receber de outras pessoas, receber', () => {
    expect(OFFER_REQUIRES.ATENDIMENTO_PROPRIO_INICIAR).toEqual(['ATENDIMENTO_PROPRIO_VER']);
    expect(OFFER_REQUIRES.COMISSOES_PROPRIAS_VISUALIZAR).toEqual(['ATENDIMENTO_PROPRIO_VER']);
    expect(OFFER_REQUIRES.VENDAS_RECEBER_OUTRAS).toEqual(['VENDAS_RECEBER']);
    expect(OFFER_REQUIRES.VENDAS_RECEBER).toEqual([]);
    expect(OFFER_REQUIRES.VENDAS_CANCELAR).toEqual([]);
    // Venda digitada: exige registrar; registrar não a sugere nem a traz.
    expect(OFFER_REQUIRES.VENDAS_DIGITAR).toEqual(['VENDAS_REGISTRAR']);
    expect(individualMeta('VENDAS_REGISTRAR').suggests).toBeUndefined();
    expect(individualMeta('VENDAS_DIGITAR').area).toBe('VENDAS');
    // Esperas de outras pessoas: exige registrar; nada a sugere.
    expect(OFFER_REQUIRES.VENDAS_ESPERA_OUTRAS).toEqual(['VENDAS_REGISTRAR']);
    expect(individualMeta('VENDAS_ESPERA_OUTRAS').area).toBe('VENDAS');
    expect(OFFER_REQUIRES.ESTOQUE_CONFERIR).toEqual(['ESTOQUE_VISUALIZAR']);
    // Comissões de todos: consultar exige agenda e recebimentos; configurar
    // exige consultar. As próprias não exigem nem trazem nenhuma das duas.
    expect([...OFFER_REQUIRES.COMISSOES_VISUALIZAR].sort()).toEqual(['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'RECEBIMENTOS_VISUALIZAR']);
    expect([...OFFER_REQUIRES.COMISSOES_GERENCIAR].sort()).toEqual([
      'AGENDA_VISUALIZAR',
      'COMISSOES_VISUALIZAR',
      'PROFISSIONAIS_VISUALIZAR',
      'RECEBIMENTOS_VISUALIZAR',
      'SERVICOS_VISUALIZAR',
    ]);
    expect(individualMeta('COMISSOES_VISUALIZAR').area).toBe('COMISSOES');
    expect(individualMeta('COMISSOES_GERENCIAR').area).toBe('COMISSOES');
    expect(INDIVIDUAL_OFFER.filter((p) => (individualMeta(p).suggests ?? []).some((s) => s.startsWith('COMISSOES_')))).toEqual([]);
    expect(INDIVIDUAL_OFFER.filter((p) => OFFER_REQUIRES[p].some((r) => r.startsWith('COMISSOES_')))).toEqual(['COMISSOES_GERENCIAR']);
    // Visão geral: não exige, não sugere e não é exigida por nada.
    expect(OFFER_REQUIRES.DASHBOARD_VISUALIZAR).toEqual([]);
    expect(individualMeta('DASHBOARD_VISUALIZAR').area).toBe('VISAO_GERAL');
    expect(individualMeta('DASHBOARD_VISUALIZAR').suggests).toBeUndefined();
    expect(
      INDIVIDUAL_OFFER.filter((p) => [...OFFER_REQUIRES[p], ...(individualMeta(p).suggests ?? [])].includes('DASHBOARD_VISUALIZAR')),
    ).toEqual([]);
    expect([...OFFER_REQUIRES.AGENDAMENTO_CRIAR].sort()).toEqual(
      ['AGENDA_VISUALIZAR', 'CONSUMIDORES_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'SERVICOS_VISUALIZAR'].sort(),
    );
  });

  it('autorizar exige a ação permitida diretamente; o cancelamento autorizado, também a consulta geral', () => {
    expect(OFFER_REQUIRES.VENDAS_ALTERAR_PRECO_AUTORIZAR).toEqual(['VENDAS_ALTERAR_PRECO', 'VENDAS_REGISTRAR']);
    expect(OFFER_REQUIRES.VENDAS_CANCELAR_AUTORIZAR).toEqual(['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR']);
    expect(OFFER_REQUIRES.VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR).toEqual(['VENDAS_ESTORNAR_RECEBIMENTO', 'VENDAS_VISUALIZAR']);
    expect([...OFFER_REQUIRES.RECEBIMENTOS_ESTORNAR_AUTORIZAR].sort()).toEqual(
      ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'RECEBIMENTOS_ESTORNAR', 'RECEBIMENTOS_VISUALIZAR'].sort(),
    );
    expect(individualMeta('VENDAS_CANCELAR_AUTORIZAR').area).toBe('VENDAS');
    expect(individualMeta('RECEBIMENTOS_ESTORNAR_AUTORIZAR').area).toBe('RECEBIMENTOS');
  });
});

describe('o que ESTE dono pode conceder', () => {
  it('dono sem restrição e com tudo contratado: tudo', () => {
    expect(indisponiveis(individualAvailability(DONO, [], TODOS, true))).toEqual([]);
  });

  it('sem os adicionais: estoque, vendas e comissões ficam indisponíveis pelo adicional', () => {
    expect(indisponiveis(individualAvailability(DONO, [], new Set()))).toEqual([
      'COMISSOES_PROPRIAS_VISUALIZAR:ADICIONAL',
      'COMISSOES_VISUALIZAR:ADICIONAL',
      'COMISSOES_GERENCIAR:ADICIONAL',
      'ESTOQUE_VISUALIZAR:ADICIONAL',
      'ESTOQUE_PRODUTOS:ADICIONAL',
      'ESTOQUE_MOVIMENTAR:ADICIONAL',
      'ESTOQUE_ESTORNAR:ADICIONAL',
      'ESTOQUE_CONFERIR:ADICIONAL',
      'VENDAS_REGISTRAR:ADICIONAL',
      'VENDAS_DIGITAR:ADICIONAL',
      'VENDAS_ESPERA_OUTRAS:ADICIONAL',
      'VENDAS_RECEBER:ADICIONAL',
      'VENDAS_RECEBER_OUTRAS:ADICIONAL',
      'VENDAS_ALTERAR_PRECO:ADICIONAL',
      'VENDAS_VISUALIZAR:ADICIONAL',
      'VENDAS_CANCELAR:ADICIONAL',
      'VENDAS_ESTORNAR_RECEBIMENTO:ADICIONAL',
      // O caixa faz parte do adicional Vendas.
      'CAIXA_ABRIR:ADICIONAL',
      'CAIXA_FECHAR:ADICIONAL',
      'CAIXA_ENTRADA:ADICIONAL',
      'CAIXA_SANGRIA:ADICIONAL',
      'VENDAS_ALTERAR_PRECO_AUTORIZAR:ADICIONAL',
      'VENDAS_CANCELAR_AUTORIZAR:ADICIONAL',
      'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR:ADICIONAL',
      'CAIXA_SANGRIA_AUTORIZAR:ADICIONAL',
    ]);
  });

  it('a restrição do dono vale: ele não concede o que não pode fazer', () => {
    expect(indisponiveis(individualAvailability(DONO, d('VENDAS_CANCELAR'), TODOS, true))).toEqual([
      'VENDAS_CANCELAR:DONO_SEM_PERMISSAO',
      'VENDAS_CANCELAR_AUTORIZAR:DONO_SEM_PERMISSAO',
    ]);
    expect(indisponiveis(individualAvailability(DONO, d('ESTOQUE_GERENCIAR'), TODOS, true))).toEqual([
      'ESTOQUE_PRODUTOS:DONO_SEM_PERMISSAO',
      'ESTOQUE_MOVIMENTAR:DONO_SEM_PERMISSAO',
      'ESTOQUE_ESTORNAR:DONO_SEM_PERMISSAO',
      'ESTOQUE_CONFERIR:DONO_SEM_PERMISSAO',
    ]);
    // Receber de outras pessoas, no dono, é receber e a consulta geral.
    expect(indisponiveis(individualAvailability(DONO, d('VENDAS_VISUALIZAR'), TODOS, true))).toEqual([
      'VENDAS_RECEBER_OUTRAS:DONO_SEM_PERMISSAO',
      'VENDAS_VISUALIZAR:DONO_SEM_PERMISSAO',
      'VENDAS_CANCELAR:DONO_SEM_PERMISSAO',
      'VENDAS_ESTORNAR_RECEBIMENTO:DONO_SEM_PERMISSAO',
      'VENDAS_CANCELAR_AUTORIZAR:DONO_SEM_PERMISSAO',
      'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR:DONO_SEM_PERMISSAO',
    ]);
    // Restrição só no autorizar: o dono ainda cancela, mas não concede autorizar.
    expect(indisponiveis(individualAvailability(DONO, d('VENDAS_CANCELAR_AUTORIZAR'), TODOS, true))).toEqual([
      'VENDAS_CANCELAR_AUTORIZAR:DONO_SEM_PERMISSAO',
    ]);
    // Venda digitada barrada pelo portal: o dono não a concede, e o resto segue.
    expect(indisponiveis(individualAvailability(DONO, d('VENDAS_DIGITAR'), TODOS, true))).toEqual(['VENDAS_DIGITAR:DONO_SEM_PERMISSAO']);
    // Comissões: sem configurar, o dono ainda concede a consulta; sem a
    // consulta, nenhuma das três.
    expect(indisponiveis(individualAvailability(DONO, d('COMISSOES_GERENCIAR'), TODOS, true))).toEqual(['COMISSOES_GERENCIAR:DONO_SEM_PERMISSAO']);
    expect(indisponiveis(individualAvailability(DONO, d('COMISSOES_VISUALIZAR'), TODOS, true))).toEqual([
      'COMISSOES_PROPRIAS_VISUALIZAR:DONO_SEM_PERMISSAO',
      'COMISSOES_VISUALIZAR:DONO_SEM_PERMISSAO',
      'COMISSOES_GERENCIAR:DONO_SEM_PERMISSAO',
    ]);
  });

  it('sem a gestão da equipe, ou quem não é dono: nada', () => {
    const semEquipe = individualAvailability(DONO, d('EQUIPE_GERENCIAR'), TODOS, true);
    expect([...semEquipe.values()].every((m) => m === 'DONO_SEM_PERMISSAO')).toBe(true);
    for (const role of [EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA, EstablishmentRole.PROFISSIONAL]) {
      for (const accessModel of ['LEGADO', 'INDIVIDUAL'] as const) {
        const tudo = g(...OFERTA_ESPERADA, 'EQUIPE_GERENCIAR');
        const m = individualAvailability({ role, accessModel }, tudo, TODOS, true);
        expect([...m.values()].every((motivo) => motivo === 'DONO_SEM_PERMISSAO')).toBe(true);
      }
    }
  });
});

describe('somente com autorização (etapa 4)', () => {
  const tudo = individualAvailability(DONO, [], TODOS);
  const conferir = (conjunto: OfferedPermission[], lista: string[], entram = lista) =>
    codigo(() =>
      validarConcessoesIndividuais(tudo, { withProfessional: false }, conjunto, conjunto, {
        lista: lista as never,
        entram: entram as never,
      }),
    );

  it('aceita a ação com as dependências permitidas diretamente', () => {
    expect(conferir([], ['VENDAS_CANCELAR'])).toBeUndefined();
    expect(conferir(['VENDAS_VISUALIZAR'], ['VENDAS_ESTORNAR_RECEBIMENTO'])).toBeUndefined();
    expect(conferir(['VENDAS_REGISTRAR'], ['VENDAS_ALTERAR_PRECO'])).toBeUndefined();
    expect(conferir(['RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'], ['RECEBIMENTOS_ESTORNAR'])).toBeUndefined();
  });

  it('dependência faltando, ação fora das quatro, repetida ou nos dois níveis: recusa', () => {
    expect(conferir([], ['VENDAS_ESTORNAR_RECEBIMENTO'])).toBe('PERMISSOES_INCOMPLETAS');
    expect(conferir([], ['VENDAS_ALTERAR_PRECO'])).toBe('PERMISSOES_INCOMPLETAS');
    expect(conferir([], ['VENDAS_REGISTRAR'])).toBe('PERMISSAO_NAO_SE_APLICA');
    expect(conferir([], ['VENDAS_CANCELAR', 'VENDAS_CANCELAR'])).toBe('PERMISSAO_NAO_SE_APLICA');
    expect(conferir(['VENDAS_CANCELAR'], ['VENDAS_CANCELAR'])).toBe('PERMISSAO_NAO_SE_APLICA');
  });

  it('autorizar exige a ação permitida diretamente: com ela só em autorização, recusa', () => {
    expect(conferir(['VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR'], ['VENDAS_CANCELAR'])).toBe('PERMISSOES_INCOMPLETAS');
    expect(
      codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: false }, ['VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR'])),
    ).toBe('PERMISSOES_INCOMPLETAS');
  });

  it('o que entra em autorização precisa estar disponível para o dono; o que já estava pode ficar', () => {
    const semCancelar = individualAvailability(DONO, d('VENDAS_CANCELAR'), TODOS, true);
    const tentar = (entram: string[]) =>
      codigo(() =>
        validarConcessoesIndividuais(semCancelar, { withProfessional: false }, [], [], { lista: ['VENDAS_CANCELAR'], entram: entram as never }),
      );
    expect(tentar(['VENDAS_CANCELAR'])).toBe('PERMISSAO_NAO_DISPONIVEL');
    expect(tentar([])).toBeUndefined();
    const semVendas = individualAvailability(DONO, [], new Set());
    expect(
      codigo(() =>
        validarConcessoesIndividuais(semVendas, { withProfessional: false }, [], [], { lista: ['VENDAS_CANCELAR'], entram: ['VENDAS_CANCELAR'] }),
      ),
    ).toBe('RECURSO_NAO_CONTRATADO');
  });

  it('a tela lê as linhas APPROVAL das quatro ações, sem negadas', () => {
    expect(
      individualApprovalFromRows([
        { permission: 'VENDAS_CANCELAR', mode: 'APPROVAL' },
        { permission: 'VENDAS_ALTERAR_PRECO', mode: 'APPROVAL' },
        { permission: 'VENDAS_ALTERAR_PRECO', mode: 'DENIED' },
        { permission: 'VENDAS_REGISTRAR', mode: 'APPROVAL' },
        { permission: 'VENDAS_VISUALIZAR', mode: 'GRANTED' },
      ]),
    ).toEqual(['VENDAS_CANCELAR']);
  });
});

describe('conferência do conjunto no servidor', () => {
  const tudo = individualAvailability(DONO, [], TODOS, true);

  it('aceita um conjunto fechado e disponível', () => {
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: false }, ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']))).toBeUndefined();
  });

  it('a própria agenda e o que depende dela só com profissional ligado', () => {
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: false }, ['ATENDIMENTO_PROPRIO_VER']))).toBe(
      'PERMISSAO_NAO_SE_APLICA',
    );
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: true }, ['ATENDIMENTO_PROPRIO_VER']))).toBeUndefined();
  });

  it('dependência técnica faltando: PERMISSOES_INCOMPLETAS, com o que falta', () => {
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: false }, ['VENDAS_RECEBER_OUTRAS']))).toBe(
      'PERMISSOES_INCOMPLETAS',
    );
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: true }, ['ATENDIMENTO_PROPRIO_INICIAR']))).toBe(
      'PERMISSOES_INCOMPLETAS',
    );
    expect(faltamNoConjunto(['AGENDAMENTO_CRIAR'])).toEqual([
      'AGENDA_VISUALIZAR',
      'CONSUMIDORES_VISUALIZAR',
      'SERVICOS_VISUALIZAR',
      'PROFISSIONAIS_VISUALIZAR',
    ]);
    try {
      validarConcessoesIndividuais(tudo, { withProfessional: false }, ['ESTOQUE_MOVIMENTAR']);
    } catch (e) {
      expect((e as ConflictException).getResponse()).toMatchObject({ message: expect.stringContaining('ver estoque') });
    }
  });

  it('o que entra precisa estar disponível; o que já estava concedido pode ficar', () => {
    const semVendas = individualAvailability(DONO, [], new Set([FeatureKey.ESTOQUE]));
    expect(codigo(() => validarConcessoesIndividuais(semVendas, { withProfessional: false }, ['VENDAS_REGISTRAR']))).toBe(
      'RECURSO_NAO_CONTRATADO',
    );
    expect(codigo(() => validarConcessoesIndividuais(semVendas, { withProfessional: false }, ['VENDAS_REGISTRAR'], []))).toBeUndefined();
    const restrito = individualAvailability(DONO, d('VENDAS_CANCELAR'), TODOS, true);
    expect(codigo(() => validarConcessoesIndividuais(restrito, { withProfessional: false }, ['VENDAS_CANCELAR']))).toBe(
      'PERMISSAO_NAO_DISPONIVEL',
    );
  });

  it('código fora do catálogo ou repetido nunca passa', () => {
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: false }, ['ESTOQUE_GERENCIAR' as OfferedPermission]))).toBe(
      'PERMISSAO_NAO_SE_APLICA',
    );
    expect(codigo(() => validarConcessoesIndividuais(tudo, { withProfessional: false }, ['VENDAS_REGISTRAR', 'VENDAS_REGISTRAR']))).toBe(
      'PERMISSAO_NAO_SE_APLICA',
    );
  });
});

describe('proposta de conversão: o acesso que vale hoje, nunca as linhas ignoradas', () => {
  const legado = (role: EstablishmentRole): AccessSubject => ({ role, accessModel: 'LEGADO' });
  const proposta = (role: EstablishmentRole, linhas: PermissionOverrideLike[], confirmado: boolean, comProfissional: boolean) =>
    legacyAccessAsIndividual(legado(role), effectiveOverrides(legado(role), confirmado, linhas) as PermissionOverrideLike[], {
      permissionsConfirmed: confirmado,
      withProfessional: comProfissional,
    });

  it('recepcionista: só as três de vendas; o estoque e a consulta geral gravados não entram', () => {
    const linhas = g('VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR', 'VENDAS_VISUALIZAR', 'AGENDA_VISUALIZAR');
    expect(proposta(EstablishmentRole.RECEPCIONISTA, linhas, false, false)).toEqual(['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
  });

  it('gerente confirmado: operar o estoque vira as quatro operações; receber com a consulta geral vira receber de outras pessoas', () => {
    const linhas = g('ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR', 'VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_VISUALIZAR');
    expect(proposta(EstablishmentRole.GERENTE, linhas, true, false)).toEqual([
      'ESTOQUE_VISUALIZAR',
      'ESTOQUE_PRODUTOS',
      'ESTOQUE_MOVIMENTAR',
      'ESTOQUE_ESTORNAR',
      'ESTOQUE_CONFERIR',
      'VENDAS_REGISTRAR',
      'VENDAS_RECEBER',
      'VENDAS_RECEBER_OUTRAS',
      'VENDAS_VISUALIZAR',
    ]);
  });

  it('gerente sem confirmação: nada (os GRANTED gravados não valiam)', () => {
    expect(proposta(EstablishmentRole.GERENTE, g('AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'), false, true)).toEqual([]);
  });

  it('gerente com DENIED numa dependência: a ação barrada não entra', () => {
    const linhas = [...g('AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'AGENDA_GERENCIAR'), ...d('PROFISSIONAIS_VISUALIZAR')];
    expect(proposta(EstablishmentRole.GERENTE, linhas, true, false)).toEqual([]);
  });

  it('profissional: a agenda própria automática vira a concessão; sem profissional ligado, nada próprio', () => {
    const linhas = g('ATENDIMENTO_PROPRIO_INICIAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR');
    expect(proposta(EstablishmentRole.PROFISSIONAL, linhas, false, true)).toEqual(['ATENDIMENTO_PROPRIO_VER', 'ATENDIMENTO_PROPRIO_INICIAR']);
    expect(proposta(EstablishmentRole.PROFISSIONAL, linhas, false, false)).toEqual([]);
  });

  it('a proposta sempre fecha as dependências do modelo novo (lote de semente fixa)', () => {
    let semente = 20261130;
    const sorteio = () => {
      semente = (semente * 1103515245 + 12345) % 2 ** 31;
      return semente / 2 ** 31;
    };
    const universo = [...OFERTA_ESPERADA, 'ESTOQUE_GERENCIAR'];
    for (let i = 0; i < 400; i++) {
      const linhas = universo.flatMap((p) => {
        const r = sorteio();
        return r < 0.45 ? g(p) : r < 0.5 ? d(p) : [];
      });
      const role = [EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA, EstablishmentRole.PROFISSIONAL][i % 3]!;
      const p = proposta(role, linhas, sorteio() < 0.7, sorteio() < 0.5);
      expect(faltamNoConjunto(p)).toEqual([]);
    }
  });

  it('só para vínculo LEGADO', () => {
    expect(() =>
      legacyAccessAsIndividual({ role: EstablishmentRole.GERENTE, accessModel: 'INDIVIDUAL' }, [], {
        permissionsConfirmed: true,
        withProfessional: false,
      }),
    ).toThrow();
  });
});

describe('linhas gravadas e versão', () => {
  it('ESTOQUE_GERENCIAR só com as quatro operações (seção 5.3)', () => {
    const quatro: OfferedPermission[] = ['ESTOQUE_VISUALIZAR', 'ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR'];
    expect(storedGrantsFor(quatro)).toEqual([...quatro, 'ESTOQUE_GERENCIAR']);
    expect(storedGrantsFor(['ESTOQUE_VISUALIZAR', 'ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_CONFERIR'])).not.toContain('ESTOQUE_GERENCIAR');
  });

  it('a tela mostra os GRANTED do catálogo, sem ESTOQUE_GERENCIAR nem negados', () => {
    expect(
      individualGrantedFromRows([
        { permission: 'ESTOQUE_GERENCIAR', mode: 'GRANTED' },
        { permission: 'VENDAS_RECEBER', mode: 'GRANTED' },
        { permission: 'VENDAS_REGISTRAR', mode: 'GRANTED' },
        { permission: 'VENDAS_CANCELAR', mode: 'DENIED' },
        { permission: 'VENDAS_ALTERAR_PRECO', mode: 'APPROVAL' },
      ]),
    ).toEqual(['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
  });

  it('a versão muda com cargo, modelo, profissional, situação e linhas, e não com a ordem das linhas', () => {
    const base = {
      role: 'GERENTE',
      accessModel: 'INDIVIDUAL',
      jobTitle: 'Recepcionista',
      professionalId: null,
      status: 'ACTIVE',
      permissionsConfirmed: true,
      overrides: [
        { permission: 'VENDAS_REGISTRAR', mode: 'GRANTED' },
        { permission: 'VENDAS_RECEBER', mode: 'GRANTED' },
      ],
    };
    const v = accessVersion(base);
    expect(v).toMatch(/^[0-9a-f]{24}$/);
    expect(accessVersion({ ...base, overrides: [...base.overrides].reverse() })).toBe(v);
    for (const outro of [
      { jobTitle: 'Caixa' },
      { accessModel: 'LEGADO' },
      { professionalId: 'p1' },
      { status: 'SUSPENDED' },
      { overrides: base.overrides.slice(1) },
    ]) {
      expect(accessVersion({ ...base, ...outro })).not.toBe(v);
    }
  });
});

describe('caixa no catálogo individual (etapa 5)', () => {
  const caixaDesligado = individualAvailability(DONO, [], TODOS);
  const caixaLigado = individualAvailability(DONO, [], TODOS, true);
  const confere = (disp: typeof caixaLigado, conjunto: OfferedPermission[], cashControl: boolean, lista: string[] = []) =>
    codigo(() => validarConcessoesIndividuais(disp, { withProfessional: false, cashControl }, conjunto, conjunto, { lista: lista as never, entram: lista as never }));

  it('sem o controle de caixa ativo, nada do caixa se concede', () => {
    expect(indisponiveis(caixaDesligado)).toEqual([
      'CAIXA_ABRIR:CAIXA_DESATIVADO',
      'CAIXA_FECHAR:CAIXA_DESATIVADO',
      'CAIXA_ENTRADA:CAIXA_DESATIVADO',
      'CAIXA_SANGRIA:CAIXA_DESATIVADO',
      'CAIXA_SANGRIA_AUTORIZAR:CAIXA_DESATIVADO',
    ]);
    expect(confere(caixaDesligado, ['CAIXA_ABRIR'], false)).toBe('PERMISSAO_NAO_DISPONIVEL');
  });

  it('fechar, entrada e sangria exigem abrir; autorizar sangria exige fazer sangria', () => {
    expect(confere(caixaLigado, ['CAIXA_FECHAR'], true)).toBe('PERMISSOES_INCOMPLETAS');
    expect(confere(caixaLigado, ['CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA'], true)).toBeUndefined();
    expect(confere(caixaLigado, ['CAIXA_ABRIR', 'CAIXA_SANGRIA_AUTORIZAR'], true)).toBe('PERMISSOES_INCOMPLETAS');
    expect(confere(caixaLigado, ['CAIXA_ABRIR', 'CAIXA_SANGRIA', 'CAIXA_SANGRIA_AUTORIZAR'], true)).toBeUndefined();
  });

  it('sangria em somente com autorização exige abrir em GRANTED', () => {
    expect(confere(caixaLigado, [], true, ['CAIXA_SANGRIA'])).toBe('PERMISSOES_INCOMPLETAS');
    expect(confere(caixaLigado, ['CAIXA_ABRIR'], true, ['CAIXA_SANGRIA'])).toBeUndefined();
  });

  it('com o controle ativo, receber e estornar exigem abrir caixa (dependência condicional)', () => {
    expect(confere(caixaLigado, ['VENDAS_RECEBER'], false)).toBeUndefined();
    expect(confere(caixaLigado, ['VENDAS_RECEBER'], true)).toBe('PERMISSOES_INCOMPLETAS');
    expect(confere(caixaLigado, ['VENDAS_RECEBER', 'CAIXA_ABRIR'], true)).toBeUndefined();
    const agenda: OfferedPermission[] = ['RECEBIMENTOS_REGISTRAR', 'RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'];
    expect(confere(caixaLigado, agenda, true)).toBe('PERMISSOES_INCOMPLETAS');
    expect(confere(caixaLigado, [...agenda, 'CAIXA_ABRIR'], true)).toBeUndefined();
    // O estorno em somente com autorização também sai do caixa de quem pede.
    const estorno: OfferedPermission[] = ['VENDAS_VISUALIZAR'];
    expect(confere(caixaLigado, estorno, true, ['VENDAS_ESTORNAR_RECEBIMENTO'])).toBe('PERMISSOES_INCOMPLETAS');
    expect(confere(caixaLigado, [...estorno, 'CAIXA_ABRIR'], true, ['VENDAS_ESTORNAR_RECEBIMENTO'])).toBeUndefined();
  });
});

// Caixa obrigatório no PDV (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4).
describe('caixa obrigatório no PDV', () => {
  const RECEBER_VENDA = ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS', 'VENDAS_ESTORNAR_RECEBIMENTO'];

  it('chave desligada: nada muda, com o controle ativo ou não', () => {
    expect(individualAvailability(DONO, [], TODOS, false, false)).toEqual(individualAvailability(DONO, [], TODOS, false));
    expect(individualAvailability(DONO, [], TODOS, true, false)).toEqual(individualAvailability(DONO, [], TODOS, true));
  });

  it('chave ligada e controle desligado: receber e estornar venda ficam bloqueados pelo caixa, sem sumir', () => {
    const m = individualAvailability(DONO, [], TODOS, false, true);
    for (const p of RECEBER_VENDA) expect(m.get(p as OfferedPermission)).toBe('CAIXA_DESATIVADO');
    expect(m.get('VENDAS_REGISTRAR')).toBeNull();
    // Agenda sem mudança (D4).
    expect(m.get('RECEBIMENTOS_REGISTRAR')).toBeNull();
    expect(m.get('RECEBIMENTOS_ESTORNAR')).toBeNull();
  });

  it('chave ligada e controle ativo: como hoje, com abrir caixa junto', () => {
    expect(individualAvailability(DONO, [], TODOS, true, true)).toEqual(individualAvailability(DONO, [], TODOS, true));
  });

  it('o adicional e a restrição do dono vêm antes do caixa no motivo', () => {
    expect(individualAvailability(DONO, [], new Set(), false, true).get('VENDAS_RECEBER')).toBe('ADICIONAL');
    expect(individualAvailability(DONO, d('VENDAS_RECEBER'), TODOS, false, true).get('VENDAS_RECEBER')).toBe('DONO_SEM_PERMISSAO');
  });

  it('conceder de novo é recusado com CAIXA_EXIGE_CONTROLE; o que já estava gravado fica e o resto se edita', () => {
    const m = individualAvailability(DONO, [], TODOS, false, true);
    expect(codigo(() => validarConcessoesIndividuais(m, { withProfessional: false }, ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']))).toBe(
      'CAIXA_EXIGE_CONTROLE',
    );
    expect(
      codigo(() =>
        validarConcessoesIndividuais(m, { withProfessional: false }, ['VENDAS_REGISTRAR', 'VENDAS_VISUALIZAR'], [], {
          lista: ['VENDAS_ESTORNAR_RECEBIMENTO'],
          entram: ['VENDAS_ESTORNAR_RECEBIMENTO'],
        }),
      ),
    ).toBe('CAIXA_EXIGE_CONTROLE');
    // Já gravado: só o que entra é conferido.
    const gravado = ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'ESTOQUE_VISUALIZAR'] as OfferedPermission[];
    expect(codigo(() => validarConcessoesIndividuais(m, { withProfessional: false }, gravado, ['ESTOQUE_VISUALIZAR']))).toBeUndefined();
  });

  it('um item do caixa com o controle desligado segue a recusa de antes', () => {
    const m = individualAvailability(DONO, [], TODOS, false, true);
    expect(codigo(() => validarConcessoesIndividuais(m, { withProfessional: false }, ['CAIXA_ABRIR']))).toBe('PERMISSAO_NAO_DISPONIVEL');
  });
});
