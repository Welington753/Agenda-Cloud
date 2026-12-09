"use client";

// Balcão (`/conta/balcao`, adicional VENDAS com ESTOQUE; docs/plans/pdv-balcao.md,
// seção 9): a nova venda de produtos no formato do protótipo. Só com a área
// `VENDAS_NOVA` que o servidor liberou na sessão; a tela só esconde, quem
// recusa é a API. As vendas registradas e os recebimentos continuam em Vendas.
import { ReautenticacaoProvider } from "@/components/administracao/reautenticacao";
import { Balcao } from "@/components/balcao/balcao";
import { AvisoCaixaObrigatorio } from "@/components/caixa/aviso-caixa-obrigatorio";
import { PaginaConta } from "@/components/conta/pagina-conta";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { useAreas } from "@/lib/conta/use-areas";

export default function BalcaoPage() {
  const { estado: sessao } = useRealAuth();
  const tem = useAreas();
  if (sessao.status !== "autenticado" || !sessao.tenantIdAtivo) return null;

  if (!tem("VENDAS_NOVA")) {
    return (
      <PaginaConta titulo="Balcão">
        <Cartao>
          <CartaoCorpo>
            <p className="text-sm text-ink" data-testid="balcao-indisponivel">
              Novas vendas não estão disponíveis para sua conta neste estabelecimento. As vendas já registradas continuam em Vendas.
            </p>
          </CartaoCorpo>
        </Cartao>
      </PaginaConta>
    );
  }

  return (
    <ReautenticacaoProvider>
      <Balcao
        key={sessao.tenantIdAtivo}
        tenantId={sessao.tenantIdAtivo}
        podeAlterarPreco={tem("VENDAS_ALTERAR_PRECO")}
        precoComAutorizacao={tem("VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO")}
        executor={sessao.sessao.user.name}
        podeReceber={tem("VENDAS_RECEBER")}
        podeCadastrarCliente={tem("CLIENTES_GERENCIAR")}
        faixa={<AvisoCaixaObrigatorio tela="balcao" donoComPdv={tem("CAIXA_CONTROLE")} controleAtivo={tem("CAIXA_ATIVO")} />}
      />
    </ReautenticacaoProvider>
  );
}
