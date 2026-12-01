// Regras puras da escolha de PERMISSÕES INDIVIDUAIS em "Equipe e acessos"
// (docs/plans/permissoes-individuais.md, etapa 3, bloco 3), para o dono ver e
// confirmar exatamente o que concede. O catálogo, o que este dono pode
// conceder e as dependências vêm do servidor, que confere tudo de novo
// (backend/src/team/individual-team-access.ts) e recusa um conjunto que não
// feche. A tela só ajuda a montar o conjunto.
//
// - Marcar um item traz junto as dependências técnicas dele; desmarcar tira
//   junto o que dependia dele.
// - "Liberar todas as disponíveis" marca só o que o servidor diz que este dono
//   pode conceder agora (com o adicional contratado) e, sem profissional
//   ligado, deixa de fora a própria agenda. O dono pode desmarcar depois.
// - Sugestões de conveniência ("costuma vir junto") só aparecem como aviso;
//   nunca são marcadas sozinhas.
// - O cargo não entra aqui: é só texto e não concede nada.
import type { ItemDoCatalogoIndividual, MotivoIndisponivel, PermissaoIndividual } from "./contratos";

/** Ordem do catálogo do servidor. */
export function ordenarIndividuais(
  catalogo: readonly ItemDoCatalogoIndividual[],
  lista: Iterable<PermissaoIndividual>,
): PermissaoIndividual[] {
  const tem = new Set(lista);
  return catalogo.map((c) => c.permission).filter((p) => tem.has(p));
}

/** Itens que valem para este acesso (sem profissional, nada da própria agenda). */
export function aplicaveis(catalogo: readonly ItemDoCatalogoIndividual[], comProfissional: boolean): ItemDoCatalogoIndividual[] {
  return catalogo.filter((c) => comProfissional || !c.needsProfessional);
}

/** Tira o que não vale sem profissional ligado e, em cadeia, o que dependia. */
export function ajustarAoProfissional(
  catalogo: readonly ItemDoCatalogoIndividual[],
  marcadas: readonly PermissaoIndividual[],
  comProfissional: boolean,
): PermissaoIndividual[] {
  const validos = new Set(aplicaveis(catalogo, comProfissional).map((c) => c.permission));
  return fecharRemovendo(catalogo, marcadas.filter((p) => validos.has(p)));
}

/** Remove, em cadeia, o que perdeu alguma dependência. */
function fecharRemovendo(catalogo: readonly ItemDoCatalogoIndividual[], lista: readonly PermissaoIndividual[]): PermissaoIndividual[] {
  const conjunto = new Set(lista);
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const c of catalogo) {
      if (conjunto.has(c.permission) && c.requires.some((r) => !conjunto.has(r))) {
        conjunto.delete(c.permission);
        mudou = true;
      }
    }
  }
  return ordenarIndividuais(catalogo, conjunto);
}

/** Marca (com as dependências) ou desmarca (com o que dependia) um item. */
export function alternarIndividual(
  catalogo: readonly ItemDoCatalogoIndividual[],
  marcadas: readonly PermissaoIndividual[],
  permissao: PermissaoIndividual,
  marcar: boolean,
): PermissaoIndividual[] {
  if (marcar) {
    const item = catalogo.find((c) => c.permission === permissao);
    return ordenarIndividuais(catalogo, [...marcadas, permissao, ...(item?.requires ?? [])]);
  }
  return fecharRemovendo(
    catalogo,
    marcadas.filter((p) => p !== permissao),
  );
}

/** "Liberar todas as disponíveis": tudo o que este dono pode conceder agora e
 * que vale para este acesso, sem nada cuja dependência ele não possa dar.
 * O que já estava marcado e continua aplicável fica (retirar é escolha). */
export function liberarTodas(
  catalogo: readonly ItemDoCatalogoIndividual[],
  marcadas: readonly PermissaoIndividual[],
  comProfissional: boolean,
): PermissaoIndividual[] {
  const disponiveis = aplicaveis(catalogo, comProfissional)
    .filter((c) => c.grantable)
    .map((c) => c.permission);
  return fecharRemovendo(catalogo, [...ajustarAoProfissional(catalogo, marcadas, comProfissional), ...disponiveis]);
}

/** Quem, entre os marcados, exige este item (por que ele não sai sozinho). */
export function exigidaPorIndividual(
  catalogo: readonly ItemDoCatalogoIndividual[],
  marcadas: readonly PermissaoIndividual[],
  permissao: PermissaoIndividual,
): ItemDoCatalogoIndividual[] {
  return catalogo.filter((c) => marcadas.includes(c.permission) && c.requires.includes(permissao));
}

/** O que muda em relação ao acesso anterior. */
export function diferencas(
  catalogo: readonly ItemDoCatalogoIndividual[],
  antes: readonly PermissaoIndividual[],
  depois: readonly PermissaoIndividual[],
): { entram: PermissaoIndividual[]; saem: PermissaoIndividual[] } {
  return {
    entram: ordenarIndividuais(
      catalogo,
      depois.filter((p) => !antes.includes(p)),
    ),
    saem: ordenarIndividuais(
      catalogo,
      antes.filter((p) => !depois.includes(p)),
    ),
  };
}

/** Linhas do resumo, por área, na ordem da tela. */
export function resumoIndividual(catalogo: readonly ItemDoCatalogoIndividual[], marcadas: readonly PermissaoIndividual[]): string[] {
  const linhas: string[] = [];
  for (const grupo of gruposDoCatalogo(catalogo)) {
    const itens = grupo.itens.filter((c) => marcadas.includes(c.permission)).map((c) => c.label.toLowerCase());
    if (itens.length) linhas.push(`${grupo.rotulo}: ${itens.join("; ")}`);
  }
  return linhas;
}

/** Rótulos de uma lista, na ordem do catálogo. */
export function rotulosDe(catalogo: readonly ItemDoCatalogoIndividual[], lista: readonly PermissaoIndividual[]): string[] {
  return ordenarIndividuais(catalogo, lista).map((p) => catalogo.find((c) => c.permission === p)?.label ?? p);
}

/** Catálogo agrupado por área, na ordem do servidor. */
export function gruposDoCatalogo(
  catalogo: readonly ItemDoCatalogoIndividual[],
): { area: string; rotulo: string; itens: ItemDoCatalogoIndividual[] }[] {
  const grupos: { area: string; rotulo: string; itens: ItemDoCatalogoIndividual[] }[] = [];
  for (const c of catalogo) {
    const grupo = grupos.find((g) => g.area === c.area);
    if (grupo) grupo.itens.push(c);
    else grupos.push({ area: c.area, rotulo: c.areaLabel, itens: [c] });
  }
  return grupos;
}

const semAcento = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Busca na matriz: pelo rótulo, pela explicação ou pelo nome da área, sem
 * diferenciar acento nem maiúsculas. Busca vazia mostra tudo. */
export function filtrarCatalogo(catalogo: readonly ItemDoCatalogoIndividual[], busca: string): ItemDoCatalogoIndividual[] {
  const termo = semAcento(busca.trim());
  if (!termo) return [...catalogo];
  return catalogo.filter((c) => [c.label, c.areaLabel].some((t) => semAcento(t).includes(termo)));
}

/** Sugestões de conveniência ainda não marcadas ("costuma vir junto"). */
export function sugestoesPendentes(
  catalogo: readonly ItemDoCatalogoIndividual[],
  marcadas: readonly PermissaoIndividual[],
): { item: ItemDoCatalogoIndividual; sugeridas: ItemDoCatalogoIndividual[] }[] {
  return catalogo
    .filter((c) => marcadas.includes(c.permission) && c.suggests.some((s) => !marcadas.includes(s)))
    .map((c) => ({
      item: c,
      sugeridas: c.suggests
        .filter((s) => !marcadas.includes(s))
        .map((s) => catalogo.find((x) => x.permission === s))
        .filter((x): x is ItemDoCatalogoIndividual => !!x),
    }));
}

const TEXTO_DO_MOTIVO: Record<MotivoIndisponivel, string> = {
  ADICIONAL: "Depende de um adicional ou recurso que o estabelecimento não contratou.",
  DONO_SEM_PERMISSAO: "Você não pode liberar o que você mesmo não pode fazer.",
};

/** Por que o item está bloqueado para marcar agora (`null`: pode marcar). */
export function motivoDoBloqueio(item: ItemDoCatalogoIndividual, comProfissional: boolean): string | null {
  if (item.needsProfessional && !comProfissional) return "Exige um profissional da Agenda ligado a este acesso.";
  if (!item.grantable && item.unavailableReason) return TEXTO_DO_MOTIVO[item.unavailableReason];
  if (!item.grantable) return TEXTO_DO_MOTIVO.DONO_SEM_PERMISSAO;
  return null;
}

/** Cargo sugerido para um acesso do modelo anterior: o nome do perfil antigo.
 * Só preenche o campo; o dono decide e nada é concedido pelo cargo. */
export function cargoSugerido(role: string, termoDoProfissional = "Profissional"): string {
  if (role === "GERENTE") return "Gerente";
  if (role === "RECEPCIONISTA") return "Recepcionista";
  if (role === "PROFISSIONAL") return termoDoProfissional;
  return "";
}

/** Cargo como a API recebe: até 40 caracteres, vazio vira "sem cargo". */
export const CARGO_MAXIMO = 40;
export function cargoParaEnvio(cargo: string): string | null {
  const t = cargo.trim();
  return t ? t.slice(0, CARGO_MAXIMO) : null;
}

export function mesmoConjunto(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}

/** Resposta da criação de um acesso individual (sem senha: a escolhida pelo
 * dono nunca volta). `created: false`: o mesmo formulário já tinha criado. */
export interface AcessoIndividualCriado {
  created: boolean;
  membershipId: string;
  userId: string;
  username: string;
}

export function ehAcessoIndividualCriado(v: unknown): v is AcessoIndividualCriado {
  if (typeof v !== "object" || v === null) return false;
  const a = v as Record<string, unknown>;
  return (
    typeof a.created === "boolean" &&
    typeof a.membershipId === "string" &&
    typeof a.userId === "string" &&
    typeof a.username === "string" &&
    !("password" in a) &&
    !("temporaryPassword" in a)
  );
}
