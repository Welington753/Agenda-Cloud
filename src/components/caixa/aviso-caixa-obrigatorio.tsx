"use client";

// Faixa da transição do caixa obrigatório no PDV (regra em
// lib/caixa/aviso-caixa-obrigatorio.ts). Só aparece com a data definida no
// build do web; sem ela, não desenha nada.
import { Info } from "lucide-react";
import { hojeLocal } from "@/lib/administracao/validade";
import { avisoDoCaixaObrigatorio, dataDaTransicao, type TelaDoAviso } from "@/lib/caixa/aviso-caixa-obrigatorio";

const DATA = dataDaTransicao(process.env.NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV);

export function AvisoCaixaObrigatorio({ tela, donoComPdv, controleAtivo }: { tela: TelaDoAviso; donoComPdv: boolean; controleAtivo: boolean }) {
  if (!DATA) return null;
  const aviso = avisoDoCaixaObrigatorio({ data: DATA, hoje: hojeLocal("America/Sao_Paulo"), donoComPdv, controleAtivo, tela });
  if (!aviso) return null;
  return (
    <div
      role="status"
      data-testid="aviso-caixa-obrigatorio"
      data-tipo={aviso.tipo}
      className="flex shrink-0 items-start gap-2 rounded-lg border border-border-strong bg-card p-3 text-sm text-ink"
    >
      <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-[color:var(--color-warning)]" />
      <div className="space-y-2">
        {aviso.paragrafos.map((p) => (
          <p key={p}>{p}</p>
        ))}
      </div>
    </div>
  );
}
