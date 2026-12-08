// Visão geral de quem o dono liberou: o que dizer das partes que não vieram.
import { Info } from "lucide-react";
import { emLista } from "@/lib/conta/inicio";

/** O que a pessoa não vê por não ter a consulta: dito em texto, nunca com
 * zero. Sem nada de fora (sempre, no dono), não aparece. */
export function ForaDoAcesso({ partes }: { partes: readonly string[] }) {
  if (partes.length === 0) return null;
  return (
    <p
      className="flex items-start gap-3 rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm text-ink-soft"
      data-testid="fora-do-acesso"
    >
      <Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        Seu acesso não inclui {emLista(partes)}, então esses números não aparecem aqui. Quem libera é o dono do
        estabelecimento, em Equipe e acessos.
      </span>
    </p>
  );
}

/** Para quem não é o dono, sem falar de plano nem de adicional. */
export function SemResumoDoPeriodo() {
  return (
    <p className="rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm text-ink-soft" data-testid="sem-resumo-do-periodo">
      O resumo do período não está disponível neste estabelecimento.
    </p>
  );
}
