// Navegação da área REAL (`/conta`) — regras puras, sem React, para serem
// testadas sem montar componente (não há testing-library neste projeto).
//
// Só rotas reais existentes. Nada aqui aponta para `/painel`, `/master` ou
// `/profissional`, que são a demonstração movida por dados locais. Também
// nada aponta para o portal da plataforma: a operação só mostra funções do
// estabelecimento, inclusive para quem também é proprietário da plataforma
// (o portal tem entrada própria em `/portal`).

import {
  ROTA_AGENDA,
  ROTA_CLIENTES,
  ROTA_COMISSOES,
  ROTA_CONFIGURACOES,
  ROTA_EQUIPE,
  ROTA_ESTOQUE_CATEGORIAS,
  ROTA_ESTOQUE_CONFERENCIA,
  ROTA_ESTOQUE_MOVIMENTACOES,
  ROTA_ESTOQUE_PRODUTOS,
  ROTA_INICIO,
  ROTA_MINHA_AGENDA,
  ROTA_PROFISSIONAIS,
  ROTA_RECEBIMENTOS,
  ROTA_SERVICOS,
  ROTA_SOLICITACOES,
  ROTA_VENDAS,
  ROTA_BALCAO,
  ROTA_VENDA_DIGITADA,
  ROTA_MEU_CAIXA,
  ROTA_CAIXAS,
  ROTA_A_RECEBER,
  emAreaSobConfiguracoes,
} from "./rotas";
import { AREAS_DE_VENDAS, temAlgumaAreaDeVendas, temArea, type AreaDoEstabelecimento, type PerfilDaArea } from "./papel";
import { rotuloDosProfissionais } from "./termos";
import type { TenantContextReal } from "@/lib/api/auth-api";

export interface ItemNavegacaoConta {
  href: string;
  rotulo: string;
}

// Celular e computador mostram os MESMOS itens: no celular, a barra inferior
// rola na horizontal (components/conta/faixa-de-areas.tsx); no computador,
// o menu lateral. Nenhuma área fica só no menu da conta.

const ITEM_CONFIGURACOES: ItemNavegacaoConta = { href: ROTA_CONFIGURACOES, rotulo: "Configurações" };

const ITEM_VISAO_GERAL: ItemNavegacaoConta = { href: ROTA_INICIO, rotulo: "Visão geral" };

/** Vendas (adicional VENDAS): nova venda com o adicional; as próprias
 * operações e a consulta geral também depois da retirada, enquanto houver
 * vendas registradas (o servidor calcula as áreas). */
const ITEM_VENDAS: ItemNavegacaoConta = { href: ROTA_VENDAS, rotulo: "Vendas" };

/** Balcão: a nova venda de produtos, com a área `VENDAS_NOVA`. */
const ITEM_BALCAO: ItemNavegacaoConta = { href: ROTA_BALCAO, rotulo: "Balcão" };
/** Venda digitada: a venda por valor informado, com a área `VENDAS_DIGITAR`
 * (permissão própria, nunca concedida sozinha). Logo depois do Balcão. */
const ITEM_VENDA_DIGITADA: ItemNavegacaoConta = { href: ROTA_VENDA_DIGITADA, rotulo: "Venda digitada" };
const comBalcao = (contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined) => [
  ...(contexto?.areas?.includes("VENDAS_NOVA") ? [ITEM_BALCAO] : []),
  ...(contexto?.areas?.includes("VENDAS_DIGITAR") ? [ITEM_VENDA_DIGITADA] : []),
];

/** A receber: as vendas que a pessoa pode receber agora, com a área
 * `VENDAS_RECEBER`, mesmo sem o Balcão e sem Vendas. Logo depois de Vendas. */
const ITEM_A_RECEBER: ItemNavegacaoConta = { href: ROTA_A_RECEBER, rotulo: "A receber" };
const comAReceber = (contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined) =>
  contexto?.areas?.includes("VENDAS_RECEBER") ? [ITEM_A_RECEBER] : [];

/** Caixa (etapa 5): "Meu caixa" com a área `CAIXA_MEU` (controle ativo e quem
 * pode abrir, ou tem caixa aberto); "Caixas" só para o dono (`CAIXAS_VER`). */
const ITEM_MEU_CAIXA: ItemNavegacaoConta = { href: ROTA_MEU_CAIXA, rotulo: "Meu caixa" };
const ITEM_CAIXAS: ItemNavegacaoConta = { href: ROTA_CAIXAS, rotulo: "Caixas" };

/** Seção Estoque (adicional ESTOQUE): grupo "Estoque" do menu. */
const ITENS_DO_ESTOQUE: readonly ItemNavegacaoConta[] = [
  { href: ROTA_ESTOQUE_PRODUTOS, rotulo: "Produtos" },
  { href: ROTA_ESTOQUE_CATEGORIAS, rotulo: "Categorias" },
  { href: ROTA_ESTOQUE_MOVIMENTACOES, rotulo: "Movimentações" },
  { href: ROTA_ESTOQUE_CONFERENCIA, rotulo: "Conferência de estoque" },
];

/** O que o menu lê do contexto ativo: o papel, as áreas que o servidor
 * liberou e o segmento do estabelecimento (ausente numa API anterior). */
export type ContextoDoMenu = Pick<TenantContextReal, "role" | "areas"> & { tenantCategory?: string };

/**
 * Menu do dono: a visão geral, a agenda (que também reúne as solicitações),
 * quem atende, o que se atende, os clientes, a equipe, as comissões e as
 * configurações.
 *
 * - "Profissionais" usa o termo do segmento do estabelecimento ("Barbeiros"
 *   na barbearia; ver termos.ts). O endereço é o mesmo.
 * - "Comissões" só entra quando o servidor lista a área `COMISSOES_VER`, que
 *   ele só dá com o recurso no plano e sem restrição ao dono. Sem a lista de
 *   áreas (API anterior), não entra: a tela não presume o plano.
 * - O Estoque (Produtos, Categorias, Movimentações e Conferência) segue a
 *   mesma regra, com a área `ESTOQUE_VER` (adicional contratado).
 * - No menu (lateral no computador, barra no celular) os mesmos itens aparecem em grupos por assunto
 *   (`gruposDaNavegacao`), em todos os temas.
 */
export function itensDoDono(contexto?: ContextoDoMenu | null): ItemNavegacaoConta[] {
  const itens: ItemNavegacaoConta[] = [
    ITEM_VISAO_GERAL,
    { href: ROTA_AGENDA, rotulo: "Agenda" },
    { href: ROTA_PROFISSIONAIS, rotulo: rotuloDosProfissionais(contexto?.tenantCategory) },
    { href: ROTA_SERVICOS, rotulo: "Serviços" },
    { href: ROTA_CLIENTES, rotulo: "Clientes" },
    // Sem a lista de áreas (API anterior), não entra: a tela não presume o adicional.
    ...comBalcao(contexto),
    ...(contexto?.areas?.some((area) => (AREAS_DE_VENDAS as readonly string[]).includes(area)) ? [ITEM_VENDAS] : []),
    ...comAReceber(contexto),
    ...(contexto?.areas?.includes("CAIXA_MEU") ? [ITEM_MEU_CAIXA] : []),
    ...(contexto?.areas?.includes("CAIXAS_VER") ? [ITEM_CAIXAS] : []),
    { href: ROTA_EQUIPE, rotulo: "Equipe e acessos" },
  ];
  if (contexto?.areas?.includes("COMISSOES_VER")) {
    itens.push({ href: ROTA_COMISSOES, rotulo: "Comissões" });
  }
  if (contexto?.areas?.includes("ESTOQUE_VER")) itens.push(...ITENS_DO_ESTOQUE);
  return [...itens, ITEM_CONFIGURACOES];
}

/** Menu do funcionário: a própria agenda e as configurações pessoais. */
export const ITENS_NAVEGACAO_FUNCIONARIO: readonly ItemNavegacaoConta[] = [
  { href: ROTA_MINHA_AGENDA, rotulo: "Minha agenda" },
  ITEM_CONFIGURACOES,
];

/** Menu do gerente: só as áreas concedidas, na ordem do dia a dia. A agenda
 * do estabelecimento já traz a aba Solicitações; sem ela, Solicitações vira o
 * item próprio. Configurações sempre por último. */
export function itensDoGerente(contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined): ItemNavegacaoConta[] {
  const tem = (area: AreaDoEstabelecimento) => temArea(contexto, area);
  // A Visão geral é permissão própria: nenhuma outra área a traz.
  const itens: ItemNavegacaoConta[] = tem("VISAO_GERAL") ? [ITEM_VISAO_GERAL] : [];
  if (tem("AGENDA_VER")) itens.push({ href: ROTA_AGENDA, rotulo: "Agenda" });
  else if (tem("SOLICITACOES_VER")) itens.push({ href: ROTA_SOLICITACOES, rotulo: "Solicitações" });
  if (tem("AGENDA_PROPRIA_VER")) itens.push({ href: ROTA_MINHA_AGENDA, rotulo: "Minha agenda" });
  if (tem("CLIENTES_VER")) itens.push({ href: ROTA_CLIENTES, rotulo: "Clientes" });
  itens.push(...comBalcao(contexto));
  if (temAlgumaAreaDeVendas(contexto)) itens.push(ITEM_VENDAS);
  itens.push(...comAReceber(contexto));
  if (contexto?.areas?.includes("CAIXA_MEU")) itens.push(ITEM_MEU_CAIXA);
  if (tem("RECEBIMENTOS_VER")) itens.push({ href: ROTA_RECEBIMENTOS, rotulo: "Recebimentos de atendimentos" });
  if (tem("SERVICOS_VER")) itens.push({ href: ROTA_SERVICOS, rotulo: "Serviços" });
  if (tem("PROFISSIONAIS_VER")) itens.push({ href: ROTA_PROFISSIONAIS, rotulo: "Profissionais" });
  if (tem("COMISSOES_VER")) itens.push({ href: ROTA_COMISSOES, rotulo: "Comissões" });
  // O estoque vem depois das áreas do dia a dia.
  if (tem("ESTOQUE_VER")) itens.push(...ITENS_DO_ESTOQUE);
  return [...itens, ITEM_CONFIGURACOES];
}

/**
 * Itens do menu para esta sessão. Só operação do estabelecimento ativo.
 *
 * - Dono com estabelecimento ativo: ver `itensDoDono`.
 * - Funcionário: "Minha agenda" e "Configurações".
 * - Gerente: as áreas concedidas pelo dono (ver `itensDoGerente`).
 * - Recepcionista: o Balcão, "Vendas" e "A receber" (cada um com a área
 *   concedida) e "Configurações".
 * - Sem área: só "Configurações".
 * - Sem estabelecimento (ou com o acesso vencido): sem menu.
 */
export function itensDaNavegacao({
  comEstabelecimento,
  perfil = "dono",
  contexto,
}: {
  comEstabelecimento: boolean;
  /** Perfil no estabelecimento ativo (ver papel.ts). */
  perfil?: PerfilDaArea;
  /** Contexto ativo, com as áreas que o servidor liberou (gerente). */
  contexto?: ContextoDoMenu | null;
}): readonly ItemNavegacaoConta[] {
  if (!comEstabelecimento) return [];
  if (perfil === "gerente") return itensDoGerente(contexto);
  if (perfil === "funcionario") return ITENS_NAVEGACAO_FUNCIONARIO;
  if (perfil === "recepcionista") return [...comBalcao(contexto), ...(temAlgumaAreaDeVendas(contexto) ? [ITEM_VENDAS] : []), ...comAReceber(contexto), ITEM_CONFIGURACOES];
  if (perfil === "sem-area") return [ITEM_CONFIGURACOES];
  return itensDoDono(contexto);
}

export interface GrupoNavegacaoConta {
  /** `null`: item de entrada (Visão geral), sem título. */
  titulo: string | null;
  itens: ItemNavegacaoConta[];
}

/** Grupos do menu lateral (dono e gerente), na ordem em que aparecem; dentro de cada
 * grupo, a ordem dos endereços abaixo. Endereço fora da lista fica no grupo
 * de entrada, sem título. */
const GRUPOS: readonly { titulo: string; hrefs: readonly string[] }[] = [
  { titulo: "Atendimento", hrefs: [ROTA_AGENDA, ROTA_SOLICITACOES, ROTA_MINHA_AGENDA, ROTA_CLIENTES] },
  // PDV (docs/plans/pdv-balcao.md, seção 9), na ordem do protótipo: o próprio
  // caixa, o Balcão, a venda digitada, Vendas (histórico e recebimentos),
  // A receber e, para o dono, os caixas da equipe.
  { titulo: "PDV", hrefs: [ROTA_MEU_CAIXA, ROTA_BALCAO, ROTA_VENDA_DIGITADA, ROTA_VENDAS, ROTA_A_RECEBER, ROTA_CAIXAS] },
  { titulo: "Gestão do negócio", hrefs: [ROTA_PROFISSIONAIS, ROTA_SERVICOS, ROTA_COMISSOES, ROTA_RECEBIMENTOS] },
  { titulo: "Estoque", hrefs: ITENS_DO_ESTOQUE.map((i) => i.href) },
  { titulo: "Administração", hrefs: [ROTA_EQUIPE, ROTA_CONFIGURACOES] },
];

/**
 * Organiza os itens JÁ liberados (`itensDaNavegacao`) em grupos por assunto,
 * iguais em todos os temas. Não acrescenta nem tira item: permissões,
 * áreas do plano e termos do segmento continuam vindo da lista recebida.
 * Grupo sem item não aparece.
 */
export function gruposDaNavegacao(itens: readonly ItemNavegacaoConta[]): GrupoNavegacaoConta[] {
  const agrupados = new Set(GRUPOS.flatMap((g) => g.hrefs));
  const grupos: GrupoNavegacaoConta[] = [{ titulo: null, itens: itens.filter((i) => !agrupados.has(i.href)) }];
  for (const { titulo, hrefs } of GRUPOS) {
    grupos.push({
      titulo,
      itens: hrefs.flatMap((href) => itens.filter((i) => i.href === href)),
    });
  }
  return grupos.filter((g) => g.itens.length > 0);
}

/**
 * O item corresponde à página atual? Vale também para as subpáginas
 * (`/conta/agendamentos/solicitacoes` continua em "Agenda";
 * `/conta/configuracoes/profissionais/{id}/horarios`, em "Profissionais").
 * Serviços, Profissionais e Equipe e acessos moram sob
 * `/conta/configuracoes`, mas são áreas próprias: nelas, Configurações não
 * fica ativa.
 *
 * Com `perfil` "dono", Recebimentos conta como parte de Configurações: é
 * por lá que o dono chega (grupo Financeiro), e ele não tem item próprio. O
 * gerente tem o item Recebimentos e nada muda para ele.
 */
export function itemAtivo(pathname: string | null, href: string, perfil?: PerfilDaArea): boolean {
  if (!pathname) return false;
  const atual = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (href === "/conta") return atual === "/conta";
  if (href === ROTA_CONFIGURACOES && emAreaSobConfiguracoes(atual)) return false;
  if (href === ROTA_CONFIGURACOES && perfil === "dono" && dentroDe(atual, ROTA_RECEBIMENTOS)) return true;
  return dentroDe(atual, href);
}

const dentroDe = (atual: string, base: string) => atual === base || atual.startsWith(`${base}/`);

type Retorno = { href: string; rotulo: string };
type ContextoDoRetorno = Pick<TenantContextReal, "role" | "areas"> | null | undefined;

/** Sem a Visão geral, o mesmo endereço encaminha ao começo da pessoa. */
const retornoAoInicio = (comVisaoGeral: boolean): Retorno => ({
  href: ROTA_INICIO,
  rotulo: comVisaoGeral ? "Voltar à Visão geral" : "Voltar ao Início",
});

/** Retorno da página de Recebimentos. O dono chega por Configurações e volta
 * para lá. */
export function retornoDeRecebimentos(perfil: PerfilDaArea, contexto?: ContextoDoRetorno): Retorno {
  if (perfil === "dono") return { href: ROTA_CONFIGURACOES, rotulo: "Voltar para Configurações" };
  return retornoAoInicio(temArea(contexto, "VISAO_GERAL"));
}

/** Retorno da página de Comissões. */
export function retornoDeComissoes(perfil: PerfilDaArea, contexto?: ContextoDoRetorno): Retorno {
  return retornoAoInicio(perfil === "dono" || temArea(contexto, "VISAO_GERAL"));
}

/** Nome acessível do sino do cabeçalho. Sem lista carregada (`null`), não
 * afirma número nenhum. */
export function rotuloDoSino(pendentes: number | null): string {
  if (pendentes === null) return "Notificações";
  if (pendentes === 0) return "Notificações: nenhuma solicitação pendente";
  if (pendentes === 1) return "Notificações: 1 solicitação pendente";
  return `Notificações: ${pendentes} solicitações pendentes`;
}
