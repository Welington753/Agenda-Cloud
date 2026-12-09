"use client";

// A receber (`/conta/a-receber`; docs/plans/permissoes-individuais.md, seção
// 2.5): as vendas que esta pessoa pode receber agora, com a área
// `VENDAS_RECEBER`, mesmo sem o Balcão e sem a consulta geral. O alcance (as
// próprias ou também as de outras pessoas) é do servidor.
//
// Depois de receber, a venda sai da lista. Quem não tem "Minhas operações"
// consulta aqui os recebimentos que gravou, e por eles o detalhe limitado.
import { useCallback, useState } from "react";
import Link from "next/link";
import { AvisoCaixaObrigatorio } from "@/components/caixa/aviso-caixa-obrigatorio";
import { PaginaConta } from "@/components/conta/pagina-conta";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { ROTA_VENDAS } from "@/lib/conta/rotas";
import { useAreas } from "@/lib/conta/use-areas";
import { RecebimentosDeVendas } from "../vendas/recebimentos-de-vendas";
import { ListaAReceber } from "./lista-a-receber";

export default function AReceberPage() {
  const { estado: sessao } = useRealAuth();
  const tem = useAreas();
  const [versao, setVersao] = useState(0);
  const recebeu = useCallback(() => setVersao((v) => v + 1), []);
  if (sessao.status !== "autenticado" || !sessao.tenantIdAtivo) return null;
  const tenantId = sessao.tenantIdAtivo;

  return (
    <PaginaConta
      titulo="A receber"
      descricao={tem("VENDAS_RECEBER_OUTRAS") ? "Vendas registradas que ainda não foram recebidas, suas e de outras pessoas." : "Vendas que você registrou e que ainda não foram recebidas."}
    >
      <AvisoCaixaObrigatorio tela="a-receber" donoComPdv={tem("CAIXA_CONTROLE")} controleAtivo={tem("CAIXA_ATIVO")} />
      {tem("VENDAS_RECEBER") ? (
        <>
          <ListaAReceber key={tenantId} tenantId={tenantId} aoReceber={recebeu} />
          {tem("VENDAS_HISTORICO") ? (
            <p className="text-sm text-ink-soft">
              Os recebimentos que você registrou ficam em{" "}
              <Link href={`${ROTA_VENDAS}?aba=minhas`} className="font-semibold text-[color:var(--color-accent-hover)] underline">
                Vendas, Minhas operações
              </Link>
              .
            </p>
          ) : (
            <section aria-labelledby="titulo-seus-recebimentos" className="space-y-3">
              <h2 id="titulo-seus-recebimentos" className="text-base font-semibold text-ink">
                Recebimentos que você registrou
              </h2>
              <RecebimentosDeVendas tenantId={tenantId} escopo="mine" versao={versao} />
            </section>
          )}
        </>
      ) : (
        <Cartao>
          <CartaoCorpo>
            <p className="text-sm text-ink" data-testid="a-receber-indisponivel">
              Receber vendas não está disponível para sua conta neste estabelecimento. Fale com o responsável.
            </p>
          </CartaoCorpo>
        </Cartao>
      )}
    </PaginaConta>
  );
}
