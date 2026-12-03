"use client";

// Venda digitada (`/conta/venda-digitada`; docs/plans/pdv-balcao.md, seção
// 3.3): uma venda por valor informado, sem produto e sem estoque. Só com a
// área `VENDAS_DIGITAR` que o servidor liberou na sessão (permissão própria,
// nunca concedida sozinha); a tela só esconde, quem recusa é a API. As vendas
// registradas e os recebimentos continuam em Vendas.
import { ReautenticacaoProvider } from "@/components/administracao/reautenticacao";
import { VendaDigitada } from "@/components/balcao/venda-digitada";
import { PaginaConta } from "@/components/conta/pagina-conta";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { useAreas } from "@/lib/conta/use-areas";

export default function VendaDigitadaPage() {
  const { estado: sessao } = useRealAuth();
  const tem = useAreas();
  if (sessao.status !== "autenticado" || !sessao.tenantIdAtivo) return null;

  return (
    <PaginaConta titulo="Venda digitada" descricao="Uma venda pelo valor informado, sem produto e sem estoque. A venda de produtos é no Balcão.">
      {tem("VENDAS_DIGITAR") ? (
        <ReautenticacaoProvider>
          <div className="max-w-2xl">
            <VendaDigitada
              key={sessao.tenantIdAtivo}
              tenantId={sessao.tenantIdAtivo}
              podeReceber={tem("VENDAS_RECEBER")}
              podeCadastrarCliente={tem("CLIENTES_GERENCIAR")}
            />
          </div>
        </ReautenticacaoProvider>
      ) : (
        <Cartao>
          <CartaoCorpo>
            <p className="text-sm text-ink" data-testid="venda-digitada-indisponivel">
              A venda digitada não está disponível para sua conta neste estabelecimento. As vendas já registradas continuam em Vendas.
            </p>
          </CartaoCorpo>
        </Cartao>
      )}
    </PaginaConta>
  );
}
