"use client";

// Balcão (docs/plans/pdv-balcao.md, seção 9; protótipo pdv-nova-venda): a
// ÚNICA tela que inicia uma venda de produtos.
//
// - Computador: catálogo à esquerda e carrinho à direita, cada um com a
//   própria rolagem; cliente, total e confirmação ficam fixos no rodapé do
//   carrinho.
// - Celular: vistas Catálogo e Carrinho (as duas continuam montadas, então
//   categoria, busca, rolagem e foco de cada uma sobrevivem à troca) e um
//   resumo do carrinho logo acima da barra de áreas, que abre o Carrinho.
//
// Regras de sempre (lib/vendas): a venda grava só a venda (estoque baixado) e
// o recebimento é à parte; o total da tela é prévia, subtotal parcial quando
// falta preço; resposta perdida trava a tela e "Enviar de novo" repete a
// MESMA chave com o MESMO conteúdo; preço "somente com autorização" pede quem
// autoriza e a senha só no envio; o servidor confere saldo, preço e cliente.
// A venda digitada tem tela própria (venda-digitada.tsx).
//
// Venda em espera (esperas.tsx; seção 3.4): a barra fica no topo do carrinho.
// Guardar limpa o carrinho; retomar troca o carrinho pela espera como está
// AGORA (preço sugerido atual, avisos nas linhas) e a confirmação leva a
// espera com a versão retomada. A autorização pontual nunca vem da espera:
// é pedida de novo. `?espera=<id>` retoma ao abrir; `?esperas=1` abre a lista
// (atalho do Meu caixa).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import type { EscolhaDeAutorizacao } from "@/components/conta/autorizacao-pontual";
import { acaoAdministrativa, novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import type { ProdutoDoBalcao } from "@/lib/api/balcao-api";
import type { ComEspera, EsperaRetomada } from "@/lib/api/esperas-api";
import { caminhoVendas, ehVendaGravada, type ClienteDaBusca, type CorpoDaVenda, type RecebimentoDeVenda, type Venda } from "@/lib/api/vendas-api";
import { resumoDoTotal, somar, tocarProduto } from "@/lib/balcao/carrinho";
import { RAIZ, type LugarNoCarrinho, type PosicaoNoCatalogo } from "@/lib/balcao/navegacao";
import { aprovacaoPronta } from "@/lib/conta/autorizacao";
import { formatarQuantidade } from "@/lib/estoque/quantidade";
import { clienteDoPedido, type ModoDoCliente } from "@/lib/vendas/apresentacao";
import { alterarLinha, aplicarRecusa, avaliarCarrinho, corpoDaVenda, produtosDaRecusa, removerLinha, type LinhaDoCarrinho } from "@/lib/vendas/carrinho";
import { concluirEnvio, descartarRecusa, formularioTravado, iniciarEnvio, novoEnvio, type EstadoDoEnvio } from "@/lib/vendas/envio";
import { carrinhoDaEspera, corpoDaEsperaDeProdutos, ehEsperaAlterada } from "@/lib/vendas/espera";
import { CatalogoDoBalcao } from "./catalogo-do-balcao";
import { ClienteDoBalcao } from "./cliente-do-balcao";
import { BarraDeEsperas } from "./esperas";
import { useEsperaNaTela } from "./use-esperas";
import { FechamentoDoBalcao, ResumoMovel, detalhesDaAutorizacao } from "./fechamento-do-balcao";
import { LinhaDoCarrinhoDoBalcao } from "./linha-do-carrinho";
import { CabecalhoDoCarrinho, CarrinhoVazio, SeletorDeVista, type Vista } from "./partes-do-carrinho";
import { useAlturaDaBarraInferior } from "./use-barra-inferior";
import { VendaConcluida } from "./venda-concluida";

const CODIGOS_POR_PRODUTO = new Set(["PRECO_ALTERADO", "UNIDADE_ALTERADA", "SALDO_INSUFICIENTE", "PRODUTO_SEM_PRECO", "PRODUTO_PAUSADO_NO_PDV"]);

export function Balcao({
  tenantId,
  podeAlterarPreco,
  precoComAutorizacao,
  executor,
  podeReceber,
  podeCadastrarCliente,
  faixa,
}: {
  tenantId: string;
  podeAlterarPreco: boolean;
  precoComAutorizacao: boolean;
  executor: string;
  podeReceber: boolean;
  /** Área CLIENTES_GERENCIAR: cadastro rápido na escolha de cliente. */
  podeCadastrarCliente: boolean;
  /** Aviso opcional entre o título e o conteúdo (ex.: transição do caixa obrigatório). */
  faixa?: ReactNode;
}) {
  const [linhas, setLinhas] = useState<LinhaDoCarrinho[]>([]);
  const [lugares, setLugares] = useState<Record<string, LugarNoCarrinho>>({});
  const [modoCliente, setModoCliente] = useState<ModoDoCliente>("balcao");
  const [cliente, setCliente] = useState<ClienteDaBusca | null>(null);
  const [envio, setEnvio] = useState<EstadoDoEnvio<CorpoDaVenda & ComEspera>>(() => novoEnvio(novaChaveDeFormulario()));
  const [aviso, setAviso] = useState<string | null>(null);
  const [concluida, setConcluida] = useState<{ venda: Venda; criada: boolean; recebimento: RecebimentoDeVenda | null } | null>(null);
  const [escolha, setEscolha] = useState<EscolhaDeAutorizacao>({ autorizador: "", senha: "" });
  const [posicao, setPosicao] = useState<PosicaoNoCatalogo>(RAIZ);
  const [busca, setBusca] = useState("");
  // Vindo do atalho do Meu caixa ou de outra tela com uma espera: o carrinho.
  const [vista, setVista] = useState<Vista>(() => (typeof window !== "undefined" && /[?&]esperas?=/.test(window.location.search) ? "carrinho" : "catalogo"));
  const [esvaziando, setEsvaziando] = useState(false);
  const emVoo = useRef(false);
  const linhasDoCarrinho = useRef(new Map<string, HTMLLIElement>());
  const recemAdicionado = useRef<string | null>(null);
  const rolagemDaVista = useRef<Record<Vista, number>>({ catalogo: 0, carrinho: 0 });
  const alturaDaBarra = useAlturaDaBarraInferior();

  const podeEditarPreco = podeAlterarPreco || precoComAutorizacao;
  const avaliado = avaliarCarrinho(linhas, podeEditarPreco);
  const total = resumoDoTotal(avaliado);
  const doCliente = clienteDoPedido(modoCliente, cliente);
  const espera = useEsperaNaTela({
    tenantId,
    tipo: "PRODUTOS",
    corpoDaEspera: (chave) => (doCliente.ok ? corpoDaEsperaDeProdutos(avaliado, doCliente.consumerId, chave) : null),
    aplicar: abrirEspera,
    limpar: novaVenda,
    avisar: setAviso,
  });
  const vendaTravada = formularioTravado(envio);
  const travado = vendaTravada || espera.ocupada;
  const comPrecoAlterado = avaliado.linhas.filter((l) => l.precoAlterado || l.sugeridoCentavos === null);
  const precisaAutorizacao = precoComAutorizacao && !podeAlterarPreco && comPrecoAlterado.length > 0;
  const aprovacao = precisaAutorizacao ? aprovacaoPronta(escolha) : null;
  const bloqueado = travado || concluida !== null;

  // A linha recém-acrescentada aparece no carrinho (computador), sem tirar o
  // foco de onde a pessoa está.
  useLayoutEffect(() => {
    const id = recemAdicionado.current;
    recemAdicionado.current = null;
    if (id) linhasDoCarrinho.current.get(id)?.scrollIntoView({ block: "nearest" });
  });

  function trocarVista(nova: Vista) {
    if (nova === vista) return;
    rolagemDaVista.current[vista] = window.scrollY;
    setVista(nova);
    requestAnimationFrame(() => window.scrollTo({ top: rolagemDaVista.current[nova] }));
  }

  /** Produtos mudaram: a recusa da tentativa anterior deixa de valer. */
  function mudarLinhas(mudar: (atuais: LinhaDoCarrinho[]) => LinhaDoCarrinho[]) {
    setLinhas(mudar);
    setEnvio(descartarRecusa);
    espera.esperas.esquecerRecusa();
    setEsvaziando(false);
  }

  /** Troca o carrinho pela espera lida agora (só setters: roda também ao
   * abrir com `?espera=`). A autorização pontual recomeça vazia. */
  function abrirEspera(e: EsperaRetomada) {
    const doCarrinho = carrinhoDaEspera(e);
    setLinhas(doCarrinho.linhas);
    setLugares(doCarrinho.lugares);
    setModoCliente(e.consumer ? "cliente" : "balcao");
    setCliente(e.consumer);
    setEscolha({ autorizador: "", senha: "" });
    setEsvaziando(false);
    setEnvio(novoEnvio(novaChaveDeFormulario()));
  }

  function tocar(p: ProdutoDoBalcao) {
    const r = tocarProduto(linhas, p);
    if (r.resultado === "adicionado") {
      recemAdicionado.current = p.id;
      setLugares((atual) => ({ ...atual, [p.id]: { categoriaId: p.category.id, subcategoriaId: p.subcategory?.id ?? null } }));
    }
    if (r.resultado === "adicionado" || r.resultado === "somado") mudarLinhas(() => r.linhas);
    setAviso(
      r.resultado === "ja-no-carrinho"
        ? `${p.name} já está no carrinho: ajuste a quantidade na linha.`
        : r.resultado === "limite"
          ? "Uma venda aceita até 50 produtos."
          : r.resultado === "sem-preco"
            ? `${p.name} está sem preço de venda: cadastre o preço no Estoque para vender.`
            : null,
    );
  }

  function somarNaLinha(productId: string, unidades: number) {
    const r = somar(linhas, productId, unidades);
    if (r.resultado === "somado") mudarLinhas(() => r.linhas);
  }

  function escolherCliente(escolhido: ClienteDaBusca | null) {
    setCliente(escolhido);
    setEnvio(descartarRecusa);
    espera.esperas.esquecerRecusa();
  }

  function trocarModoCliente(modo: ModoDoCliente) {
    setModoCliente(modo);
    if (modo === "balcao") setCliente(null);
    setEnvio(descartarRecusa);
    espera.esperas.esquecerRecusa();
  }

  async function confirmar() {
    if (emVoo.current) return;
    // A espera retomada vai no corpo: um reenvio leva a mesma referência.
    const inicio = iniciarEnvio(envio, (chave) => {
      const corpo = doCliente.ok ? corpoDaVenda(avaliado, doCliente.consumerId, chave) : null;
      return corpo && espera.referencia ? { ...corpo, draft: espera.referencia } : corpo;
    });
    if (!inicio) return;
    emVoo.current = true;
    setEnvio(inicio.estado);
    setAviso(null);
    const r = await acaoAdministrativa(caminhoVendas(tenantId), "POST", { ...inicio.corpo, ...(aprovacao ? { approval: aprovacao } : {}) });
    if (aprovacao) setEscolha((e) => ({ ...e, senha: "" }));
    emVoo.current = false;
    espera.depoisDaVenda(r.tipo === "ok" && !ehVendaGravada(r.dados) ? { tipo: "rede" } : r);
    if (r.tipo === "ok" && ehVendaGravada(r.dados)) {
      setConcluida({ venda: r.dados.sale, criada: r.dados.created, recebimento: null });
      return;
    }
    if (r.tipo === "ok") {
      setEnvio(concluirEnvio(inicio.estado, { tipo: "rede" }));
      return;
    }
    const proximo = concluirEnvio(inicio.estado, r);
    setEnvio(proximo);
    if (proximo.fase === "recusado" && r.tipo === "conflito") {
      if (r.codigo && CODIGOS_POR_PRODUTO.has(r.codigo)) setLinhas((atuais) => aplicarRecusa(atuais, r.codigo, produtosDaRecusa(r.dados), formatarQuantidade));
      if (r.codigo === "CLIENTE_UNIFICADO" || r.codigo === "CLIENTE_NAO_ENCONTRADO") setCliente(null);
    }
  }

  /** Só depois de um resultado confirmado (ou com o carrinho esvaziado
   * antes de enviar): outra venda, com outra chave. */
  function novaVenda() {
    espera.soltar();
    espera.esperas.esquecerRecusa();
    setLinhas([]);
    setLugares({});
    setModoCliente("balcao");
    setCliente(null);
    setAviso(null);
    setConcluida(null);
    setEsvaziando(false);
    setEnvio(novoEnvio(novaChaveDeFormulario()));
  }

  const n = linhas.length;

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 lg:h-[calc(100dvh-4rem)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">Balcão</h1>
        <SeletorDeVista vista={vista} itens={n} aoTrocar={trocarVista} />
      </div>
      {faixa}

      <div className="lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_clamp(360px,32vw,460px)] lg:gap-5">
        <div className={clsx("lg:block lg:min-h-0", vista === "catalogo" ? "block" : "hidden")}>
          <CatalogoDoBalcao
            tenantId={tenantId}
            posicao={posicao}
            aoMudarPosicao={setPosicao}
            busca={busca}
            aoBuscar={setBusca}
            linhas={linhas}
            lugares={linhas.flatMap((l) => (lugares[l.productId] ? [lugares[l.productId]] : []))}
            desativado={bloqueado}
            aoTocar={tocar}
            aoSomar={somarNaLinha}
            aoDigitarQuantidade={(id, t) => mudarLinhas((atuais) => alterarLinha(atuais, id, { quantidade: t }))}
          />
          {aviso && vista === "catalogo" && (
            <p role="status" className="mt-2 text-sm text-ink lg:hidden">
              {aviso}
            </p>
          )}
          {n > 0 && !concluida && <div aria-hidden="true" className="h-20 lg:hidden" />}
        </div>

        <aside
          aria-label="Carrinho"
          className={clsx(
            "flex-col rounded-[var(--radius-card)] border border-border bg-card lg:flex lg:min-h-0",
            vista === "carrinho" ? "flex" : "hidden",
          )}
          data-testid="carrinho-do-balcao"
        >
          {concluida ? (
            <VendaConcluida
              tenantId={tenantId}
              venda={concluida.venda}
              criada={concluida.criada}
              recebimento={concluida.recebimento}
              podeReceber={podeReceber}
              aoReceber={(p) => setConcluida({ ...concluida, recebimento: p })}
              aoNovaVenda={novaVenda}
            />
          ) : (
            <>
              <CabecalhoDoCarrinho itens={n} podeEsvaziar={!travado} esvaziando={esvaziando} aoPerguntar={setEsvaziando} aoEsvaziar={novaVenda} />
              <BarraDeEsperas
                tenantId={tenantId}
                tipo="PRODUTOS"
                tela={espera}
                podeGuardar={doCliente.ok && corpoDaEsperaDeProdutos(avaliado, doCliente.consumerId, "-") !== null}
                conteudoAtual={n ? `O carrinho atual tem ${n === 1 ? "1 item" : `${n} itens`}.` : null}
                desativado={vendaTravada}
              />
              {aviso && (
                <p role="status" className="mx-3.5 mt-2 text-sm text-ink" data-testid="aviso-do-carrinho">
                  {aviso}
                </p>
              )}
              <div className="lg:min-h-20 lg:flex-1 lg:overflow-y-auto lg:[overflow-anchor:none]">
                {n === 0 ? (
                  <CarrinhoVazio aoIrAoCatalogo={() => trocarVista("catalogo")} />
                ) : (
                  <ul data-testid="carrinho">
                    {avaliado.linhas.map((l) => (
                      <LinhaDoCarrinhoDoBalcao
                        key={l.productId}
                        ref={(el) => {
                          if (el) linhasDoCarrinho.current.set(l.productId, el);
                          else linhasDoCarrinho.current.delete(l.productId);
                        }}
                        linha={l}
                        desativado={travado}
                        podeAlterarPreco={podeEditarPreco}
                        precoComAutorizacao={precisaAutorizacao}
                        aoSomar={(u) => somarNaLinha(l.productId, u)}
                        aoMudar={(m) => mudarLinhas((atuais) => alterarLinha(atuais, l.productId, m))}
                        aoRemover={() => mudarLinhas((atuais) => removerLinha(atuais, l.productId))}
                      />
                    ))}
                  </ul>
                )}
              </div>
              <FechamentoDoBalcao
                tenantId={tenantId}
                cliente={<ClienteDoBalcao tenantId={tenantId} modo={modoCliente} aoTrocarModo={trocarModoCliente} cliente={cliente} aoEscolher={escolherCliente} desativado={travado} podeCadastrar={podeCadastrarCliente} />}
                total={total}
                problemaDoCliente={doCliente.ok ? null : doCliente.problema}
                problema={n > 0 && !travado ? avaliado.problema : null}
                autorizacao={
                  precisaAutorizacao && !travado
                    ? { detalhes: detalhesDaAutorizacao(avaliado.totalCentavos, comPrecoAlterado, executor), escolha, aoMudar: setEscolha }
                    : null
                }
                precisaAutorizacao={precisaAutorizacao}
                envio={envio}
                podeConfirmar={envio.fase !== "enviando" && !espera.ocupada && (vendaTravada || (!avaliado.problema && doCliente.ok && (!precisaAutorizacao || !!aprovacao)))}
                aoConfirmar={() => void confirmar()}
                aoAbrirVersaoAtual={envio.fase === "recusado" && ehEsperaAlterada(envio.resultado) && espera.aberta ? () => void espera.abrirVersaoAtual() : null}
              />
            </>
          )}
        </aside>
      </div>

      {vista === "catalogo" && n > 0 && !concluida && <ResumoMovel total={total} distancia={alturaDaBarra} aoAbrir={() => trocarVista("carrinho")} />}
    </div>
  );
}
