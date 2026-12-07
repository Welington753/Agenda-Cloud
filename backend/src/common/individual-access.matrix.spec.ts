// Modelo INDIVIDUAL contra a matriz aprovada (docs/plans/permissoes-individuais.md,
// seções 2.2, 2.3 e 2.5, e escolhas 5, 6 e 7), pelas políticas públicas de
// cada área: o mesmo caminho das rotas, dos menus (`tenantEffectiveAccess`) e
// da sessão.
//
// O esperado é uma tabela LITERAL, escrita a partir do plano e não do código:
// para cada operação, os conjuntos de concessões que a liberam (basta um
// deles inteiro). `null`: nenhuma concessão libera (só o dono). Nada aqui lê
// `INDIVIDUAL_PERMISSION_REQUIRES` nem `MANAGER_PERMISSION_REQUIRES`.
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { accessGrantedPermissions, accessSubject, effectiveAccess, trimsResponseFields, type AccessSubject } from './access-evaluation.js';
import { effectiveOverrides, type PermissionOverrideLike } from './tenant-authorization.js';
import * as agenda from '../appointments/appointment-access.js';
import * as disponibilidade from '../availability/availability-access.js';
import * as comissoes from '../commissions/commission-access.js';
import * as visaoGeral from '../dashboard/dashboard-access.js';
import * as clientes from '../consumers/consumer-access.js';
import * as recebimentos from '../payments/payment-access.js';
import * as profissionais from '../professionals/professional-access.js';
import * as servicos from '../services/service-access.js';
import * as online from '../public-booking/public-booking-access.js';
import * as vendas from '../sales/sales-access.js';
import * as estoque from '../stock/stock-access.js';
import * as equipe from '../team/staff-access.js';
import { tenantEffectiveAccess } from '../accounts/tenant-effective-access.js';

type Politica = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => boolean;
type P = keyof typeof Permission;

const AV: P = 'AGENDA_VISUALIZAR';
const PV: P = 'PROFISSIONAIS_VISUALIZAR';
const SV: P = 'SERVICOS_VISUALIZAR';
const CV: P = 'CONSUMIDORES_VISUALIZAR';
const RV: P = 'RECEBIMENTOS_VISUALIZAR';
const EV: P = 'ESTOQUE_VISUALIZAR';
const VV: P = 'VENDAS_VISUALIZAR';
const PROPRIA: P = 'ATENDIMENTO_PROPRIO_VER';
const KV: P = 'COMISSOES_VISUALIZAR';

/** Operação, política pública e o que a libera no INDIVIDUAL. */
const MATRIZ: readonly { op: string; politica: Politica; libera: readonly (readonly P[])[] | null }[] = [
  // Agenda (2.3: AGENDA_VISUALIZAR exige PROFISSIONAIS_VISUALIZAR; criar
  // exige serviços, clientes e agenda; remarcar escolhe serviço).
  { op: 'agenda.ver', politica: agenda.canViewAppointments, libera: [[AV, PV]] },
  { op: 'agenda.criar', politica: agenda.canCreateAppointments, libera: [['AGENDAMENTO_CRIAR', AV, PV, SV, CV]] },
  { op: 'agenda.remarcar', politica: agenda.canRescheduleAppointments, libera: [['AGENDAMENTO_EDITAR', AV, PV, SV]] },
  { op: 'agenda.cancelar', politica: agenda.canCancelAppointments, libera: [['AGENDAMENTO_CANCELAR', AV, PV]] },
  { op: 'agenda.andamento', politica: agenda.canManageAppointmentStatus, libera: [['AGENDA_GERENCIAR', AV, PV]] },
  { op: 'solicitacoes.ver', politica: agenda.canViewBookingRequests, libera: [['SOLICITACOES_VISUALIZAR']] },
  { op: 'solicitacoes.tratar', politica: agenda.canHandleBookingRequests, libera: [['SOLICITACOES_TRATAR', 'SOLICITACOES_VISUALIZAR']] },
  { op: 'agenda.avisos-no-aparelho', politica: agenda.canReceiveBookingAlerts, libera: null },
  { op: 'agenda.contato-do-cliente', politica: agenda.canSeeAppointmentContact, libera: [[CV]] },
  { op: 'agenda.precos', politica: agenda.canSeeAppointmentPrices, libera: [[RV, AV, PV]] },
  { op: 'disponibilidade.ver', politica: disponibilidade.canViewAvailability, libera: [[AV, PV, SV]] },
  { op: 'disponibilidade.precos', politica: disponibilidade.canSeeAvailabilityPrices, libera: [[RV, AV, PV]] },
  // Agenda própria (escolha 7) e as ações próprias (2.3, decisão de 30/11).
  { op: 'propria.ver', politica: (s, o) => equipe.canViewOwnAgenda(s, o), libera: [[PROPRIA]] },
  { op: 'propria.iniciar', politica: (s, o) => equipe.staffPermissionGranted(s, o, 'ATENDIMENTO_PROPRIO_INICIAR'), libera: [['ATENDIMENTO_PROPRIO_INICIAR', PROPRIA]] },
  { op: 'propria.concluir', politica: (s, o) => equipe.staffPermissionGranted(s, o, 'ATENDIMENTO_PROPRIO_CONCLUIR'), libera: [['ATENDIMENTO_PROPRIO_CONCLUIR', PROPRIA]] },
  { op: 'propria.falta', politica: (s, o) => equipe.staffPermissionGranted(s, o, 'ATENDIMENTO_PROPRIO_FALTA'), libera: [['ATENDIMENTO_PROPRIO_FALTA', PROPRIA]] },
  { op: 'propria.comissoes', politica: comissoes.canViewOwnCommissions, libera: [['COMISSOES_PROPRIAS_VISUALIZAR', PROPRIA]] },
  // Clientes, Profissionais e Serviços (*_GERENCIAR exige o *_VISUALIZAR).
  { op: 'clientes.ver', politica: clientes.canViewConsumers, libera: [[CV]] },
  { op: 'clientes.gerenciar', politica: clientes.canManageConsumers, libera: [['CONSUMIDORES_GERENCIAR', CV]] },
  { op: 'clientes.unificar', politica: clientes.canMergeConsumers, libera: null },
  { op: 'profissionais.ver', politica: profissionais.canViewProfessionals, libera: [[PV]] },
  { op: 'profissionais.gerenciar', politica: profissionais.canManageProfessionals, libera: [['PROFISSIONAIS_GERENCIAR', PV]] },
  { op: 'servicos.ver', politica: servicos.canViewServices, libera: [[SV]] },
  { op: 'servicos.gerenciar', politica: servicos.canManageServices, libera: [['SERVICOS_GERENCIAR', SV]] },
  // Recebimentos da Agenda (2.3: lançados sobre um atendimento da agenda).
  { op: 'recebimentos.ver', politica: recebimentos.canViewPayments, libera: [[RV, AV, PV]] },
  { op: 'recebimentos.registrar', politica: recebimentos.canRecordPayments, libera: [['RECEBIMENTOS_REGISTRAR', RV, AV, PV]] },
  { op: 'recebimentos.estornar', politica: recebimentos.canRefundPayments, libera: [['RECEBIMENTOS_ESTORNAR', RV, AV, PV]] },
  { op: 'recebimentos.como-dono', politica: recebimentos.canManagePayments, libera: null },
  // Estoque (5.3: quatro operações, cada uma com ESTOQUE_VISUALIZAR).
  { op: 'estoque.ver', politica: estoque.canViewStock, libera: [[EV]] },
  { op: 'estoque.produtos', politica: (s, o) => estoque.canOperateStock(s, o, 'ESTOQUE_PRODUTOS'), libera: [['ESTOQUE_PRODUTOS', EV]] },
  { op: 'estoque.movimentar', politica: (s, o) => estoque.canOperateStock(s, o, 'ESTOQUE_MOVIMENTAR'), libera: [['ESTOQUE_MOVIMENTAR', EV]] },
  { op: 'estoque.estornar', politica: (s, o) => estoque.canOperateStock(s, o, 'ESTOQUE_ESTORNAR'), libera: [['ESTOQUE_ESTORNAR', EV]] },
  { op: 'estoque.conferir', politica: (s, o) => estoque.canOperateStock(s, o, 'ESTOQUE_CONFERIR'), libera: [['ESTOQUE_CONFERIR', EV]] },
  {
    op: 'estoque.operar-alguma-parte',
    politica: estoque.canManageStock,
    libera: [['ESTOQUE_PRODUTOS', EV], ['ESTOQUE_MOVIMENTAR', EV], ['ESTOQUE_ESTORNAR', EV], ['ESTOQUE_CONFERIR', EV]],
  },
  // Vendas (2.3 e 2.5). Cancelar a própria venda sem a consulta geral
  // (escolha 6) ainda não existe: a consulta geral é exigida sempre.
  { op: 'vendas.registrar', politica: vendas.canRegisterSales, libera: [['VENDAS_REGISTRAR']] },
  { op: 'vendas.alterar-preco', politica: vendas.canOverrideSalePrice, libera: [['VENDAS_ALTERAR_PRECO', 'VENDAS_REGISTRAR']] },
  { op: 'vendas.ver-todas', politica: vendas.canViewAllSales, libera: [[VV]] },
  { op: 'vendas.historico', politica: vendas.canAccessSalesHistory, libera: [['VENDAS_REGISTRAR'], [VV]] },
  { op: 'vendas.receber-alguma', politica: vendas.canReceiveSales, libera: [['VENDAS_RECEBER']] },
  { op: 'vendas.receber-propria', politica: (s, o) => vendas.canReceiveSale(s, o, { ownSale: true }), libera: [['VENDAS_RECEBER']] },
  { op: 'vendas.receber-de-outra-pessoa', politica: (s, o) => vendas.canReceiveSale(s, o, { ownSale: false }), libera: [['VENDAS_RECEBER_OUTRAS', 'VENDAS_RECEBER']] },
  { op: 'vendas.receber-de-outras-pessoas', politica: vendas.canReceiveOthersSales, libera: [['VENDAS_RECEBER_OUTRAS', 'VENDAS_RECEBER']] },
  { op: 'vendas.meus-recebimentos', politica: vendas.canListOwnSalePayments, libera: [['VENDAS_REGISTRAR'], [VV], ['VENDAS_RECEBER']] },
  // Escolha 6: cancelar a própria venda não exige a consulta geral; a de
  // outra pessoa exige.
  { op: 'vendas.cancelar-alguma', politica: vendas.canCancelSales, libera: [['VENDAS_CANCELAR']] },
  { op: 'vendas.cancelar-propria', politica: (s, o) => vendas.canCancelSale(s, o, { ownSale: true }), libera: [['VENDAS_CANCELAR']] },
  { op: 'vendas.cancelar-de-outra-pessoa', politica: (s, o) => vendas.canCancelSale(s, o, { ownSale: false }), libera: [['VENDAS_CANCELAR', VV]] },
  { op: 'vendas.estornar-recebimento', politica: vendas.canRefundSalePayments, libera: [['VENDAS_ESTORNAR_RECEBIMENTO', VV]] },
  // Comissões de todos (docs/plans/delegacoes-administrativas.md, etapa A):
  // consultar exige a agenda e os recebimentos; configurar exige consultar e,
  // como no dono, ver profissionais e serviços.
  { op: 'comissoes.ver-todas', politica: comissoes.canViewCommissions, libera: [[KV, RV, AV, PV]] },
  { op: 'comissoes.configurar', politica: comissoes.canManageCommissionRules, libera: [['COMISSOES_GERENCIAR', KV, RV, AV, PV, SV]] },
  // Visão geral (etapa B): a concessão sozinha, sem trazer consulta nenhuma.
  { op: 'visao-geral.abrir', politica: visaoGeral.canViewDashboard, libera: [['DASHBOARD_VISUALIZAR']] },
  // Áreas administrativas (escolha 2): delegação ainda não implementada.
  { op: 'agendamento-online.configurar', politica: online.canManagePublicBooking, libera: null },
  { op: 'equipe.gerenciar', politica: equipe.canManageTeam, libera: null },
];

const UNIVERSO = Object.values(Permission) as P[];
const PAPEIS_COM_CONCESSAO = [EstablishmentRole.PROFISSIONAL, EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA];
const individual = (role: EstablishmentRole) => accessSubject(role, 'INDIVIDUAL');
const legado = (role: EstablishmentRole) => accessSubject(role, 'LEGADO');
const linhas = (codigos: readonly string[], mode = PermissionMode.GRANTED): PermissionOverrideLike[] =>
  codigos.map((permission) => ({ permission: permission as Permission, mode }));

/** O esperado, só pela tabela: alguma combinação inteira efetiva. */
function esperado(libera: readonly (readonly P[])[] | null, efetivas: ReadonlySet<string>): boolean {
  return libera !== null && libera.some((conjunto) => conjunto.every((p) => efetivas.has(p)));
}

function sorteador(semente: number) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Só CPU, sem espera nem repetição: as amostras sorteadas levam até ~2 s
// sozinhas e passaram de 5 s com a bateria inteira em paralelo.
describe('modelo INDIVIDUAL contra a matriz aprovada', { timeout: 20_000 }, () => {
  it('cada combinação da tabela libera a operação, em qualquer papel', () => {
    const falhas: string[] = [];
    for (const { op, politica, libera } of MATRIZ) {
      for (const conjunto of libera ?? []) {
        for (const role of PAPEIS_COM_CONCESSAO) {
          if (!politica(individual(role), linhas(conjunto))) falhas.push(`${op} ${role} [${conjunto.join(',')}]`);
        }
      }
    }
    expect(falhas).toEqual([]);
  });

  it('faltando qualquer concessão da combinação, a operação é recusada (dependências)', () => {
    const falhas: string[] = [];
    for (const { op, politica, libera } of MATRIZ) {
      for (const conjunto of libera ?? []) {
        for (const faltando of conjunto) {
          const resto = conjunto.filter((p) => p !== faltando);
          if (esperado(libera, new Set(resto))) continue; // outra combinação ainda libera
          for (const role of PAPEIS_COM_CONCESSAO) {
            if (politica(individual(role), linhas(resto))) falhas.push(`${op} ${role} sem ${faltando}`);
          }
        }
      }
    }
    expect(falhas).toEqual([]);
  });

  it('o que nenhuma concessão libera continua recusado com todas as 46 concedidas', () => {
    const tudo = linhas(UNIVERSO);
    for (const role of PAPEIS_COM_CONCESSAO) {
      const liberadas = MATRIZ.filter((m) => m.politica(individual(role), tudo)).map((m) => m.op);
      expect(liberadas).toEqual(MATRIZ.filter((m) => m.libera !== null).map((m) => m.op));
    }
  });

  it('sem nenhuma concessão, nada vale (nem a agenda própria do PROFISSIONAL)', () => {
    for (const role of PAPEIS_COM_CONCESSAO) {
      expect(MATRIZ.filter((m) => m.politica(individual(role), [])).map((m) => m.op)).toEqual([]);
    }
  });

  it('o papel antigo não limita nem amplia: mesmos resultados nos três papéis (amostra)', () => {
    const sortear = sorteador(20261130);
    const falhas: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const concedidas = UNIVERSO.filter(() => sortear() < 0.45);
      const ajustes = linhas(concedidas);
      const efetivas = new Set(concedidas);
      for (const { op, politica, libera } of MATRIZ) {
        const quer = esperado(libera, efetivas);
        for (const role of PAPEIS_COM_CONCESSAO) {
          if (politica(individual(role), ajustes) !== quer) falhas.push(`${op} ${role} [${concedidas.join(',')}]`);
        }
      }
      if (falhas.length > 20) break;
    }
    expect(falhas).toEqual([]);
  });

  it('DENIED vence GRANTED, APPROVAL não concede, e sem confirmação nada vale (amostra)', () => {
    const sortear = sorteador(7);
    const falhas: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const role = PAPEIS_COM_CONCESSAO[i % 3];
      const confirmado = sortear() < 0.8;
      const gravadas: PermissionOverrideLike[] = [];
      for (const p of UNIVERSO) {
        const r = sortear();
        if (r < 0.4) gravadas.push(...linhas([p]));
        else if (r < 0.5) gravadas.push(...linhas([p]), ...linhas([p], PermissionMode.DENIED));
        else if (r < 0.65) gravadas.push(...linhas([p], 'APPROVAL' as PermissionMode));
        else if (r < 0.7) gravadas.push(...linhas([p], PermissionMode.DENIED));
      }
      const sujeito = individual(role);
      const valem = effectiveOverrides(sujeito, confirmado, gravadas);
      const efetivas = new Set(
        confirmado
          ? UNIVERSO.filter(
              (p) =>
                gravadas.some((o) => o.permission === p && o.mode === PermissionMode.GRANTED) &&
                !gravadas.some((o) => o.permission === p && o.mode === PermissionMode.DENIED),
            )
          : [],
      );
      for (const { op, politica, libera } of MATRIZ) {
        if (politica(sujeito, valem) !== esperado(libera, efetivas)) falhas.push(`${op} ${role} confirmado=${confirmado}`);
      }
      if (falhas.length > 20) break;
    }
    expect(falhas).toEqual([]);
  });

  it('códigos fora do catálogo não liberam nada: ESTOQUE_GERENCIAR, *_AUTORIZAR e as áreas administrativas', () => {
    const fora: P[] = [
      'ESTOQUE_GERENCIAR',
      'VENDAS_ALTERAR_PRECO_AUTORIZAR',
      'VENDAS_CANCELAR_AUTORIZAR',
      'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
      'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
      'RELATORIOS_VISUALIZAR',
      'EQUIPE_VISUALIZAR',
      'EQUIPE_GERENCIAR',
      'PERSONALIZACAO_GERENCIAR',
      'CONFIGURACOES_GERENCIAR',
    ];
    for (const role of PAPEIS_COM_CONCESSAO) {
      expect(MATRIZ.filter((m) => m.politica(individual(role), linhas(fora))).map((m) => m.op)).toEqual([]);
      // Com a consulta do estoque e o código antigo: nenhuma operação.
      const comVer = linhas(['ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR']);
      expect(estoque.canManageStock(individual(role), comVer)).toBe(false);
      expect(effectiveAccess(individual(role), linhas(fora)).kind).toBe('GRANTS');
      expect(accessGrantedPermissions(effectiveAccess(individual(role), linhas(fora)))).toEqual([]);
    }
  });

  it('sem os tetos antigos: o que o papel não dava no LEGADO, a concessão dá no INDIVIDUAL', () => {
    // Recepcionista operando o estoque e cancelando vendas; profissional
    // vendo a agenda de todos e recebendo vendas de outras pessoas.
    const r = EstablishmentRole.RECEPCIONISTA;
    expect(estoque.canOperateStock(legado(r), linhas(['ESTOQUE_GERENCIAR', EV]), 'ESTOQUE_PRODUTOS')).toBe(false);
    expect(estoque.canOperateStock(individual(r), linhas(['ESTOQUE_PRODUTOS', EV]), 'ESTOQUE_PRODUTOS')).toBe(true);
    const p = EstablishmentRole.PROFISSIONAL;
    expect(agenda.canViewAppointments(legado(p), linhas([AV, PV]))).toBe(false);
    expect(agenda.canViewAppointments(individual(p), linhas([AV, PV]))).toBe(true);
    expect(vendas.canReceiveSale(individual(p), linhas(['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']), { ownSale: false })).toBe(true);
  });

  it('receber de outra pessoa não exige nem concede a consulta geral (2.5)', () => {
    const sujeito = individual(EstablishmentRole.RECEPCIONISTA);
    const so = linhas(['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
    expect(vendas.canReceiveSale(sujeito, so, { ownSale: false })).toBe(true);
    expect(vendas.canViewAllSales(sujeito, so)).toBe(false);
    // Consulta geral com recebimento só da própria venda.
    const consulta = linhas(['VENDAS_RECEBER', VV]);
    expect(vendas.canReceiveSale(sujeito, consulta, { ownSale: true })).toBe(true);
    expect(vendas.canReceiveSale(sujeito, consulta, { ownSale: false })).toBe(false);
  });

  it('a agenda própria no INDIVIDUAL vem só da concessão, nunca do papel nem da confirmação', () => {
    for (const role of PAPEIS_COM_CONCESSAO) {
      expect(equipe.canViewOwnAgenda(individual(role), [], true)).toBe(false);
      expect(equipe.canViewOwnAgenda(individual(role), linhas([PROPRIA]), false)).toBe(true);
      expect(equipe.canViewOwnAgenda(individual(role), [...linhas([PROPRIA]), ...linhas([PROPRIA], PermissionMode.DENIED)])).toBe(false);
    }
    // LEGADO como hoje: o profissional sempre, o gerente confirmado.
    expect(equipe.canViewOwnAgenda(legado(EstablishmentRole.PROFISSIONAL))).toBe(true);
    expect(equipe.canViewOwnAgenda(legado(EstablishmentRole.GERENTE), [], true)).toBe(true);
    expect(equipe.canViewOwnAgenda(legado(EstablishmentRole.GERENTE), [], false)).toBe(false);
  });

  it('o dono INDIVIDUAL decide exatamente como o dono LEGADO (restrições incluídas)', () => {
    const sortear = sorteador(99);
    const dono = EstablishmentRole.DONO;
    const falhas: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const gravadas: PermissionOverrideLike[] = [];
      for (const p of UNIVERSO) {
        const r = sortear();
        if (r < 0.08) gravadas.push(...linhas([p], PermissionMode.DENIED));
        else if (r < 0.16) gravadas.push(...linhas([p], 'APPROVAL' as PermissionMode));
        else if (r < 0.3) gravadas.push(...linhas([p]));
      }
      for (const { op, politica } of MATRIZ) {
        if (politica(individual(dono), gravadas) !== politica(legado(dono), gravadas)) falhas.push(op);
      }
      if (falhas.length > 20) break;
    }
    expect(falhas).toEqual([]);
    expect(effectiveOverrides(individual(dono), false, linhas([AV]))).toEqual(linhas([AV]));
  });

  it('menus e sessão saem das mesmas políticas: cada área do estabelecimento confere com a tabela', () => {
    const area: Record<string, readonly (readonly P[])[] | null> = {
      AGENDA_VER: [[AV, PV]],
      AGENDA_CRIAR: [['AGENDAMENTO_CRIAR', AV, PV, SV, CV]],
      AGENDA_REMARCAR: [['AGENDAMENTO_EDITAR', AV, PV, SV]],
      AGENDA_CANCELAR: [['AGENDAMENTO_CANCELAR', AV, PV]],
      AGENDA_ANDAMENTO: [['AGENDA_GERENCIAR', AV, PV]],
      DISPONIBILIDADE: [[AV, PV, SV]],
      SOLICITACOES_VER: [['SOLICITACOES_VISUALIZAR']],
      SOLICITACOES_TRATAR: [['SOLICITACOES_TRATAR', 'SOLICITACOES_VISUALIZAR'], ['AGENDA_GERENCIAR', 'AGENDAMENTO_CANCELAR', AV, PV]],
      RECEBIMENTOS_VER: [[RV, AV, PV]],
      RECEBIMENTOS_REGISTRAR: [['RECEBIMENTOS_REGISTRAR', RV, AV, PV]],
      RECEBIMENTOS_ESTORNAR: [['RECEBIMENTOS_ESTORNAR', RV, AV, PV]],
      COMISSOES_VER: [[KV, RV, AV, PV]],
      COMISSOES_CONFIGURAR: [['COMISSOES_GERENCIAR', KV, RV, AV, PV, SV]],
      VISAO_GERAL: [['DASHBOARD_VISUALIZAR']],
      CLIENTES_VER: [[CV]],
      CLIENTES_GERENCIAR: [['CONSUMIDORES_GERENCIAR', CV]],
      SERVICOS_VER: [[SV]],
      SERVICOS_GERENCIAR: [['SERVICOS_GERENCIAR', SV]],
      PROFISSIONAIS_VER: [[PV]],
      PROFISSIONAIS_GERENCIAR: [['PROFISSIONAIS_GERENCIAR', PV]],
      ESTOQUE_VER: [[EV]],
      ESTOQUE_GERENCIAR: [['ESTOQUE_PRODUTOS', EV], ['ESTOQUE_MOVIMENTAR', EV], ['ESTOQUE_ESTORNAR', EV], ['ESTOQUE_CONFERIR', EV]],
      ESTOQUE_PRODUTOS: [['ESTOQUE_PRODUTOS', EV]],
      ESTOQUE_MOVIMENTAR: [['ESTOQUE_MOVIMENTAR', EV]],
      ESTOQUE_ESTORNAR: [['ESTOQUE_ESTORNAR', EV]],
      ESTOQUE_CONFERIR: [['ESTOQUE_CONFERIR', EV]],
      VENDAS_NOVA: [['VENDAS_REGISTRAR']],
      VENDAS_DIGITAR: [['VENDAS_DIGITAR', 'VENDAS_REGISTRAR']],
      VENDAS_ALTERAR_PRECO: [['VENDAS_ALTERAR_PRECO', 'VENDAS_REGISTRAR']],
      VENDAS_HISTORICO: [['VENDAS_REGISTRAR'], [VV]],
      VENDAS_VER_TODAS: [[VV]],
      VENDAS_RECEBER: [['VENDAS_RECEBER']],
      VENDAS_RECEBER_OUTRAS: [['VENDAS_RECEBER_OUTRAS', 'VENDAS_RECEBER']],
      VENDAS_CANCELAR: [['VENDAS_CANCELAR']],
      VENDAS_ESTORNAR_RECEBIMENTO: [['VENDAS_ESTORNAR_RECEBIMENTO', VV]],
      AGENDAMENTO_ONLINE: null,
      EQUIPE: null,
      AGENDA_PROPRIA_VER: [[PROPRIA]],
      AGENDA_PROPRIA_INICIAR: [['ATENDIMENTO_PROPRIO_INICIAR', PROPRIA]],
      AGENDA_PROPRIA_CONCLUIR: [['ATENDIMENTO_PROPRIO_CONCLUIR', PROPRIA]],
      AGENDA_PROPRIA_FALTA: [['ATENDIMENTO_PROPRIO_FALTA', PROPRIA]],
      AGENDA_PROPRIA_COMISSOES: [['COMISSOES_PROPRIAS_VISUALIZAR', PROPRIA]],
    };
    const sortear = sorteador(31);
    const falhas: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const role = PAPEIS_COM_CONCESSAO[i % 3];
      const concedidas = UNIVERSO.filter(() => sortear() < 0.45);
      const areas = tenantEffectiveAccess(individual(role), linhas(concedidas));
      expect(areas.map((a) => a.key).sort()).toEqual(Object.keys(area).sort());
      for (const a of areas) {
        if (a.allowed !== esperado(area[a.key], new Set(concedidas))) falhas.push(`${a.key} ${role}`);
      }
      if (falhas.length > 20) break;
    }
    expect(falhas).toEqual([]);
  });

  it('a lista de concessões mostrada traz só o catálogo e a agenda própria', () => {
    const acesso = effectiveAccess(individual(EstablishmentRole.GERENTE), linhas(UNIVERSO));
    expect(new Set(accessGrantedPermissions(acesso))).toEqual(
      new Set([
        PROPRIA,
        'ATENDIMENTO_PROPRIO_INICIAR',
        'ATENDIMENTO_PROPRIO_CONCLUIR',
        'ATENDIMENTO_PROPRIO_FALTA',
        'COMISSOES_PROPRIAS_VISUALIZAR',
        AV,
        'AGENDA_GERENCIAR',
        'AGENDAMENTO_CRIAR',
        'AGENDAMENTO_EDITAR',
        'AGENDAMENTO_CANCELAR',
        'SOLICITACOES_VISUALIZAR',
        'SOLICITACOES_TRATAR',
        CV,
        'CONSUMIDORES_GERENCIAR',
        SV,
        'SERVICOS_GERENCIAR',
        PV,
        'PROFISSIONAIS_GERENCIAR',
        RV,
        'RECEBIMENTOS_REGISTRAR',
        'RECEBIMENTOS_ESTORNAR',
        KV,
        'COMISSOES_GERENCIAR',
        'DASHBOARD_VISUALIZAR',
        EV,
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
        VV,
        'VENDAS_CANCELAR',
        'VENDAS_ESTORNAR_RECEBIMENTO',
      ]),
    );
  });

  it('recorte de contato e preço vale para qualquer papel INDIVIDUAL, nunca para o dono', () => {
    for (const role of PAPEIS_COM_CONCESSAO) expect(trimsResponseFields(individual(role))).toBe(true);
    expect(trimsResponseFields(individual(EstablishmentRole.DONO))).toBe(false);
    expect(trimsResponseFields(legado(EstablishmentRole.PROFISSIONAL))).toBe(false);
    expect(trimsResponseFields(legado(EstablishmentRole.GERENTE))).toBe(true);
  });

  it('modelo desconhecido no vínculo não cai em regra nenhuma', () => {
    expect(() => accessSubject(EstablishmentRole.GERENTE, 'OUTRO')).toThrow();
    expect(() => accessSubject(EstablishmentRole.GERENTE, null)).toThrow();
    expect(() => accessSubject(EstablishmentRole.GERENTE, undefined)).toThrow();
  });
});
