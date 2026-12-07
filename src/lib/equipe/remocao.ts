// Recusa de "Remover acesso" (docs/plans/equipe-acessos-e-plano.md, "Remover
// ou suspender"). A tela decide pelo `code`, nunca pelo texto:
//
// - `ACESSO_COM_ESPERAS`: há venda em espera da pessoa. O dono resolve e tenta
//   de novo; o atalho só aparece quando o servidor diz que ele alcança todas.
// - `ACESSO_COM_HISTORICO`: histórico de caixa, permanente. Nunca oferece
//   resolver esperas, porque isso não libera a remoção.
//
// Nos dois casos a saída oferecida é suspender, se o acesso estiver ativo.
import type { ResultadoAcao } from "@/lib/administracao/api-contas";

export interface RecusaDaRemocao {
  titulo: string;
  mensagem: string;
  /** Mostrar o atalho para as vendas em espera. */
  verEsperas: boolean;
}

function alcancaAsEsperas(dados: unknown): boolean {
  if (typeof dados !== "object" || dados === null || !("heldSales" in dados)) return false;
  const esperas = dados.heldSales;
  return typeof esperas === "object" && esperas !== null && "canResolve" in esperas && esperas.canResolve === true;
}

/** A recusa que tem tela própria; `null` para qualquer outro resultado. */
export function recusaDaRemocao(r: ResultadoAcao<unknown>): RecusaDaRemocao | null {
  if (r.tipo !== "conflito") return null;
  if (r.codigo === "ACESSO_COM_ESPERAS") {
    return { titulo: "Há vendas em espera desta pessoa", mensagem: r.mensagem, verEsperas: alcancaAsEsperas(r.dados) };
  }
  if (r.codigo === "ACESSO_COM_HISTORICO") {
    return { titulo: "Este acesso não pode ser removido", mensagem: r.mensagem, verEsperas: false };
  }
  return null;
}
