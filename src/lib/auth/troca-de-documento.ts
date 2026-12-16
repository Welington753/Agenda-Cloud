// Navegação com documento novo nas transições de sessão (entrar, voltar à
// entrada sem sessão, sessão vencida), no lugar da navegação interna do Next.
//
// Por quê: a partir do Next 16.4, os metadados de toda página (manifest,
// título, ícones) ficam numa fronteira de Suspense dentro de `<div hidden>`,
// que o React hidrata por último. Uma navegação interna disparada antes disso
// (a guarda de sessão faz isso sozinha, logo depois de ler a sessão num
// aparelho lento) descarta a fronteira sem hidratar, as tags que o servidor
// pôs no <head> ficam órfãs e a página seguinte soma as suas: dois
// `<link rel="manifest">` (defeito do React, react/react#38155). Um documento
// novo não herda nada do anterior. A navegação normal entre as telas continua
// interna.
//
// Garantias:
// - Só destino interno: o valor passa por `sanitizarDestinoInterno` e, se for
//   recusado, vale o `padrao` (também conferido). Nunca outra origem.
// - `location.replace`: a página de onde se saiu não fica no histórico, como
//   no `router.replace` que isto substitui.
// - Uma troca por documento: chamadas repetidas (efeito e retorno do login
//   juntos) não pedem duas navegações.
// - Sem laço: mais de LIMITE_DE_RECARGAS trocas em JANELA_DE_RECARGAS_MS
//   nesta aba, ou sem `sessionStorage` para contar, a troca vira navegação
//   interna (o comportamento anterior), nunca recarga em sequência.
import { sanitizarDestinoInterno } from "./safe-redirect";

export const CHAVE_DAS_RECARGAS = "timvix:recargas-de-sessao";
export const JANELA_DE_RECARGAS_MS = 20_000;
export const LIMITE_DE_RECARGAS = 4;

/** Destino interno conferido; `padrao` quando o pedido não é interno. */
export function destinoDaTroca(bruto: string | null | undefined, padrao: string): string {
  const pedido = sanitizarDestinoInterno(bruto);
  if (pedido) return pedido;
  const seguro = sanitizarDestinoInterno(padrao);
  if (!seguro) throw new Error("O destino padrão da troca de documento precisa ser um caminho interno.");
  return seguro;
}

/** Instantes das trocas recentes guardados na aba; qualquer outra forma vale vazio. */
export function lerRegistroDeRecargas(texto: string | null): number[] {
  if (!texto) return [];
  try {
    const lido: unknown = JSON.parse(texto);
    return Array.isArray(lido) ? lido.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}

/** Decide se mais uma troca cabe na janela e devolve o registro a guardar. */
export function registrarRecarga(anteriores: readonly number[], agora: number): { permitida: boolean; registro: number[] } {
  const recentes = anteriores.filter((t) => t <= agora && agora - t < JANELA_DE_RECARGAS_MS);
  if (recentes.length >= LIMITE_DE_RECARGAS) return { permitida: false, registro: recentes };
  return { permitida: true, registro: [...recentes, agora] };
}

type Armazenamento = Pick<Storage, "getItem" | "setItem">;

/** Lê, decide e grava; sem armazenamento utilizável, recusa (sem contagem não há trava). */
export function recargaPermitida(armazenamento: Armazenamento | null, agora: number): boolean {
  if (!armazenamento) return false;
  try {
    const { permitida, registro } = registrarRecarga(lerRegistroDeRecargas(armazenamento.getItem(CHAVE_DAS_RECARGAS)), agora);
    armazenamento.setItem(CHAVE_DAS_RECARGAS, JSON.stringify(registro));
    return permitida;
  } catch {
    return false;
  }
}

let trocaPedida = false;

/** Só para testes: o estado de "troca já pedida" vive enquanto o documento vive. */
export function esquecerTrocaPedida(): void {
  trocaPedida = false;
}

function armazenamentoDaAba(): Armazenamento | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Leva para `destino` (interno, conferido) com um documento novo. Se a trava
 * de laço recusar, usa `navegacaoInterna` (o `router.replace` da tela).
 */
export function trocarDocumento({
  destino,
  padrao,
  navegacaoInterna,
}: {
  destino: string | null | undefined;
  padrao: string;
  navegacaoInterna: (destino: string) => void;
}): void {
  if (trocaPedida) return;
  const alvo = destinoDaTroca(destino, padrao);
  if (!recargaPermitida(armazenamentoDaAba(), Date.now())) {
    navegacaoInterna(alvo);
    return;
  }
  trocaPedida = true;
  window.location.replace(alvo);
}
