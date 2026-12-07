// Endereços da área REAL (`/conta/**`). Regras puras, sem React.
//
// Organização (ver docs/plans/menu-do-dono-organizado.md):
// - Visão geral, Agenda (com a aba Solicitações), Profissionais, Serviços,
//   Clientes, Equipe e acessos, Comissões (quando o plano inclui) e
//   Configurações para o dono;
// - Minha agenda para o funcionário;
// - Configurações em grupos: os do estabelecimento e o financeiro só para o
//   dono; os pessoais (Aparência, Perfil e segurança) para todos.
//
// Serviços, Profissionais e Equipe e acessos são áreas próprias do menu,
// fora de Configurações, mas continuam nos endereços de antes
// (`/conta/configuracoes/servicos`, `.../profissionais` e `.../equipe`):
// links já compartilhados e os atalhos das outras telas não mudam.
//
// Os endereços antigos continuam funcionando: o next.config.ts encaminha para
// cá, preservando a busca (as notificações já entregues usam
// `/conta/solicitacoes?estabelecimento=…&solicitacao=…`).

export const ROTA_CONTA = "/conta";
export const ROTA_INICIO = "/conta/visao-geral";
export const ROTA_AGENDA = "/conta/agendamentos";
export const ROTA_SOLICITACOES = `${ROTA_AGENDA}/solicitacoes`;
export const ROTA_CLIENTES = "/conta/clientes";
/** Ficha de um cliente (dentro de Clientes: o menu destaca Clientes). */
export function rotaDaFichaDoCliente(id: string): string {
  return `${ROTA_CLIENTES}/${encodeURIComponent(id)}`;
}
export const ROTA_MINHA_AGENDA = "/conta/minha-agenda";
export const ROTA_SELECIONAR_ESTABELECIMENTO = "/conta/selecionar-estabelecimento";
/** Recebimentos manuais (dono), abertos pela Visão geral e por Configurações. */
export const ROTA_RECEBIMENTOS = "/conta/recebimentos";
/** Comissões apuradas de todos os profissionais (o dono e quem ele liberou,
 * com o recurso no plano). */
export const ROTA_COMISSOES = "/conta/comissoes";
/** As próprias comissões (funcionário, quando o dono libera). */
export const ROTA_MINHAS_COMISSOES = "/conta/minha-agenda/comissoes";

/** Vendas (adicional VENDAS; docs/plans/vendas-v1.md): as próprias
 * operações e a consulta geral, que continuam sem o adicional. */
export const ROTA_VENDAS = "/conta/vendas";
/** Balcão (docs/plans/pdv-balcao.md, seção 9): a única tela que inicia uma
 * venda de produtos (área `VENDAS_NOVA`). */
export const ROTA_BALCAO = "/conta/balcao";
/** Venda digitada (docs/plans/pdv-balcao.md, seção 3.3): uma venda por valor
 * informado, sem produto e sem estoque (área `VENDAS_DIGITAR`). Separada do
 * Balcão: nunca se mistura com produtos. */
export const ROTA_VENDA_DIGITADA = "/conta/venda-digitada";
/** A receber (docs/plans/permissoes-individuais.md, seção 2.5): as vendas que
 * a pessoa pode receber agora (área `VENDAS_RECEBER`), mesmo sem o Balcão e
 * sem a consulta geral. */
export const ROTA_A_RECEBER = "/conta/a-receber";
/** Detalhe de uma venda (dentro de Vendas: o menu destaca Vendas). */
export function rotaDaVenda(id: string): string {
  return `${ROTA_VENDAS}/${encodeURIComponent(id)}`;
}

/** Caixa (etapa 5; docs/plans/permissoes-individuais.md, seção 4, e o layout
 * de docs/plans/pdv-balcao.md, seção 9). "Meu caixa": o próprio caixa de quem
 * opera; "Caixas": abertos e fechados, só o dono. Só aparecem com o controle
 * de caixa ativo (Caixas também com histórico). */
export const ROTA_MEU_CAIXA = "/conta/caixa";
export const ROTA_CAIXAS = "/conta/caixas";

/** Estoque (adicional ESTOQUE; dono e gerente com a concessão). */
export const ROTA_ESTOQUE = "/conta/estoque";
export const ROTA_ESTOQUE_PRODUTOS = `${ROTA_ESTOQUE}/produtos`;
export const ROTA_ESTOQUE_CATEGORIAS = `${ROTA_ESTOQUE}/categorias`;
export const ROTA_ESTOQUE_MOVIMENTACOES = `${ROTA_ESTOQUE}/movimentacoes`;
export const ROTA_ESTOQUE_CONFERENCIA = `${ROTA_ESTOQUE}/conferencia`;

export const ROTA_CONFIGURACOES = "/conta/configuracoes";
export const ROTA_CONFIG_ESTABELECIMENTO = `${ROTA_CONFIGURACOES}/estabelecimento`;
export const ROTA_SERVICOS = `${ROTA_CONFIGURACOES}/servicos`;
export const ROTA_PROFISSIONAIS = `${ROTA_CONFIGURACOES}/profissionais`;
export const ROTA_EQUIPE = `${ROTA_CONFIGURACOES}/equipe`;
export const ROTA_NOTIFICACOES = `${ROTA_CONFIGURACOES}/notificacoes`;
export const ROTA_APARENCIA = `${ROTA_CONFIGURACOES}/aparencia`;
export const ROTA_PERFIL = `${ROTA_CONFIGURACOES}/perfil`;
/** Ativação do controle de caixa (só o dono; só quando a plataforma libera
 * ou o controle já está ativo). */
export const ROTA_CONFIG_CAIXA = `${ROTA_CONFIGURACOES}/caixa`;

/** Uma regra geral de comissão para vários profissionais de uma vez (o dono e
 * quem ele liberou para configurar). */
export const ROTA_COMISSAO_EM_MASSA = `${ROTA_PROFISSIONAIS}/comissao-em-massa`;

/** Regras de comissão de um profissional, por serviço. */
export function rotaComissoesDoProfissional(id: string): string {
  return `${ROTA_PROFISSIONAIS}/${encodeURIComponent(id)}/comissoes`;
}

export function rotaHorariosDoProfissional(id: string): string {
  return `${ROTA_PROFISSIONAIS}/${encodeURIComponent(id)}/horarios`;
}

export function rotaDisponibilidadeDoProfissional(id: string): string {
  return `${ROTA_PROFISSIONAIS}/${encodeURIComponent(id)}/disponibilidade`;
}

/** Quem usa cada seção de Configurações. "estabelecimento": só o dono, com
 * estabelecimento ativo. "pessoal": qualquer pessoa conectada, inclusive o
 * funcionário e o administrador sem estabelecimento. */
export type AlcanceDaSecao = "estabelecimento" | "pessoal";

/** Assunto da seção: é por ele que o índice de Configurações agrupa. */
export type GrupoDaSecao = "estabelecimento" | "financeiro" | "conta";

export const TITULO_DO_GRUPO: Record<GrupoDaSecao, string> = {
  estabelecimento: "Estabelecimento",
  financeiro: "Financeiro",
  conta: "Sua conta",
};

export interface SecaoDeConfiguracoes {
  href: string;
  rotulo: string;
  descricao: string;
  alcance: AlcanceDaSecao;
  grupo: GrupoDaSecao;
  /** Só aparece com esta área da sessão (calculada no servidor). */
  area?: string;
}

/** Seções na ordem da tela, já na ordem dos grupos. Só o que NÃO tem entrada
 * própria no menu do dono: Equipe e acessos saiu daqui quando ganhou a sua
 * (o endereço continua `/conta/configuracoes/equipe`). Recebimentos não tem
 * entrada no menu do dono e fica aqui, além do atalho da Visão geral. */
export const SECOES_CONFIGURACOES: readonly SecaoDeConfiguracoes[] = [
  {
    href: ROTA_CONFIG_ESTABELECIMENTO,
    rotulo: "Estabelecimento",
    descricao: "Plano, uso, agendamento online e primeiros passos.",
    alcance: "estabelecimento",
    grupo: "estabelecimento",
  },
  {
    href: ROTA_NOTIFICACOES,
    rotulo: "Notificações",
    descricao: "Avisos de novas solicitações neste aparelho e som.",
    alcance: "estabelecimento",
    grupo: "estabelecimento",
  },
  {
    href: ROTA_RECEBIMENTOS,
    rotulo: "Recebimentos de atendimentos",
    descricao: "O que foi recebido por atendimento, com registro e estorno. Os de vendas ficam em Vendas.",
    alcance: "estabelecimento",
    grupo: "financeiro",
  },
  {
    href: ROTA_CONFIG_CAIXA,
    rotulo: "Controle de caixa",
    descricao: "Ativa o caixa por pessoa: quem opera caixa e quem deixa de receber.",
    alcance: "estabelecimento",
    grupo: "financeiro",
    area: "CAIXA_CONTROLE",
  },
  {
    href: ROTA_APARENCIA,
    rotulo: "Aparência",
    descricao: "Claro, escuro ou seguir o aparelho.",
    alcance: "pessoal",
    grupo: "conta",
  },
  {
    href: ROTA_PERFIL,
    rotulo: "Perfil e segurança",
    descricao: "Sua identificação, senha e saída do sistema.",
    alcance: "pessoal",
    grupo: "conta",
  },
];

/** Seções que esta pessoa usa: o dono vê todas; os demais, só as pessoais. */
export function secoesDisponiveis(ehDonoComEstabelecimento: boolean, areas: readonly string[] = []): readonly SecaoDeConfiguracoes[] {
  return ehDonoComEstabelecimento
    ? SECOES_CONFIGURACOES.filter((secao) => !secao.area || areas.includes(secao.area))
    : SECOES_CONFIGURACOES.filter((secao) => secao.alcance === "pessoal");
}

export interface GrupoDeConfiguracoes {
  grupo: GrupoDaSecao;
  titulo: string;
  secoes: readonly SecaoDeConfiguracoes[];
}

/** As seções reunidas por assunto, na ordem em que aparecem; grupo sem
 * seção para esta pessoa não aparece. */
export function agruparSecoes(secoes: readonly SecaoDeConfiguracoes[]): GrupoDeConfiguracoes[] {
  const grupos: GrupoDeConfiguracoes[] = [];
  for (const secao of secoes) {
    const existente = grupos.find((g) => g.grupo === secao.grupo);
    if (existente) existente.secoes = [...existente.secoes, secao];
    else grupos.push({ grupo: secao.grupo, titulo: TITULO_DO_GRUPO[secao.grupo], secoes: [secao] });
  }
  return grupos;
}

/** Áreas do menu do dono que moram sob `/conta/configuracoes` (endereços
 * mantidos), mas não são seções de Configurações. */
export const AREAS_SOB_CONFIGURACOES: readonly string[] = [ROTA_SERVICOS, ROTA_PROFISSIONAIS, ROTA_EQUIPE];

/** Páginas sob `/conta/configuracoes` que só o dono com estabelecimento
 * usa. Recebimentos fica de fora: tem endereço próprio e também serve ao
 * gerente com a área concedida. */
const SO_DO_DONO_SOB_CONFIGURACOES: readonly string[] = [ROTA_CONFIG_ESTABELECIMENTO, ROTA_NOTIFICACOES, ROTA_CONFIG_CAIXA];

const dentroDe = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** A página é Serviços, Profissionais ou Equipe e acessos (inclusive
 * subpáginas)? */
export function emAreaSobConfiguracoes(pathname: string): boolean {
  return AREAS_SOB_CONFIGURACOES.some((href) => dentroDe(pathname, href));
}

/** A página é só do dono com estabelecimento: uma seção de Configurações do
 * estabelecimento, Serviços, Profissionais ou Equipe e acessos? */
export function emSecaoDoEstabelecimento(pathname: string): boolean {
  return emAreaSobConfiguracoes(pathname) || SO_DO_DONO_SOB_CONFIGURACOES.some((href) => dentroDe(pathname, href));
}

/** Encaminhamentos temporários (307) dos endereços antigos, no formato do
 * `redirects()` do next.config.ts. A busca da URL é preservada pelo Next. */
export const ENCAMINHAMENTOS_CONTA_ANTIGA = [
  { source: "/conta/solicitacoes", destination: ROTA_SOLICITACOES, permanent: false },
  { source: "/conta/servicos", destination: ROTA_SERVICOS, permanent: false },
  { source: "/conta/profissionais", destination: ROTA_PROFISSIONAIS, permanent: false },
  { source: "/conta/profissionais/:caminho*", destination: `${ROTA_PROFISSIONAIS}/:caminho*`, permanent: false },
  { source: "/conta/equipe", destination: ROTA_EQUIPE, permanent: false },
] as const;
