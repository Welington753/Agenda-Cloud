"use client";

// Comportamento comum das camadas modais (PainelLateral e Modal), desenhadas
// no <body> por NoTopoDaPagina:
// - foco: entra na camada ao abrir (ou fica no campo com `autoFocus` dela),
//   Tab circula só dentro dela e volta a quem abriu ao fechar. Sem isso, no
//   fim do <body> a camada ficaria longe de quem a abriu na ordem do Tab;
// - Escape fecha só a camada de CIMA (uma janela sobre um painel fecha
//   sozinha, o painel fica);
// - a rolagem do fundo fica travada enquanto houver qualquer camada aberta e
//   volta ao valor de antes quando a última fecha.
import { useEffect, useRef, useState, type RefObject } from "react";

const SELETOR_FOCAVEL =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface CorpoComEstilo {
  style: { overflow: string };
}

/** Pilha das camadas abertas, com a trava da rolagem do fundo. */
export class PilhaDeCamadas {
  private readonly abertas: symbol[] = [];
  private overflowAntes: string | null = null;

  empilhar(id: symbol, corpo: CorpoComEstilo): void {
    if (this.abertas.length === 0) {
      this.overflowAntes = corpo.style.overflow;
      corpo.style.overflow = "hidden";
    }
    this.abertas.push(id);
  }

  desempilhar(id: symbol, corpo: CorpoComEstilo): void {
    const i = this.abertas.lastIndexOf(id);
    if (i >= 0) this.abertas.splice(i, 1);
    if (this.abertas.length === 0 && this.overflowAntes !== null) {
      corpo.style.overflow = this.overflowAntes;
      this.overflowAntes = null;
    }
  }

  noTopo(id: symbol): boolean {
    return this.abertas[this.abertas.length - 1] === id;
  }

  get tamanho(): number {
    return this.abertas.length;
  }
}

const pilha = new PilhaDeCamadas();

interface Opcoes {
  podeFechar: boolean;
  aoFechar: () => void;
}

export function useCamadaModal(ref: RefObject<HTMLElement | null>, aberto: boolean, opcoes: Opcoes): void {
  // Lidos pelo listener de teclado sem recriá-lo a cada render.
  const atual = useRef(opcoes);
  useEffect(() => {
    atual.current = opcoes;
  });

  // Quem tinha o foco ao abrir, lido no render que abre: no efeito já seria
  // tarde, porque um campo com `autoFocus` da camada recebe o foco antes.
  const [abertoVisto, setAbertoVisto] = useState(false);
  const [anterior, setAnterior] = useState<HTMLElement | null>(null);
  if (aberto !== abertoVisto) {
    setAbertoVisto(aberto);
    if (aberto && typeof document !== "undefined") {
      setAnterior(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
  }

  useEffect(() => {
    if (!aberto) return;
    const id = Symbol("camada");
    pilha.empilhar(id, document.body);
    // Um campo com `autoFocus` da camada já recebeu o foco: fica nele.
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();

    function aoTeclar(e: KeyboardEvent) {
      if (!pilha.noTopo(id)) return;
      if (e.key === "Escape") {
        // Num campo de busca com texto, o Escape do navegador limpa o campo;
        // fechar junto descartaria o formulário inteiro.
        const alvo = e.target;
        const limpandoBusca = alvo instanceof HTMLInputElement && alvo.type === "search" && alvo.value !== "";
        if (atual.current.podeFechar && !e.defaultPrevented && !limpandoBusca) atual.current.aoFechar();
        return;
      }
      const camada = ref.current;
      if (e.key !== "Tab" || !camada) return;
      const focaveis = [...camada.querySelectorAll<HTMLElement>(SELETOR_FOCAVEL)];
      if (focaveis.length === 0) {
        e.preventDefault();
        return;
      }
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      const ativo = document.activeElement;
      if (e.shiftKey && (ativo === primeiro || ativo === camada || !camada.contains(ativo))) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (ativo === ultimo || !camada.contains(ativo))) {
        e.preventDefault();
        primeiro.focus();
      }
    }

    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      pilha.desempilhar(id, document.body);
      anterior?.focus();
    };
  }, [aberto, anterior, ref]);
}
