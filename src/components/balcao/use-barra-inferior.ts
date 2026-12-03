"use client";

// Altura da barra de áreas fixa no rodapé do celular (shell-conta.tsx), para
// o resumo do carrinho ficar logo acima dela, sem cobrir nem ser coberto. No
// computador a barra vira o menu lateral (não é fixa) e a altura é zero.
import { useEffect, useState } from "react";

export function useAlturaDaBarraInferior(): number {
  const [altura, setAltura] = useState(0);
  useEffect(() => {
    const barra = document.querySelector<HTMLElement>('nav[aria-label="Áreas da conta"]');
    if (!barra) return;
    const medir = () => setAltura(getComputedStyle(barra).position === "fixed" ? barra.getBoundingClientRect().height : 0);
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(barra);
    window.addEventListener("resize", medir);
    return () => {
      observador.disconnect();
      window.removeEventListener("resize", medir);
    };
  }, []);
  return altura;
}
