"use client";

// Contexto comum das telas do Estoque: sessão, estabelecimento ativo, quem é
// a pessoa e o que ela opera (cada operação pela área dela, operacoes.ts) ou
// se só consulta. Só apresentação: a API confere vínculo, adicional e
// permissão em toda requisição.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { encontrarContextoPorTenantId } from "@/lib/auth/real-session-state";
import { temArea } from "@/lib/conta/papel";
import { operacoesDoEstoque, type OperacoesDoEstoque } from "@/lib/estoque/operacoes";
import { ROTA_SELECIONAR_ESTABELECIMENTO } from "@/lib/conta/rotas";
import type { TenantContextReal } from "@/lib/api/auth-api";

export interface ContextoEstoque {
  /** `null` enquanto a sessão não decidiu, ou sem vínculo. */
  pronto: boolean;
  userId: string | null;
  tenantId: string | null;
  contexto: TenantContextReal | null;
  podeVer: boolean;
  /** Alguma operação (o item "Operar o estoque"). */
  podeOperar: boolean;
  /** Cada operação pela área dela (no dono e no modelo atual, as quatro). */
  operacoes: OperacoesDoEstoque;
}

export function useContextoEstoque(): ContextoEstoque {
  const { estado } = useRealAuth();
  const router = useRouter();
  const sessao = estado.status === "autenticado" ? estado.sessao : null;
  const tenantId = estado.status === "autenticado" ? estado.tenantIdAtivo : null;
  const precisaSelecionar = !!sessao && sessao.requiresTenantSelection && !tenantId;

  useEffect(() => {
    if (precisaSelecionar) router.replace(ROTA_SELECIONAR_ESTABELECIMENTO);
  }, [precisaSelecionar, router]);

  const contexto = sessao && tenantId ? encontrarContextoPorTenantId(sessao, tenantId) : null;
  const operacoes = operacoesDoEstoque((area) => temArea(contexto, area));
  return {
    pronto: !!sessao && !precisaSelecionar,
    userId: sessao?.user.id ?? null,
    tenantId: contexto ? tenantId : null,
    contexto,
    podeVer: temArea(contexto, "ESTOQUE_VER"),
    podeOperar: operacoes.operaAlgo,
    operacoes,
  };
}
