// Regras puras dos MODELOS DE ACESSO em "Equipe e acessos"
// (docs/plans/modelos-de-acesso.md). Um modelo (Gerente, Profissional,
// Recepcionista) só PREENCHE uma sugestão no formulário: o catálogo continua
// inteiro à vista, o dono marca ou desmarca o que quiser e só vale o que
// estiver marcado ao salvar. Nada é gravado ao escolher um modelo, o modelo
// não é guardado no acesso e não muda o cargo.
//
// - Aplicar um modelo marca só o que ESTE dono pode liberar agora, para ESTE
//   acesso (profissional ligado, adicional, dependência), fechado pelas
//   dependências técnicas; o resto volta em `naoAplicadas`, com o motivo.
// - Personalizado não sugere nada: não mexe nas marcações.
// - Trocar de modelo depois de ajustar as escolhas (ou, na edição, sobre as
//   permissões salvas) pede confirmação, mostrando o que entra, o que sai e
//   os níveis que mudam.
import type { AcaoComAutorizacao, ItemDoCatalogoIndividual, ModeloDeAcesso, PermissaoIndividual } from "./contratos";
import {
  ROTULO_DO_NIVEL,
  ajustarAutorizacoes,
  fecharRemovendo,
  mesmoConjunto,
  motivoDoBloqueio,
  nivelDaAcao,
  ordenarIndividuais,
  type NivelDaAcao,
} from "./permissoes-individuais";

/** A escolha "sem modelo": nenhuma sugestão. */
export const PERSONALIZADO = "PERSONALIZADO";

export const DESCRICAO_PERSONALIZADO = "Sem sugestão: você marca cada permissão.";

/** O que está escolhido no formulário. */
export interface Selecao {
  marcadas: PermissaoIndividual[];
  comAutorizacao: AcaoComAutorizacao[];
}

export const SELECAO_VAZIA: Selecao = { marcadas: [], comAutorizacao: [] };

/** Item sugerido pelo modelo que ficou de fora, com o motivo. */
export interface ItemNaoAplicado {
  rotulo: string;
  motivo: string;
  /** Sugerido como "somente com autorização". */
  comAutorizacao: boolean;
}

export interface ModeloAplicado extends Selecao {
  naoAplicadas: ItemNaoAplicado[];
}

const NAO_EXISTE = "Não aparece neste estabelecimento agora.";

/** A sugestão do modelo para este acesso: só o que pode ser liberado agora,
 * fechado pelas dependências. Nunca acrescenta nada fora do modelo. */
export function aplicarModelo(
  catalogo: readonly ItemDoCatalogoIndividual[],
  modelo: ModeloDeAcesso,
  comProfissional: boolean,
): ModeloAplicado {
  const naoAplicadas: ItemNaoAplicado[] = [];
  const doCatalogo = (p: string) => catalogo.find((c) => c.permission === p);

  const candidatas: PermissaoIndividual[] = [];
  for (const p of ordenarIndividuais(catalogo, modelo.granted)) {
    const item = doCatalogo(p)!;
    const motivo = motivoDoBloqueio(item, comProfissional, catalogo);
    if (motivo) naoAplicadas.push({ rotulo: item.label, motivo, comAutorizacao: false });
    else candidatas.push(p);
  }
  for (const p of modelo.granted.filter((p) => !doCatalogo(p))) {
    naoAplicadas.push({ rotulo: p, motivo: NAO_EXISTE, comAutorizacao: false });
  }
  // Um item cuja dependência ficou de fora também sai (em cadeia).
  const marcadas = fecharRemovendo(catalogo, candidatas);
  for (const p of candidatas.filter((p) => !marcadas.includes(p))) {
    naoAplicadas.push({ rotulo: doCatalogo(p)!.label, motivo: "Depende de uma permissão do modelo que ficou de fora.", comAutorizacao: false });
  }

  const autorizacoes: AcaoComAutorizacao[] = [];
  for (const a of modelo.approval) {
    const item = doCatalogo(a);
    if (!item || !item.approvable) {
      naoAplicadas.push({ rotulo: item?.label ?? a, motivo: NAO_EXISTE, comAutorizacao: true });
      continue;
    }
    const motivo = motivoDoBloqueio(item, comProfissional, catalogo);
    if (motivo) naoAplicadas.push({ rotulo: item.label, motivo, comAutorizacao: true });
    else if (!item.requires.every((r) => marcadas.includes(r))) {
      naoAplicadas.push({ rotulo: item.label, motivo: "Depende de uma permissão do modelo que ficou de fora.", comAutorizacao: true });
    } else autorizacoes.push(a);
  }
  for (const o of modelo.omitted) naoAplicadas.push({ rotulo: o.label, motivo: o.reason, comAutorizacao: false });

  return { marcadas, comAutorizacao: ajustarAutorizacoes(catalogo, marcadas, autorizacoes), naoAplicadas };
}

export function mesmaSelecao(a: Selecao, b: Selecao): boolean {
  return mesmoConjunto(a.marcadas, b.marcadas) && mesmoConjunto(a.comAutorizacao, b.comAutorizacao);
}

/** Trocar pela proposta substituiria escolhas do dono? Não pede confirmação
 * quando nada mudaria, quando não há nada escolhido, ou quando o que está
 * escolhido é exatamente a última sugestão aplicada (sem ajuste). Na edição,
 * `referencia` começa nula: as permissões salvas são escolhas do dono. */
export function precisaConfirmar(atual: Selecao, referencia: Selecao | null, proposta: Selecao): boolean {
  if (mesmaSelecao(atual, proposta)) return false;
  if (!atual.marcadas.length && !atual.comAutorizacao.length) return false;
  return !(referencia && mesmaSelecao(atual, referencia));
}

export interface MudancaDeNivel {
  permissao: PermissaoIndividual;
  rotulo: string;
  de: NivelDaAcao;
  para: NivelDaAcao;
}

export interface DiferencaDeSelecao {
  entram: string[];
  saem: string[];
  niveis: MudancaDeNivel[];
}

/** O que muda de `antes` para `depois`: as permissões comuns que entram e
 * saem e, nas ações com três níveis, a troca de nível. Rótulos na ordem do
 * catálogo. */
export function diferencaDeSelecao(catalogo: readonly ItemDoCatalogoIndividual[], antes: Selecao, depois: Selecao): DiferencaDeSelecao {
  const entram: string[] = [];
  const saem: string[] = [];
  const niveis: MudancaDeNivel[] = [];
  for (const c of catalogo) {
    if (c.approvable) {
      const de = nivelDaAcao(c.permission, antes.marcadas, antes.comAutorizacao);
      const para = nivelDaAcao(c.permission, depois.marcadas, depois.comAutorizacao);
      if (de !== para) niveis.push({ permissao: c.permission, rotulo: c.label, de, para });
      continue;
    }
    const tinha = antes.marcadas.includes(c.permission);
    const tem = depois.marcadas.includes(c.permission);
    if (!tinha && tem) entram.push(c.label);
    if (tinha && !tem) saem.push(c.label);
  }
  return { entram, saem, niveis };
}

/** Uma linha por troca de nível, em linguagem do dono. */
export function textoDaMudanca(m: MudancaDeNivel): string {
  return `${m.rotulo}: de ${ROTULO_DO_NIVEL[m.de].toLowerCase()} para ${ROTULO_DO_NIVEL[m.para].toLowerCase()}`;
}
