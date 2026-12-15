// Confere que uma camada aberta (painel ou janela) cobre a tela inteira e que
// a barra inferior de navegação do celular não aparece por cima nem por baixo
// dela. Usado pelas suítes que abrem painéis no celular.
import { expect, type Locator, type Page } from "@playwright/test";

export async function camadaCobreATela(dialogo: Locator) {
  const medida = await dialogo.evaluate((d) => {
    // O fundo é o ancestral `fixed` do diálogo (painel e janela comuns).
    let fundo: HTMLElement | null = d as HTMLElement;
    while (fundo && getComputedStyle(fundo).position !== "fixed") fundo = fundo.parentElement;
    const r = fundo?.getBoundingClientRect();
    const naBase = document.elementFromPoint(innerWidth / 2, innerHeight - 4);
    return {
      fundo: r ? { topo: r.top, base: r.bottom } : null,
      altura: innerHeight,
      noBody: fundo?.parentElement === document.body,
      barraNaBase: !!naBase?.closest('nav[aria-label="Áreas da conta"]'),
    };
  });
  expect(medida.fundo).toEqual({ topo: 0, base: medida.altura });
  expect(medida.noBody).toBe(true);
  expect(medida.barraNaBase).toBe(false);
}

/** O foco do teclado está dentro da camada (camada-modal.ts). */
export async function focoDentro(dialogo: Locator) {
  await expect.poll(() => dialogo.evaluate((d) => d.contains(document.activeElement))).toBe(true);
}

/** Rolagem do fundo: "hidden" com camada aberta, o valor de antes sem nenhuma. */
export async function rolagemDoFundo(page: Page) {
  return page.evaluate(() => document.body.style.overflow);
}
