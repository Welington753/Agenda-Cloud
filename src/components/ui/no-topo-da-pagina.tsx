"use client";

// Desenha uma camada sobreposta (painel, janela) direto no <body>, fora da
// árvore da página que a abriu.
//
// POR QUÊ: dentro da página, a camada herda o layout do pai. Em `PaginaConta`
// o `space-y-*` dá margem ao filho que não é o último, e um `fixed inset-0`
// com margem fica mais curto que a tela: no celular a barra inferior de
// navegação aparecia por baixo do painel. Um ancestral com `transform`,
// `filter` ou `z-index` próprio também prenderia a camada abaixo da barra.
// No <body> nada disso alcança a camada. O tema não muda: `data-tema` fica
// no <html>.
//
// No servidor e na hidratação não desenha nada (não há `document`); no
// navegador, já no primeiro render de quem monta depois da hidratação.
import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const semAssinatura = () => () => {};

export function NoTopoDaPagina({ children }: { children: ReactNode }) {
  const noNavegador = useSyncExternalStore(semAssinatura, () => true, () => false);
  return noNavegador ? createPortal(children, document.body) : null;
}
