// Comparação geral de acessos, antes e depois da refatoração da etapa 1
// (docs/plans/permissoes-individuais.md, seção 5.4). Complementa os specs de
// equivalência de cada área, que comparam cada política com a regra literal:
// aqui as áreas são comparadas juntas, com a referência sendo a cópia byte a
// byte do código do piloto (`legacy/`), e o inventário reprova política,
// constante ou consumidor novo que fique fora da comparação.
//
// Única mudança intencional depois do piloto: a rota de serviços aplica a
// confirmação do gerente. A referência congelada não muda; o código atual é
// comparado com ela MAIS essa mudança (`implementacaoReferenciaCorrigida`), e
// um teste próprio exige que a diferença entre as duas seja exatamente essa.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EstablishmentRole } from '../../src/entities/enums/establishment-role.enum.js';
import { Permission } from '../../src/entities/enums/permission.enum.js';
import {
  AREAS_NOVAS,
  ACOES,
  CHAVES_DA_MUDANCA_DE_SERVICOS,
  MODULOS_COMPARADOS,
  PAPEIS,
  PERFIS_DE_RECURSOS,
  SITUACOES,
  TODAS_AS_PERMISSOES,
  accessFingerprint,
  casosSorteados,
  gruposDeCasos,
  implementacaoAntes,
  implementacaoDepois,
  implementacaoReferenciaCorrigida,
  type Ajuste,
  type Cenario,
  type Implementacao,
  type ModuloComparado,
} from './access-fingerprint.js';
import { LEGACY_MANIFEST } from './legacy-manifest.js';
import { PERMISSION_MODEL_PERMISSIONS } from '../../src/migrations/1794700800000-PermissionModelEnumValues.js';
import { CASH_PERMISSIONS } from '../../src/migrations/1794960000000-CashEnumValues.js';
import { TYPED_SALE_PERMISSIONS } from '../../src/migrations/1795219200000-TypedSaleEnumValues.js';
import { SALE_DRAFT_PERMISSIONS } from '../../src/migrations/1795392000000-SaleDraftEnumValues.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(AQUI, '../../src');
const SEMENTE = 20261127;
const SORTEADOS = 4000;

/** Primeira diferença entre as impressões, para a mensagem de erro. */
function diferenca(antes: readonly string[], depois: readonly string[]): string | null {
  const a = new Set(antes);
  const d = new Set(depois);
  const so = (x: Set<string>, y: Set<string>) => [...x].filter((p) => !y.has(p));
  const faltam = so(a, d);
  const sobram = so(d, a);
  if (!faltam.length && !sobram.length) return null;
  return `antes, sem igual depois: ${faltam.slice(0, 3).join(' | ')}\ndepois, sem igual antes: ${sobram.slice(0, 3).join(' | ')}`;
}

async function compararTodos(depois: Implementacao, casos: Iterable<Cenario>): Promise<{ total: number; diferentes: string[] }> {
  const antes = implementacaoReferenciaCorrigida();
  const diferentes: string[] = [];
  let total = 0;
  for (const caso of casos) {
    total++;
    const d = diferenca(await accessFingerprint(antes, caso), await accessFingerprint(depois, caso));
    if (d) diferentes.push(`${caso.rotulo}\n${d}`);
  }
  return { total, diferentes };
}

function* soCasos(): Generator<Cenario> {
  for (const { caso } of gruposDeCasos()) yield caso;
}

// ------------------------------------------------------------- inventário

describe('impressão geral: a referência congelada e o inventário', () => {
  it('as cópias de legacy/ são byte a byte as do piloto (8f71335)', () => {
    const conferidos = Object.entries(LEGACY_MANIFEST).map(([arquivo, hash]) => {
      const texto = readFileSync(path.join(AQUI, 'legacy', arquivo), 'utf8').replace(/\r\n/g, '\n');
      return [arquivo, createHash('sha256').update(texto).digest('hex') === hash] as const;
    });
    expect(conferidos.filter(([, ok]) => !ok)).toEqual([]);
    expect(conferidos.length).toBe(15);
  });

  it('universo das permissões: fixo, do piloto e dos catálogos, e não acompanha o enum vivo', () => {
    // Os 36 valores do enum `permission` do banco do piloto. O enum
    // TypeScript do piloto tinha 27; os outros nove já entravam pelos
    // catálogos do gerente e do funcionário. Os dez valores da etapa 2 das
    // permissões individuais não entram aqui: o teste "valores e modo da
    // etapa 2" abaixo prova à parte que eles não mudam nenhuma impressão.
    const BANCO = [
      'AGENDAMENTO_CANCELAR', 'AGENDAMENTO_CRIAR', 'AGENDAMENTO_EDITAR', 'AGENDA_GERENCIAR', 'AGENDA_VISUALIZAR',
      'ATENDIMENTO_PROPRIO_CONCLUIR', 'ATENDIMENTO_PROPRIO_FALTA', 'ATENDIMENTO_PROPRIO_INICIAR',
      'COMISSOES_GERENCIAR', 'COMISSOES_PROPRIAS_VISUALIZAR', 'COMISSOES_VISUALIZAR', 'CONFIGURACOES_GERENCIAR',
      'CONSUMIDORES_GERENCIAR', 'CONSUMIDORES_VISUALIZAR', 'DASHBOARD_VISUALIZAR', 'EQUIPE_GERENCIAR', 'EQUIPE_VISUALIZAR',
      'ESTOQUE_GERENCIAR', 'ESTOQUE_VISUALIZAR', 'PERSONALIZACAO_GERENCIAR', 'PROFISSIONAIS_GERENCIAR',
      'PROFISSIONAIS_VISUALIZAR', 'RECEBIMENTOS_ESTORNAR', 'RECEBIMENTOS_REGISTRAR', 'RECEBIMENTOS_VISUALIZAR',
      'RELATORIOS_VISUALIZAR', 'SERVICOS_GERENCIAR', 'SERVICOS_VISUALIZAR', 'SOLICITACOES_TRATAR',
      'SOLICITACOES_VISUALIZAR', 'VENDAS_ALTERAR_PRECO', 'VENDAS_CANCELAR', 'VENDAS_ESTORNAR_RECEBIMENTO',
      'VENDAS_RECEBER', 'VENDAS_REGISTRAR', 'VENDAS_VISUALIZAR',
    ];
    expect(TODAS_AS_PERMISSOES).toEqual(BANCO);
    // O enum vivo, alinhado ao banco, tem esse conjunto mais os dez da etapa 2.
    // E os cinco do caixa (etapa 5), que o LEGADO nunca lê, e o da venda
    // digitada (AREAS_NOVAS.VENDAS_DIGITAR: no LEGADO, só o dono), e o das
    // esperas de outras pessoas (sem área: no LEGADO, só o dono).
    expect(Object.values(Permission).sort()).toEqual(
      [...BANCO, ...PERMISSION_MODEL_PERMISSIONS, ...CASH_PERMISSIONS, ...TYPED_SALE_PERMISSIONS, ...SALE_DRAFT_PERMISSIONS].sort(),
    );
    expect(TODAS_AS_PERMISSOES.some((p) => (SALE_DRAFT_PERMISSIONS as readonly string[]).includes(p))).toBe(false);
    expect(TODAS_AS_PERMISSOES.some((p) => (CASH_PERMISSIONS as readonly string[]).includes(p))).toBe(false);
    expect(TODAS_AS_PERMISSOES.some((p) => (TYPED_SALE_PERMISSIONS as readonly string[]).includes(p))).toBe(false);
    expect(TODAS_AS_PERMISSOES.some((p) => (PERMISSION_MODEL_PERMISSIONS as readonly string[]).includes(p))).toBe(false);
    // A cópia congelada não reexporta o enum vivo.
    const copia = readFileSync(path.join(AQUI, 'legacy/entities/enums/permission.enum.ts'), 'utf8');
    expect(copia).not.toMatch(/export \*/);
    expect(copia).not.toMatch(/ATENDIMENTO_PROPRIO|SOLICITACOES|RECEBIMENTOS|COMISSOES_PROPRIAS/);
  });

  it('todo arquivo *-access.ts de src/ está na comparação ou fora dela com motivo', () => {
    const FORA: Readonly<Record<string, string>> = {
      'auth/tenant-access.ts': 'situação do estabelecimento (isTenantUsableForSession): sem mudança, testes com banco',
      'cash/cash-access.ts':
        'caixa (etapa 5): só vale no modelo INDIVIDUAL com linhas CAIXA_* (que só se gravam com o controle de caixa ativo) e no dono, e só com o controle ativo no estabelecimento; o LEGADO nunca opera caixa; a única área sem o controle ativo é a tela de ativação, do dono com o adicional Vendas, comparada em sessao.controle-de-caixa; prova em src/cash/cash-access.spec.ts e test/caixa-postgres.db-e2e-spec.ts e test/caixa-adicional-postgres.db-e2e-spec.ts',
      'common/approval-access.ts':
        'três níveis e autorização pontual (etapa 4): só muda algo no modelo INDIVIDUAL com linhas APPROVAL ou *_AUTORIZAR, que o LEGADO nunca tem; no caminho direto a decisão continua sendo a política da rota (actionMode devolve DIRETO exatamente quando ela permite); prova em src/common/approval-access.spec.ts e test/autorizacao-pontual-postgres.db-e2e-spec.ts',
      'dashboard/dashboard-access.ts':
        'Visão geral: no piloto a regra estava na rota (dono com a política de ver a agenda); abrir é comparado pela área nova VISAO_GERAL (AREAS_NOVAS); o recorte só atinge o modelo INDIVIDUAL e usa as políticas que já estão em ACOES; prova em src/dashboard/dashboard-access.spec.ts e test/delegar-visao-geral-postgres.db-e2e-spec.ts',
      'notifications/manual-whatsapp-access.ts':
        'central de mensagens (envio manual pelo WhatsApp, etapa 3): rota nova, sem regra no piloto; não cria regra, combina canViewAppointments e canSeeAppointmentContact, que já estão em ACOES; prova em src/notifications/manual-whatsapp-access.spec.ts e test/whatsapp-manual-postgres.db-e2e-spec.ts',
      'platform/platform-access.ts': 'administração da plataforma, não vínculo de estabelecimento',
      'professionals/professional-tenant-access.ts':
        'prova do vínculo para Profissionais; a política dela (canView/ManageProfessionals) está em ACOES',
      'team/individual-team-access.ts':
        'catálogo e conferência do que o DONO concede no modelo INDIVIDUAL (etapa 3, bloco 3); não decide acesso de rota: aplica ao dono as políticas que já estão em ACOES; prova em src/team/individual-team-access.spec.ts e test/equipe-individual-postgres.db-e2e-spec.ts',
    };
    const achados: string[] = [];
    const andar = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) andar(p);
        else if (e.name.endsWith('-access.ts')) achados.push(path.relative(SRC, p).split(path.sep).join('/'));
      }
    };
    andar(SRC);
    const registrados = new Set<string>([...MODULOS_COMPARADOS, ...Object.keys(FORA)]);
    expect(achados.filter((a) => !registrados.has(a)).sort()).toEqual([]);
    expect([...registrados].filter((r) => r !== 'common/manager-permissions.ts' && !achados.includes(r))).toEqual([]);
  });

  it('toda função exportada das políticas atuais entra na impressão (ou tem motivo)', async () => {
    const depois = implementacaoDepois();
    const antes = implementacaoAntes();
    for (const caso of casosSorteados(SEMENTE, 50)) {
      await accessFingerprint(depois, caso);
      await accessFingerprint(antes, caso);
    }
    /** Usadas pelas superfícies compostas (recorte, histórico, sessão), não pelo nome. */
    const POR_SUPERFICIE: Readonly<Record<string, string>> = {
      'appointments/appointment-access.ts#canSeeAppointmentContact': 'campos.agenda (recortarParaQuemPediu)',
      'appointments/appointment-access.ts#canSeeAppointmentPrices': 'campos.agenda e campos.historico',
      'availability/availability-access.ts#canSeeAvailabilityPrices': 'campos.disponibilidade (precosParaQuemPediu)',
      'common/manager-permissions.ts#managerCan': 'base das políticas de gerente; todas as ações',
      'common/manager-permissions.ts#managerGranted': 'base das políticas de gerente; todas as ações',
      'common/manager-permissions.ts#managerGrantedPermissions': 'equipe.efetivas',
      'common/manager-permissions.ts#receptionistCan': 'base das políticas da recepcionista; vendas',
      'common/manager-permissions.ts#receptionistGranted': 'base das políticas da recepcionista; vendas',
      'common/manager-permissions.ts#receptionistGrantedPermissions': 'equipe.efetivas',
      'common/manager-permissions.ts#missingManagerRequirements': 'validarConcessoes (o que cada papel recebe), sem mudança',
      'common/manager-permissions.ts#isManagerPermission': 'catálogo; validarConcessoes',
      'common/manager-permissions.ts#isReceptionistPermission': 'catálogo; validarConcessoes',
      'sales/sales-access.ts#receivableScope': 'base de canReceiveSale e canReceiveOthersSales; vendas.receber',
      'sales/sales-access.ts#inReceivableScope': 'base de canReceiveSale; vendas.receber',
      'sales/sales-access.ts#canTypeSales': 'política da área VENDAS_DIGITAR (sessao.nova, portal.acesso.nova e portal.padrao-do-papel.nova)',
      // Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): sem regra no
      // piloto, que não tem espera; nenhuma área nem rota antiga muda.
      // Conferidas em src/sales/sales-access.spec.ts, na equivalência do
      // LEGADO e em test/sale-drafts.db-e2e-spec.ts.
      'sales/sales-access.ts#canHandleOthersSaleDrafts': 'sem regra no piloto (espera); sales-access.spec e sale-drafts.db-e2e',
      'sales/sales-access.ts#canUseSaleDrafts': 'sem regra no piloto (espera); sales-access.spec e sale-drafts.db-e2e',
      'sales/sales-access.ts#canHandleSaleDraft': 'sem regra no piloto (espera); sales-access.spec e sale-drafts.db-e2e',
      // Retirada do WhatsApp pedida pelo cliente (docs/plans/whatsapp-oficial-etapa-2-consentimento.md,
      // D6): sem regra no piloto; nenhuma área nem rota antiga muda. Conferida
      // em consumer-access.spec, na equivalência de Clientes e no db-e2e.
      'consumers/consumer-access.ts#canRecordWhatsappOptOut': 'sem regra no piloto (consentimento do WhatsApp); consumer-access.spec e whatsapp-consent db-e2e',
    };
    const faltam: string[] = [];
    for (const modulo of MODULOS_COMPARADOS) {
      for (const [nome, valor] of Object.entries(depois.modulos[modulo])) {
        if (typeof valor !== 'function') continue;
        const chave = `${modulo}#${nome}`;
        if (!depois.usadas.has(chave) && !POR_SUPERFICIE[chave]) faltam.push(chave);
      }
    }
    expect(faltam).toEqual([]);
    // As demais são consultadas pelo mesmo nome nos dois lados. Estas duas só
    // no espelho atual de resolveStaffAccess; no antes, o trecho copiado de
    // my-agenda.service.ts as chama diretamente (servicos-recortes.ts).
    // `canOperateStock` só existe no código atual; no piloto, a mesma chave é
    // decidida por `canManageStock` (ESTOQUE_GERENCIAR vale como as quatro).
    // As três de vendas são do bloco 2 da etapa 3; no piloto, cada chave é
    // decidida pela regra que ela repete no LEGADO (accessFingerprint).
    expect([...depois.usadas].filter((u) => !antes.usadas.has(u)).sort()).toEqual([
      'commissions/commission-access.ts#canViewOwnCommissions',
      'sales/sales-access.ts#canCancelSale',
      'sales/sales-access.ts#canListOwnSalePayments',
      'sales/sales-access.ts#canReceiveOthersSales',
      'stock/stock-access.ts#canOperateStock',
      'team/staff-access.ts#staffPermissionGranted',
    ]);
  });

  it('constantes exportadas (mensagens do 403, catálogos, áreas, recursos) iguais às do piloto', () => {
    const depois = implementacaoDepois();
    const antes = implementacaoAntes();
    const diferentes: string[] = [];
    const novas: string[] = [];
    // As áreas novas (AREAS_NOVAS) são comparadas uma a uma pela impressão;
    // a lista sem elas é a do piloto, na mesma ordem.
    const AREAS = 'accounts/tenant-effective-access.ts';
    // A restrição possível do dono pelo portal ganhou só VENDAS_DIGITAR, no fim.
    const semAsNovas = (modulo: string, nome: string, valor: unknown) =>
      modulo === AREAS && nome === 'TENANT_AREAS'
        ? (valor as { key: string }[]).filter((a) => !(a.key in AREAS_NOVAS))
        : modulo === AREAS && nome === 'EFFECTIVE_TENANT_PERMISSIONS'
          ? (valor as string[]).filter((p) => p !== 'VENDAS_DIGITAR')
          : valor;
    expect((depois.modulos[AREAS].EFFECTIVE_TENANT_PERMISSIONS as string[]).at(-1)).toBe('VENDAS_DIGITAR');
    const areasNovas = (depois.modulos[AREAS].TENANT_AREAS as { key: string }[]).map((a) => a.key).filter((k) => k in AREAS_NOVAS);
    expect(areasNovas).toEqual(Object.keys(AREAS_NOVAS));
    for (const modulo of MODULOS_COMPARADOS) {
      for (const [nome, valor] of Object.entries(depois.modulos[modulo])) {
        if (typeof valor === 'function') continue;
        if (!(nome in antes.modulos[modulo])) {
          novas.push(`${modulo}#${nome}`);
          continue;
        }
        if (JSON.stringify(semAsNovas(modulo, nome, valor)) !== JSON.stringify(antes.modulos[modulo][nome])) diferentes.push(`${modulo}#${nome}`);
      }
      for (const nome of Object.keys(antes.modulos[modulo])) {
        if (!(nome in depois.modulos[modulo])) diferentes.push(`${modulo}#${nome} (sumiu)`);
      }
    }
    expect(diferentes).toEqual([]);
    // As quatro operações do estoque (permissões individuais, etapa 3): a
    // impressão as compara uma a uma com a regra única do piloto.
    // POLITICA_DO_DONO já existia, sem export, e decide o que o dono concede
    // ao gerente (grantableManagerPermissions, na impressão por equipe.*); o
    // bloco 3 só a exporta para o catálogo individual reusar a mesma tabela.
    expect(novas).toEqual(['stock/stock-access.ts#STOCK_OPERATIONS', 'team/staff-access.ts#POLITICA_DO_DONO']);
  });

  it('quem lê os ajustes gravados direto do banco é só quem está registrado (a rota de serviços não lê mais)', () => {
    // Ler a tabela fora de `resolveAuthorizedTenant` é como a rota de serviços
    // do piloto escapava da confirmação do gerente. Cada leitor tem o motivo.
    const REGISTRADOS: Readonly<Record<string, string>> = {
      'common/tenant-authorization.ts': 'a prova comum: effectiveOverrides antes da política',
      'auth/session-areas.ts': 'áreas da sessão: effectiveOverrides (sessao na impressão)',
      'auth/testing/in-memory-data-source.ts': 'banco em memória dos testes HTTP',
      'cash/cash-activation.service.ts':
        'ativação do controle de caixa (só o dono): lê as linhas de cada pessoa com effectiveOverrides para a prévia e grava o conjunto escolhido pela mesma gravação da equipe individual',
      'approvals/approval-verification.ts': 'autorização pontual: lê as linhas de quem autoriza com effectiveOverrides (canAuthorize)',
      'approvals/approvals.service.ts': 'lista de quem pode autorizar: effectiveOverrides de cada vínculo ativo (canAuthorize)',
      'accounts/accounts-admin.service.ts': 'portal: grava e lista as restrições do dono',
      'accounts/accounts-directory.service.ts': 'portal: effectiveOverrides (portal.acesso na impressão)',
      'push/booking-alerts.repository.ts': 'avisos de solicitação: só os DENIED (negadas na impressão)',
      'team/individual-access.service.ts':
        'equipe individual (só o dono): grava as linhas iguais ao conjunto conferido e lê as gravadas com effectiveOverrides para a proposta de conversão',
      'team/my-agenda.service.ts': 'agenda própria: effectiveOverrides (agenda.*:propria na impressão)',
      'team/staff-membership.ts': 'equipe: trava o vínculo com as linhas gravadas (lockStaffMembership, comum às duas telas)',
      'team/staff-accounts.service.ts': 'equipe: grava as concessões da conta criada',
      'team/team-authorization.ts': 'equipe: só o dono gerencia (canManageTeam com os ajustes do dono)',
      'team/team.service.ts': 'equipe: grava concessões e lista as efetivas com effectiveOverrides',
    };
    const leitores: string[] = [];
    const andar = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!['entities', 'migrations'].includes(e.name)) andar(p);
          continue;
        }
        if (!p.endsWith('.ts') || p.endsWith('.spec.ts')) continue;
        if (/\bMembershipPermissionOverride\b|membership_permission_overrides/.test(readFileSync(p, 'utf8'))) {
          leitores.push(path.relative(SRC, p).split(path.sep).join('/'));
        }
      }
    };
    andar(SRC);
    expect(leitores.sort()).toEqual(Object.keys(REGISTRADOS).sort());
    expect(leitores).not.toContain('services/services.service.ts');
  });

  it('os consumidores das políticas em src/ são os registrados', () => {
    const esperado = JSON.parse(readFileSync(path.join(AQUI, 'consumidores-das-politicas.json'), 'utf8')) as Record<
      string,
      string[]
    >;
    expect(consumidoresDasPoliticas()).toEqual(esperado);
  });
});

/** Arquivo de src/ (fora de spec) e as funções que ele importa de um
 * `*-access.ts` ou da base comum. Um consumidor novo, ou uma política nova
 * num consumidor, precisa entrar na impressão (ACOES ou uma superfície) e
 * neste registro, dizendo que ajustes a rota passa (`valem`, `gravados` ou
 * `negadas`). */
function consumidoresDasPoliticas(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const re = /(?:import|export)\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'([^']*(?:-access|access-evaluation)\.js)'/g;
  const andar = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        andar(p);
        continue;
      }
      if (!p.endsWith('.ts') || p.endsWith('.spec.ts')) continue;
      const texto = readFileSync(p, 'utf8');
      const relDir = path.relative(SRC, path.dirname(p)).split(path.sep).join('/');
      const nomes: string[] = [];
      for (const m of texto.matchAll(re)) {
        const mod = path.posix.normalize(path.posix.join(relDir, m[2])).replace(/\.js$/, '.ts');
        for (const item of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
          if (item.startsWith('type ')) continue;
          const nome = item.split(/\s+as\s+/)[0].trim();
          if (/^[A-Z_]+$/.test(nome)) continue;
          nomes.push(`${mod}#${nome}`);
        }
      }
      if (nomes.length) out[path.relative(SRC, p).split(path.sep).join('/')] = [...new Set(nomes)].sort();
    }
  };
  andar(SRC);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

// ------------------------------------------------------------- comparação

describe('impressão geral: a única mudança intencional (confirmação do gerente em Serviços)', () => {
  it('a referência corrigida difere do piloto só em ver e gerenciar serviços, só no gerente não confirmado com a concessão gravada, e de sim para não', async () => {
    const piloto = implementacaoAntes();
    const corrigida = implementacaoReferenciaCorrigida();
    const fora: string[] = [];
    let mudaram = 0;
    for (const caso of [...soCasos(), ...casosSorteados(SEMENTE, SORTEADOS)]) {
      const a = await accessFingerprint(piloto, caso);
      const c = await accessFingerprint(corrigida, caso);
      expect(c.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) {
        if (a[i] === c[i]) continue;
        const chave = a[i].slice(0, a[i].indexOf('='));
        const concedida = (p: string) => caso.gravados.some((o) => o.permission === p && o.mode === 'GRANTED');
        const esperado =
          CHAVES_DA_MUDANCA_DE_SERVICOS.includes(chave) &&
          caso.role === EstablishmentRole.GERENTE &&
          !caso.confirmado &&
          concedida('SERVICOS_VISUALIZAR') &&
          a[i] === `${chave}=sim` &&
          c[i] === `${chave}=nao`;
        if (esperado) mudaram++;
        else if (fora.length < 5) fora.push(`${caso.rotulo}: ${a[i]} -> ${c[i]}`);
      }
    }
    expect(fora).toEqual([]);
    expect(mudaram).toBeGreaterThan(0);
  }, 180_000);

  it('o piloto deixava o gerente não confirmado com ver e gerenciar gravados operar serviços; agora não, e depois da confirmação sim', async () => {
    const gravados = [
      { permission: 'SERVICOS_VISUALIZAR', mode: 'GRANTED' as const },
      { permission: 'SERVICOS_GERENCIAR', mode: 'GRANTED' as const },
    ];
    const caso = (confirmado: boolean): Cenario => ({
      role: EstablishmentRole.GERENTE,
      confirmado,
      profissional: 'sem',
      gravados,
      recursos: new Set(),
      haVendas: false,
      rotulo: '',
    });
    const servicos = async (impl: Implementacao, confirmado: boolean) =>
      (await accessFingerprint(impl, caso(confirmado))).filter((p) => p.startsWith('servicos.'));
    expect(await servicos(implementacaoAntes(), false)).toEqual(['servicos.ver:todos=sim', 'servicos.gerenciar:todos=sim']);
    expect(await servicos(implementacaoDepois(), false)).toEqual(['servicos.ver:todos=nao', 'servicos.gerenciar:todos=nao']);
    expect(await servicos(implementacaoDepois(), true)).toEqual(['servicos.ver:todos=sim', 'servicos.gerenciar:todos=sim']);
  });
});

describe('impressão geral: depois igual à referência (com a mudança intencional) em todas as superfícies', () => {
  it('os grupos de casos (papéis, confirmação, profissional, ajustes e recursos)', async () => {
    const porGrupo = new Map<string, number>();
    const casos: Cenario[] = [];
    for (const { grupo, caso } of gruposDeCasos()) {
      porGrupo.set(grupo, (porGrupo.get(grupo) ?? 0) + 1);
      casos.push(caso);
    }
    const { total, diferentes } = await compararTodos(implementacaoDepois(), casos);
    expect(diferentes.slice(0, 5)).toEqual([]);
    expect(Object.fromEntries(porGrupo)).toMatchObject({
      recursos: expect.any(Number),
      'cada permissão': expect.any(Number),
      'dependência negada': expect.any(Number),
      'dependência ausente': expect.any(Number),
      'ignoradas e plano': expect.any(Number),
      pares: expect.any(Number),
    });
    expect(total).toBe(8256);
  }, 120_000);

  it(`${SORTEADOS} casos sorteados com semente fixa (${SEMENTE})`, async () => {
    const { total, diferentes } = await compararTodos(implementacaoDepois(), casosSorteados(SEMENTE, SORTEADOS));
    expect(diferentes.slice(0, 5)).toEqual([]);
    expect(total).toBe(SORTEADOS);
  }, 120_000);

  it('valores e modo da etapa 2 (dez permissões e APPROVAL) não mudam nenhuma impressão, no piloto nem agora', async () => {
    // A API anterior (o piloto, referência congelada) e a atual leem as linhas
    // novas como não concedidas: um GRANTED, um DENIED ou um APPROVAL num
    // valor novo, ou um APPROVAL em qualquer valor, dá o mesmo que nada.
    const novos = [...PERMISSION_MODEL_PERMISSIONS];
    const com = (mode: string, ps: readonly string[]) => ps.map((permission) => ({ permission, mode }) as unknown as Ajuste);
    const G = (ps: readonly string[]) => ps.map((permission): Ajuste => ({ permission, mode: 'GRANTED' }));
    const D = (ps: readonly string[]) => ps.map((permission): Ajuste => ({ permission, mode: 'DENIED' }));
    const variantes: [string, readonly Ajuste[], readonly Ajuste[]][] = [];
    for (const [nome, base] of [
      ['sem ajustes', []],
      ['tudo GRANTED', G(TODAS_AS_PERMISSOES)],
      ['tudo DENIED', D(TODAS_AS_PERMISSOES)],
    ] as const) {
      for (const mode of ['GRANTED', 'DENIED', 'APPROVAL']) variantes.push([`${nome} + novos ${mode}`, base, [...base, ...com(mode, novos)]]);
    }
    variantes.push(['APPROVAL em tudo = sem ajustes', [], com('APPROVAL', [...TODAS_AS_PERMISSOES, ...novos])]);
    const diferentes: string[] = [];
    let total = 0;
    for (const impl of [implementacaoAntes(), implementacaoDepois()]) {
      for (const role of PAPEIS) {
        for (const confirmado of [true, false]) {
          for (const profissional of SITUACOES) {
            for (const perfil of [PERFIS_DE_RECURSOS[0], PERFIS_DE_RECURSOS[1]]) {
              for (const [rotulo, sem, comNovos] of variantes) {
                const caso = (gravados: readonly Ajuste[]): Cenario => ({
                  role, confirmado, profissional, gravados, recursos: perfil.recursos, haVendas: perfil.haVendas,
                  rotulo: `${role} conf=${confirmado} prof=${profissional} recursos=${perfil.nome} ${rotulo}`,
                });
                total++;
                const d = diferenca(await accessFingerprint(impl, caso(sem)), await accessFingerprint(impl, caso(comNovos)));
                if (d) diferentes.push(`${rotulo} ${role} conf=${confirmado} prof=${profissional}
${d}`);
              }
            }
          }
        }
      }
    }
    expect(diferentes.slice(0, 5)).toEqual([]);
    expect(total).toBe(2 * PAPEIS.length * 2 * SITUACOES.length * 2 * 10);
  }, 120_000);

  it('cada par muda de valor em algum caso (nenhuma superfície constante por engano)', async () => {
    const valores = new Map<string, Set<string>>();
    const depois = implementacaoDepois();
    for (const caso of [...soCasos()].filter((_, i) => i % 7 === 0)) {
      for (const par of await accessFingerprint(depois, caso)) {
        const i = par.indexOf('=');
        const chave = par.slice(0, i);
        if (!valores.has(chave)) valores.set(chave, new Set());
        valores.get(chave)!.add(par.slice(i + 1));
      }
    }
    const constantes = [...valores].filter(([, v]) => v.size < 2).map(([k]) => k);
    expect(constantes).toEqual([]);
    for (const acao of ACOES) expect(valores.has(acao.chave)).toBe(true);
  }, 120_000);

  it('todas as áreas da sessão aparecem em algum caso, antes e depois', async () => {
    const vistas = { antes: new Set<string>(), depois: new Set<string>() };
    const impls = { antes: implementacaoAntes(), depois: implementacaoDepois() };
    for (const caso of [...soCasos()].filter((_, i) => i % 11 === 0)) {
      for (const lado of ['antes', 'depois'] as const) {
        const pares = await accessFingerprint(impls[lado], caso);
        const sessao = pares.find((p) => p.startsWith('sessao='))!;
        for (const area of sessao.slice('sessao='.length).split(',').filter(Boolean)) vistas[lado].add(area);
        // As áreas novas vêm em pares próprios (sessao.nova.<área>=sim).
        for (const p of pares) {
          const m = /^sessao.nova.([A-Z_]+)=sim$/.exec(p);
          if (m) vistas[lado].add(m[1]);
        }
      }
    }
    const areas = (impls.depois.modulos['accounts/tenant-effective-access.ts'].TENANT_AREAS as { key: string }[]).map((a) => a.key);
    expect(areas.filter((a) => !vistas.depois.has(a))).toEqual([]);
    expect([...vistas.depois].sort()).toEqual([...vistas.antes].sort());
  }, 120_000);
});

// ---------------------------------------------------------------- mutantes

/** Implementação "depois" com uma função trocada, para provar que a
 * comparação apanha a mudança. */
function mutante(troca: (impl: Implementacao) => void): Implementacao {
  const impl = implementacaoDepois();
  impl.modulos = Object.fromEntries(Object.entries(impl.modulos).map(([k, v]) => [k, { ...v }])) as Record<
    ModuloComparado,
    Record<string, unknown>
  >;
  troca(impl);
  return impl;
}

const trocar = (impl: Implementacao, modulo: ModuloComparado, nome: string, nova: (...a: any[]) => unknown) => {
  (impl.modulos[modulo] as Record<string, unknown>)[nome] = nova;
};
const original = (impl: Implementacao, modulo: ModuloComparado, nome: string) =>
  impl.modulos[modulo][nome] as (...a: any[]) => any;

describe('impressão geral: mutantes apanhados', () => {
  const MUTANTES: Record<string, (impl: Implementacao) => void> = {
    'dono vê a agenda mesmo com a negada': (i) => {
      const politica = original(i, 'appointments/appointment-access.ts', 'canViewAppointments');
      trocar(i, 'appointments/appointment-access.ts', 'canViewAppointments', (r, o) =>
        r === EstablishmentRole.DONO ? true : politica(r, o),
      );
    },
    'serviços voltam a ler os ajustes gravados, sem a confirmação (a rota do piloto)': (i) => {
      i.entradaDaRota = { 'servicos.ver:todos': 'gravados', 'servicos.gerenciar:todos': 'gravados' };
    },
    'serviços gerenciados com a confirmação ignorada só na escrita': (i) => {
      i.entradaDaRota = { 'servicos.gerenciar:todos': 'gravados' };
    },
    'receber venda de outra pessoa sem a consulta geral': (i) => {
      const politica = original(i, 'sales/sales-access.ts', 'canReceiveSale');
      trocar(i, 'sales/sales-access.ts', 'canReceiveSale', (r, o) => politica(r, o, { ownSale: true }));
    },
    'recepcionista com estoque concedido': (i) => {
      const politica = original(i, 'stock/stock-access.ts', 'canViewStock');
      trocar(i, 'stock/stock-access.ts', 'canViewStock', (r, o) =>
        r === EstablishmentRole.RECEPCIONISTA ? o.some((x: { permission: string; mode: string }) => x.permission === 'ESTOQUE_VISUALIZAR' && x.mode === 'GRANTED') : politica(r, o),
      );
    },
    'gerente não confirmado com agenda própria': (i) => {
      const politica = original(i, 'team/staff-access.ts', 'canViewOwnAgenda');
      trocar(i, 'team/staff-access.ts', 'canViewOwnAgenda', (r) => politica(r, true));
    },
    'próprias comissões sem a concessão': (i) =>
      trocar(i, 'commissions/commission-access.ts', 'canViewOwnCommissions', (r) =>
        r === EstablishmentRole.PROFISSIONAL || r === EstablishmentRole.GERENTE,
      ),
    'gerente concede o que o dono concederia': (i) => {
      const politica = original(i, 'team/staff-access.ts', 'grantableManagerPermissions');
      trocar(i, 'team/staff-access.ts', 'grantableManagerPermissions', (r, o) =>
        politica(r === EstablishmentRole.GERENTE ? EstablishmentRole.DONO : r, o),
      );
    },
    'portal sem a área de Equipe': (i) => {
      const politica = original(i, 'accounts/tenant-effective-access.ts', 'tenantEffectiveAccess');
      trocar(i, 'accounts/tenant-effective-access.ts', 'tenantEffectiveAccess', (r, o) =>
        politica(r, o).filter((a: { key: string }) => a.key !== 'EQUIPE'),
      );
    },
    // As sete áreas novas: cada uma liberada por uma regra errada e plausível.
    // O esperado sai da cópia congelada do piloto (AREAS_NOVAS sobre as áreas
    // dele), nunca da função avaliada.
    ...Object.fromEntries(
      (
        [
          ['ESTOQUE_PRODUTOS', 'ESTOQUE_VER'],
          ['ESTOQUE_MOVIMENTAR', 'ESTOQUE_VER'],
          ['ESTOQUE_ESTORNAR', 'ESTOQUE_VER'],
          ['ESTOQUE_CONFERIR', 'ESTOQUE_VER'],
          ['VENDAS_RECEBER_OUTRAS', 'VENDAS_RECEBER'],
          // Venda digitada: registrar vendas nunca a traz (gerente e recepcionista).
          ['VENDAS_DIGITAR', 'VENDAS_NOVA'],
          // Visão geral: ver a agenda nunca a traz (gerente).
          ['VISAO_GERAL', 'AGENDA_VER'],
        ] as const
      ).map(([area, errada]) => [
        `área ${area} liberada por ${errada}`,
        (i: Implementacao) => {
          const politica = original(i, 'accounts/tenant-effective-access.ts', 'tenantEffectiveAccess');
          trocar(i, 'accounts/tenant-effective-access.ts', 'tenantEffectiveAccess', (r, o) => {
            const areas = politica(r, o) as { key: string; allowed: boolean }[];
            const fonte = areas.find((a) => a.key === errada)!.allowed;
            return areas.map((a) => (a.key === area ? { ...a, allowed: fonte } : a));
          });
        },
      ]),
    ),
    'menu com a agenda própria sem profissional ligado': (i) => {
      const sessao = i.sessionAreas;
      i.sessionAreas = async (m, v) => sessao(m, { ...v, professionalId: v.professionalId ?? 'qualquer' });
    },
    'menu sem conferir os recursos': (i) => {
      const sessao = i.sessionAreas;
      i.sessionAreas = async (m, v) => {
        const tudo = { query: async (sql: string, p: unknown[]) => (sql.includes('FROM features') ? (await m.query(sql, p)).concat([{ key: 'VENDAS' }, { key: 'ESTOQUE' }]) : m.query(sql, p)) };
        return sessao(tudo as never, v);
      };
    },
    'preço da agenda visível ao gerente sem recebimentos': (i) => {
      const recorte = i.recorteDaAgenda;
      i.recorteDaAgenda = (view, quem) => {
        const r = recorte(view, quem);
        return { ...r, priceCents: view.priceCents, hidden: (r.hidden ?? []).filter((h) => h !== 'price') };
      };
    },
    'histórico mostra o recebimento sem o recurso': (i) => {
      const historico = i.historico;
      i.historico = (quem) => historico(quem, true);
    },
    'lista de Equipe sem a confirmação': (i) => {
      const efetivas = i.efetivasDaEquipe;
      i.efetivasDaEquipe = (r, _c, g) => efetivas(r, true, g);
    },
    'próprias comissões concedíveis sem o recurso': (i) => {
      const conc = i.concessiveis;
      i.concessiveis = (r, o, ligado) => conc(r, o, (x) => x === 'COMISSOES' || ligado(x));
    },
    'ação própria liberada com o profissional inativo': (i) => {
      const decisao = i.agendaPropria;
      i.agendaPropria = (linha) => decisao({ ...linha, professional_active: linha.professional_id ? true : linha.professional_active });
    },
  };

  it.each(Object.keys(MUTANTES))('%s', async (nome) => {
    const casos = [...soCasos()].filter((_, i) => i % 5 === 0).concat([...casosSorteados(SEMENTE, 500)]);
    let apanhado = false;
    const antes = implementacaoReferenciaCorrigida();
    const depois = mutante(MUTANTES[nome]);
    for (const caso of casos) {
      if (diferenca(await accessFingerprint(antes, caso), await accessFingerprint(depois, caso))) {
        apanhado = true;
        break;
      }
    }
    expect(apanhado).toBe(true);
  }, 60_000);
});
