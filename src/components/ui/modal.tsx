"use client";

import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useCamadaModal } from "./camada-modal";
import { NoTopoDaPagina } from "./no-topo-da-pagina";

interface ModalProps {
  aberto: boolean;
  aoFechar: () => void;
  titulo: string;
  children: ReactNode;
  rodape?: ReactNode;
}

export function Modal({ aberto, aoFechar, titulo, children, rodape }: ModalProps) {
  const janelaRef = useRef<HTMLDivElement>(null);
  // Foco para dentro ao abrir (ou no campo com autoFocus), Tab preso, Escape
  // só na camada de cima, rolagem do fundo travada: camada-modal.ts.
  useCamadaModal(janelaRef, aberto, { podeFechar: true, aoFechar });

  if (!aberto) return null;

  // No <body>, fora do layout da página (ver no-topo-da-pagina.tsx).
  return (
    <NoTopoDaPagina>
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
        <button
          type="button"
          aria-label="Fechar"
          className="absolute inset-0 cursor-default"
          onClick={aoFechar}
          tabIndex={-1}
        />
        <div
          ref={janelaRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-titulo"
          tabIndex={-1}
          className="relative w-full outline-none max-w-md rounded-t-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-lift)] sm:rounded-[var(--radius-card)]"
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id="modal-titulo" className="text-lg font-bold text-ink">
              {titulo}
            </h2>
            <button
              type="button"
              aria-label="Fechar"
              onClick={aoFechar}
              className="shrink-0 rounded-full p-1 text-ink-soft hover:bg-paper-muted"
            >
              <X size={20} />
            </button>
          </div>
          <div className="text-sm text-ink-soft">{children}</div>
          {rodape && <div className="mt-5 flex justify-end gap-2">{rodape}</div>}
        </div>
      </div>
    </NoTopoDaPagina>
  );
}
