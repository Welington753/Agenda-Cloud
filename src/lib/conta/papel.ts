// O que a área real oferece a cada papel no estabelecimento ATIVO. Só
// apresentação e navegação: quem autoriza é o servidor, em toda requisição
// (uma rota do dono responde 403 ao funcionário mesmo que a tela seja aberta
// pelo endereço). Esconder o que a pessoa não usa evita leituras que só
// voltariam recusadas.
//
// - DONO: a operação inteira do estabelecimento e todas as Configurações.
// - PROFISSIONAL (funcionário): só a própria agenda e as configurações
//   pessoais (Aparência, Perfil e segurança).
// - GERENTE: só as áreas que o dono concedeu (`areas` do contexto, calculadas
//   no servidor pelas mesmas políticas das rotas), a própria agenda se tiver
//   profissional ligado, e as configurações pessoais. A Visão geral, só com a
//   permissão individual própria. Nunca as configurações do estabelecimento ou
//   a equipe.
// - RECEPCIONISTA: só as vendas que o dono concedeu (registrar, receber as
//   próprias vendas, alterar o preço numa venda nova) e as configurações
//   pessoais. Sem concessão, só as configurações pessoais.
// - Sem estabelecimento: só as configurações pessoais.
import type { PapelEstabelecimentoReal, TenantContextReal } from "@/lib/api/auth-api";
import {
  ROTA_AGENDA,
  ROTA_CLIENTES,
  ROTA_COMISSOES,
  ROTA_CONFIGURACOES,
  ROTA_ESTOQUE,
  ROTA_INICIO,
  ROTA_MINHA_AGENDA,
  ROTA_PROFISSIONAIS,
  ROTA_RECEBIMENTOS,
  ROTA_SELECIONAR_ESTABELECIMENTO,
  ROTA_SERVICOS,
  ROTA_SOLICITACOES,
  ROTA_VENDAS,
  ROTA_BALCAO,
  ROTA_VENDA_DIGITADA,
  ROTA_MEU_CAIXA,
  ROTA_A_RECEBER,
  emSecaoDoEstabelecimento,
} from "./rotas";

export { ROTA_EQUIPE, ROTA_MINHA_AGENDA } from "./rotas";
/** Mantido pelo nome antigo: o Início continua no mesmo endereço. */
export const ROTA_VISAO_GERAL = ROTA_INICIO;

export type PerfilDaArea = "dono" | "gerente" | "funcionario" | "recepcionista" | "sem-area";

/** Chaves de `TenantContext.areas` (backend/src/accounts/tenant-effective-access.ts). */
export type AreaDoEstabelecimento =
  | "AGENDA_VER"
  | "AGENDA_CRIAR"
  | "AGENDA_REMARCAR"
  | "AGENDA_CANCELAR"
  | "AGENDA_ANDAMENTO"
  | "DISPONIBILIDADE"
  | "SOLICITACOES_VER"
  | "SOLICITACOES_TRATAR"
  | "RECEBIMENTOS_VER"
  | "RECEBIMENTOS_REGISTRAR"
  | "RECEBIMENTOS_ESTORNAR"
  | "COMISSOES_VER"
  | "COMISSOES_CONFIGURAR"
  // Abrir a Visão geral; o servidor decide o que vem nela.
  | "VISAO_GERAL"
  | "CLIENTES_VER"
  | "CLIENTES_GERENCIAR"
  | "SERVICOS_VER"
  | "SERVICOS_GERENCIAR"
  | "PROFISSIONAIS_VER"
  | "PROFISSIONAIS_GERENCIAR"
  | "AGENDAMENTO_ONLINE"
  | "EQUIPE"
  | "AGENDA_PROPRIA_VER"
  | "AGENDA_PROPRIA_INICIAR"
  | "AGENDA_PROPRIA_CONCLUIR"
  | "AGENDA_PROPRIA_FALTA"
  | "AGENDA_PROPRIA_COMISSOES"
  | "ESTOQUE_VER"
  | "ESTOQUE_GERENCIAR"
  | "ESTOQUE_PRODUTOS"
  | "ESTOQUE_MOVIMENTAR"
  | "ESTOQUE_ESTORNAR"
  | "ESTOQUE_CONFERIR"
  | "VENDAS_NOVA"
  // Venda digitada (permissão individual própria; backend/src/sales/sales-access.ts, canTypeSales).
  | "VENDAS_DIGITAR"
  | "VENDAS_ALTERAR_PRECO"
  | "VENDAS_HISTORICO"
  | "VENDAS_VER_TODAS"
  | "VENDAS_RECEBER"
  | "VENDAS_RECEBER_OUTRAS"
  | "VENDAS_CANCELAR"
  | "VENDAS_ESTORNAR_RECEBIMENTO"
  // Ações em "somente com autorização" (etapa 4): a tela pede a autorização
  // de outra pessoa em vez do botão direto.
  | "VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO"
  | "VENDAS_CANCELAR_COM_AUTORIZACAO"
  | "VENDAS_ESTORNAR_RECEBIMENTO_COM_AUTORIZACAO"
  | "RECEBIMENTOS_ESTORNAR_COM_AUTORIZACAO"
  // Caixa (etapa 5; backend/src/cash/cash-areas.ts). Só com o controle de
  // caixa ativo no estabelecimento, exceto Caixas (histórico, só o dono) e a
  // tela de ativação (só o dono, quando a plataforma libera).
  | "CAIXA_ATIVO"
  | "CAIXA_MEU"
  | "CAIXA_FECHAR"
  | "CAIXA_ENTRADA"
  | "CAIXA_SANGRIA"
  | "CAIXA_SANGRIA_COM_AUTORIZACAO"
  | "CAIXAS_VER"
  | "CAIXA_CONTROLE";

/** Áreas que abrem `/conta/vendas`: a nova venda (com o adicional) ou a
 * manutenção das vendas já registradas (mesmo depois de retirado). */
export const AREAS_DE_VENDAS: readonly AreaDoEstabelecimento[] = ["VENDAS_NOVA", "VENDAS_HISTORICO", "VENDAS_VER_TODAS"];

export function perfilDoPapel(papel: PapelEstabelecimentoReal | null | undefined): PerfilDaArea {
  if (papel === "DONO") return "dono";
  if (papel === "GERENTE") return "gerente";
  if (papel === "PROFISSIONAL") return "funcionario";
  if (papel === "RECEPCIONISTA") return "recepcionista";
  return "sem-area";
}

/** O contexto opera esta área? Sem a lista (API anterior), o que o papel
 * sempre teve: o dono, tudo; o funcionário, a própria agenda; o resto, nada. */
export function temArea(
  contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined,
  area: AreaDoEstabelecimento,
): boolean {
  if (!contexto) return false;
  if (contexto.areas) return contexto.areas.includes(area);
  if (contexto.role === "DONO") return !area.startsWith("AGENDA_PROPRIA_");
  if (contexto.role === "PROFISSIONAL") return area === "AGENDA_PROPRIA_VER";
  return false;
}

/** Páginas do gerente e as áreas que abrem cada uma (basta uma), na ordem
 * de preferência para onde ele começa. */
const PAGINAS_DO_GERENTE: readonly { href: string; areas: readonly AreaDoEstabelecimento[] }[] = [
  { href: ROTA_SOLICITACOES, areas: ["SOLICITACOES_VER"] },
  { href: ROTA_AGENDA, areas: ["AGENDA_VER"] },
  { href: ROTA_MINHA_AGENDA, areas: ["AGENDA_PROPRIA_VER"] },
  { href: ROTA_CLIENTES, areas: ["CLIENTES_VER"] },
  // O Balcão (nova venda) e Vendas (as próprias operações ou a consulta
  // geral; a página mostra só as abas das áreas concedidas).
  { href: ROTA_BALCAO, areas: ["VENDAS_NOVA"] },
  { href: ROTA_VENDA_DIGITADA, areas: ["VENDAS_DIGITAR"] },
  { href: ROTA_VENDAS, areas: AREAS_DE_VENDAS },
  { href: ROTA_A_RECEBER, areas: ["VENDAS_RECEBER"] },
  // O próprio caixa (etapa 5). Caixas é só do dono: o gerente que abre o
  // endereço vai para o começo dele.
  { href: ROTA_MEU_CAIXA, areas: ["CAIXA_MEU"] },
  { href: ROTA_RECEBIMENTOS, areas: ["RECEBIMENTOS_VER"] },
  { href: ROTA_SERVICOS, areas: ["SERVICOS_VER"] },
  { href: ROTA_PROFISSIONAIS, areas: ["PROFISSIONAIS_VER"] },
  // As comissões de todos (permissão individual). As próprias ficam em Minha
  // agenda; as regras, em Profissionais, com `COMISSOES_CONFIGURAR`.
  { href: ROTA_COMISSOES, areas: ["COMISSOES_VER"] },
  // Todo o estoque (produtos, categorias, movimentações e conferência) com a
  // mesma área: a página esconde cada operação sem a área dela
  // (src/lib/estoque/operacoes.ts).
  { href: ROTA_ESTOQUE, areas: ["ESTOQUE_VER"] },
  { href: ROTA_INICIO, areas: ["VISAO_GERAL"] },
];
const ORDEM_DE_INICIO_DO_GERENTE = [
  ROTA_AGENDA,
  ROTA_SOLICITACOES,
  ROTA_MINHA_AGENDA,
  ROTA_CLIENTES,
  ROTA_BALCAO,
  ROTA_VENDA_DIGITADA,
  ROTA_VENDAS,
  ROTA_A_RECEBER,
  ROTA_MEU_CAIXA,
  ROTA_RECEBIMENTOS,
  ROTA_SERVICOS,
  ROTA_PROFISSIONAIS,
  ROTA_COMISSOES,
  ROTA_ESTOQUE,
  // Por último: receber a Visão geral não muda onde a pessoa já começava.
  ROTA_INICIO,
];

/** A sessão abre alguma aba de `/conta/vendas`. */
export function temAlgumaAreaDeVendas(contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined): boolean {
  return AREAS_DE_VENDAS.some((area) => temArea(contexto, area));
}

/** O detalhe de UMA venda (`/conta/vendas/[id]`) também abre para quem só
 * recebe: o servidor devolve o detalhe limitado do que está no alcance dela e
 * 404 no resto. A lista de Vendas continua fechada. */
function abreDetalheDeVenda(caminho: string, contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined): boolean {
  return caminho !== ROTA_VENDAS && dentro(caminho, ROTA_VENDAS) && temArea(contexto, "VENDAS_RECEBER");
}

/** Onde cada perfil começa (depois de entrar ou trocar de estabelecimento).
 * Quem administra a plataforma sem estabelecimento é levado à administração
 * pela própria página `/conta`, que sabe do acesso confirmado. */
export function inicioDoPerfil(
  perfil: PerfilDaArea,
  contexto?: Pick<TenantContextReal, "role" | "areas"> | null,
): string {
  if (perfil === "dono") return ROTA_INICIO;
  if (perfil === "funcionario") return ROTA_MINHA_AGENDA;
  if (perfil === "gerente") {
    for (const href of ORDEM_DE_INICIO_DO_GERENTE) {
      const pagina = PAGINAS_DO_GERENTE.find((p) => p.href === href)!;
      if (pagina.areas.some((area) => temArea(contexto, area))) return href;
    }
  }
  if (perfil === "recepcionista" && temArea(contexto, "VENDAS_NOVA")) return ROTA_BALCAO;
  if (perfil === "recepcionista" && temAlgumaAreaDeVendas(contexto)) return ROTA_VENDAS;
  if (perfil === "recepcionista" && temArea(contexto, "VENDAS_RECEBER")) return ROTA_A_RECEBER;
  return ROTA_CONFIGURACOES;
}

const dentro = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Páginas que não dependem do estabelecimento ativo operar: a escolha de
 * estabelecimento e as configurações pessoais. Continuam abertas com o acesso vencido. */
export function paginaForaDoEstabelecimento(pathname: string | null): boolean {
  if (!pathname) return false;
  const caminho = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return caminho !== "/conta" && paginaComum(caminho);
}

/** Páginas de `/conta` que valem para qualquer perfil: a entrada `/conta`
 * (que só encaminha), a escolha de estabelecimento e as configurações
 * pessoais. */
function paginaComum(pathname: string): boolean {
  if (pathname === "/conta" || pathname === ROTA_SELECIONAR_ESTABELECIMENTO) return true;
  return dentro(pathname, ROTA_CONFIGURACOES) && !emSecaoDoEstabelecimento(pathname);
}

/**
 * Para onde levar quem abriu uma página que não é do seu perfil (`null`:
 * pode ficar). O funcionário que abre a agenda geral pelo endereço vai para a
 * dele, e uma configuração do estabelecimento leva às Configurações dele; o
 * dono que abre a agenda de funcionário vai para a geral; o gerente que abre
 * uma área não concedida vai para o começo dele.
 */
export function redirecionamentoDoPerfil(
  perfil: PerfilDaArea,
  pathname: string | null,
  contexto?: Pick<TenantContextReal, "role" | "areas"> | null,
): string | null {
  if (!pathname) return null;
  const caminho = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (!caminho.startsWith("/conta") || paginaComum(caminho)) return null;
  if (perfil === "dono") return dentro(caminho, ROTA_MINHA_AGENDA) ? ROTA_AGENDA : null;
  if ((perfil === "gerente" || perfil === "recepcionista") && abreDetalheDeVenda(caminho, contexto)) return null;
  if (perfil === "gerente") {
    // A página mais específica decide (Solicitações mora dentro da Agenda).
    const pagina = [...PAGINAS_DO_GERENTE]
      .sort((a, b) => b.href.length - a.href.length)
      .find((p) => dentro(caminho, p.href));
    if (pagina && pagina.areas.some((area) => temArea(contexto, area))) return null;
    const inicio = inicioDoPerfil("gerente", contexto);
    return inicio === caminho ? null : inicio;
  }
  if (perfil === "recepcionista") {
    // Só o Balcão, a venda digitada, Vendas e A receber (com a área de cada
    // um) e as configurações pessoais.
    if (dentro(caminho, ROTA_BALCAO) && temArea(contexto, "VENDAS_NOVA")) return null;
    if (dentro(caminho, ROTA_VENDA_DIGITADA) && temArea(contexto, "VENDAS_DIGITAR")) return null;
    if (dentro(caminho, ROTA_VENDAS) && temAlgumaAreaDeVendas(contexto)) return null;
    if (dentro(caminho, ROTA_A_RECEBER) && temArea(contexto, "VENDAS_RECEBER")) return null;
    const inicio = inicioDoPerfil("recepcionista", contexto);
    return inicio === caminho ? null : inicio;
  }
  if (emSecaoDoEstabelecimento(caminho)) return ROTA_CONFIGURACOES;
  if (perfil === "funcionario") return dentro(caminho, ROTA_MINHA_AGENDA) ? null : ROTA_MINHA_AGENDA;
  return ROTA_CONFIGURACOES;
}
