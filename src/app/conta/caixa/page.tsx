"use client";

// Meu caixa (`/conta/caixa`; docs/plans/permissoes-individuais.md, seção 4, no
// layout do protótipo do PDV, docs/plans/pdv-balcao.md, seção 9).
//
// Só o caixa de quem está conectado: cada pessoa abre, opera e fecha o
// próprio caixa. Caixas de outras pessoas e caixas fechados não aparecem aqui
// (o servidor nem os devolve). Depois de fechar, quem não é dono não consulta
// mais o resumo: só o número e a hora do último fechamento.
//
// A tela só esconde: abrir, entrada, sangria e fechar são conferidos pelo
// servidor em toda requisição, com o controle de caixa e a permissão de hoje.
import { useCallback, useState } from "react";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { PaginaConta } from "@/components/conta/pagina-conta";
import { Botao, LinkBotao } from "@/components/ui/button";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { IndicadoresDoCaixa, MovimentosDoCaixa, NumerosDoCaixa, quando } from "@/components/caixa/resumo-do-caixa";
import { PainelDeMovimento } from "@/components/caixa/painel-de-movimento";
import { PainelDeFechamento } from "@/components/caixa/painel-de-fechamento";
import { AbrirCaixa } from "@/components/caixa/abrir-caixa";
import { AtalhoDasEsperas } from "@/components/balcao/esperas";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { caminhoConferencia, caminhoFecharMeuCaixa, caminhoMeuCaixa, ehConferencia, ehMeuCaixa, type MeuCaixa } from "@/lib/api/caixa-api";
import { rotuloDaSangria } from "@/lib/caixa/caixa";
import { formatarMoeda } from "@/lib/format";
import { ROTA_BALCAO, ROTA_CAIXAS, ROTA_VENDA_DIGITADA } from "@/lib/conta/rotas";
import { useAreas } from "@/lib/conta/use-areas";

type Painel = null | "movimento" | "fechar";

export default function MeuCaixaPage() {
  const { estado: sessao } = useRealAuth();
  const tenantId = sessao.status === "autenticado" ? sessao.tenantIdAtivo : null;
  const nome = sessao.status === "autenticado" ? sessao.sessao.user.name : "";
  const { estado, recarregar, anterior } = useLeituraPlataforma(tenantId ? caminhoMeuCaixa(tenantId) : null, ehMeuCaixa);
  const { notificar } = useToast();
  const [painel, setPainel] = useState<Painel>(null);

  const concluiu = useCallback(
    (mensagem: string) => {
      notificar(mensagem, "sucesso");
      setPainel(null);
      recarregar();
    },
    [notificar, recarregar],
  );

  if (!tenantId) return null;
  const dados = estado.status === "pronto" ? estado.dados : anterior;

  return (
    <PaginaConta titulo="Meu caixa" descricao="O seu caixa: abertura, entradas, sangrias, recebimentos e fechamento.">
      {!dados && estado.status === "carregando" && <p className="text-sm text-ink-soft">Carregando o seu caixa...</p>}
      {!dados && estado.status === "erro" && (
        <Cartao>
          <CartaoCorpo className="space-y-3">
            <p role="alert" className="text-sm text-ink" data-testid="meu-caixa-erro">
              {estado.motivo === "permissao" ? "Sua conta não opera caixa neste estabelecimento." : "Não foi possível carregar o seu caixa."}
            </p>
            {estado.motivo !== "permissao" && (
              <Botao type="button" variante="secundaria" className="min-h-11" onClick={recarregar}>
                Tentar de novo
              </Botao>
            )}
          </CartaoCorpo>
        </Cartao>
      )}
      {dados && (
        <Conteudo
          tenantId={tenantId}
          dados={dados}
          nome={nome}
          painel={painel}
          setPainel={setPainel}
          aoConcluir={concluiu}
          aoMudar={recarregar}
        />
      )}
    </PaginaConta>
  );
}

function Conteudo({
  tenantId,
  dados,
  nome,
  painel,
  setPainel,
  aoConcluir,
  aoMudar,
}: {
  tenantId: string;
  dados: MeuCaixa;
  nome: string;
  painel: Painel;
  setPainel: (p: Painel) => void;
  aoConcluir: (mensagem: string) => void;
  aoMudar: () => void;
}) {
  const tem = useAreas();
  const dono = tem("CAIXAS_VER");
  if (!dados.cashControl) {
    return (
      <Cartao>
        <CartaoCorpo>
          <p className="text-sm text-ink" data-testid="controle-inativo">
            O controle de caixa não está ativo neste estabelecimento. Recebimentos e estornos continuam como sempre, sem caixa.
          </p>
        </CartaoCorpo>
      </Cartao>
    );
  }
  const cx = dados.session;
  if (!cx) {
    return (
      <div className="space-y-4">
        <Cartao>
          <CartaoCorpo className="space-y-1">
            <h2 className="text-base font-semibold text-ink">Seu caixa está fechado</h2>
            <p className="text-sm text-ink-soft">Abra o seu caixa para receber e estornar. Cada pessoa tem o próprio caixa; caixas de outras pessoas não aparecem aqui.</p>
          </CartaoCorpo>
        </Cartao>
        {dados.abilities.open ? (
          <AbrirCaixa tenantId={tenantId} nome={nome} aoAbrir={aoConcluir} />
        ) : (
          <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink" data-testid="sem-abrir">
            Abrir caixa não está liberado para sua conta. Fale com o responsável.
          </p>
        )}
        {dono ? (
          <Cartao>
            <CartaoCorpo className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-ink-soft">Os caixas da equipe, abertos e fechados, ficam em Caixas, só para o dono.</p>
              <LinkBotao href={ROTA_CAIXAS} variante="secundaria" tamanho="sm" className="min-h-11">
                Ver todos os caixas
              </LinkBotao>
            </CartaoCorpo>
          </Cartao>
        ) : (
          dados.lastClosed && (
            <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink" data-testid="ultimo-fechado">
              Seu último caixa, nº {dados.lastClosed.number}, foi fechado em {quando(dados.lastClosed.closedAt)}. O resumo e as movimentações de caixas
              fechados ficam só com o dono.
            </p>
          )
        )}
      </div>
    );
  }

  const r = cx.summary;
  const sangria = dados.abilities.withdrawal;
  const limites = [
    !dados.abilities.entry && "Entrada de dinheiro não está liberada para você.",
    sangria === "BLOQUEADO" && "Sangria bloqueada para você.",
    !dados.abilities.close && "Fechar o caixa não está liberado para você: o dono encerra.",
  ].filter(Boolean);
  const botoes = (
    <div className="flex flex-wrap gap-2 pt-2">
      {(dados.abilities.entry || sangria !== "BLOQUEADO") && (
        <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setPainel("movimento")} data-testid="abrir-painel-movimento">
          {dados.abilities.entry && sangria !== "BLOQUEADO" ? "Entrada ou sangria" : dados.abilities.entry ? "Entrada" : rotuloDaSangria(sangria)}
        </Botao>
      )}
      {dados.abilities.close && (
        <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setPainel("fechar")} data-testid="abrir-painel-fechar">
          Fechar caixa
        </Botao>
      )}
      {limites.length > 0 && <p className="w-full text-xs text-ink-soft">{limites.join(" ")}</p>}
    </div>
  );

  return (
    <div className="space-y-4" data-testid="meu-caixa-aberto">
      <Cartao>
        <CartaoCorpo>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-ink-soft">Caixa</dt>
              <dd className="font-semibold text-ink" data-testid="numero-do-caixa">
                nº {cx.number}
              </dd>
            </div>
            <div>
              <dt className="text-ink-soft">Operador</dt>
              <dd className="break-words text-ink">{cx.operator.name}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Abertura</dt>
              <dd className="text-ink">{quando(cx.openedAt)}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Valor inicial</dt>
              <dd className="tabular-nums text-ink">{formatarMoeda(cx.openingCents)}</dd>
            </div>
          </dl>
        </CartaoCorpo>
      </Cartao>
      <NumerosDoCaixa resumo={r} />
      {(tem("VENDAS_NOVA") || tem("VENDAS_DIGITAR")) && (
        <div className="flex flex-wrap gap-2">
          {tem("VENDAS_NOVA") && (
            <LinkBotao href={ROTA_BALCAO} variante="secundaria" className="min-h-11">
              Nova venda no Balcão
            </LinkBotao>
          )}
          {tem("VENDAS_DIGITAR") && (
            <LinkBotao href={ROTA_VENDA_DIGITADA} variante="secundaria" className="min-h-11">
              Venda digitada
            </LinkBotao>
          )}
          <AtalhoDasEsperas tenantId={tenantId} destino={tem("VENDAS_NOVA") ? ROTA_BALCAO : ROTA_VENDA_DIGITADA} />
        </div>
      )}
      <IndicadoresDoCaixa resumo={r} acoes={botoes} />
      {painel === "movimento" && (
        <PainelDeMovimento
          tenantId={tenantId}
          numero={cx.number}
          gaveta={r.expectedCashCents}
          podeEntrada={dados.abilities.entry}
          sangria={sangria}
          executor={nome}
          aoConcluir={aoConcluir}
          aoCancelar={() => setPainel(null)}
        />
      )}
      {painel === "fechar" && <FecharMeuCaixa tenantId={tenantId} dono={dono} aoConcluir={aoConcluir} aoCancelar={() => setPainel(null)} aoMudar={aoMudar} />}
      <MovimentosDoCaixa caixa={cx} />
    </div>
  );
}

/** A conferência vem da rota própria, com a versão que o fechamento envia. */
function FecharMeuCaixa({
  tenantId,
  dono,
  aoConcluir,
  aoCancelar,
  aoMudar,
}: {
  tenantId: string;
  dono: boolean;
  aoConcluir: (mensagem: string) => void;
  aoCancelar: () => void;
  aoMudar: () => void;
}) {
  const { estado, recarregar, anterior } = useLeituraPlataforma(caminhoConferencia(tenantId), ehConferencia);
  // Na releitura (conferência desatualizada) o painel continua montado, com o
  // aviso da recusa, até chegar a versão nova.
  const c = estado.status === "pronto" ? estado.dados : anterior;
  if (!c && estado.status === "carregando") return <p className="text-sm text-ink-soft">Conferindo o caixa...</p>;
  if (!c) {
    return (
      <p role="alert" className="text-sm text-ink">
        Não foi possível conferir o caixa agora.{" "}
        <button type="button" className="underline" onClick={recarregar}>
          Tentar de novo
        </button>
      </p>
    );
  }
  return (
    <PainelDeFechamento
      caminho={caminhoFecharMeuCaixa(tenantId)}
      numero={c.number}
      resumo={c.summary}
      versao={c.version}
      operador=""
      donoEncerrando={false}
      aviso={
        dono
          ? "Depois de encerrar, o resumo e as movimentações ficam em Caixas."
          : "Depois de encerrar, você não consulta mais este resumo nem as movimentações: ficam só com o dono. Confira antes."
      }
      aoConcluir={aoConcluir}
      aoDesatualizar={() => {
        recarregar();
        aoMudar();
      }}
      aoCancelar={aoCancelar}
    />
  );
}
