"use client";

// Catálogo do Balcão (docs/plans/pdv-balcao.md, seções 3.1 e 9): busca em
// todas as categorias, trilha, blocos de categoria e subcategoria e os
// produtos. No computador, grade com rolagem própria; no celular, lista na
// rolagem da página, com a quantidade ajustável na linha do produto que já
// está no carrinho. A navegação nunca mexe no carrinho.
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, PackageSearch, Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge-base";
import { Botao } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import {
  caminhoDasCategoriasDoBalcao,
  caminhoDoCatalogoDoBalcao,
  ehCatalogoDoBalcao,
  ehCategoriasDoBalcao,
  type ProdutoDoBalcao,
} from "@/lib/api/balcao-api";
import { semPrecoDeVenda } from "@/lib/balcao/carrinho";
import {
  caminhoDoProduto,
  caminhoNoCatalogo,
  chaveDaPosicao,
  vistaDoCatalogo,
  voltarUmNivel,
  type LugarNoCarrinho,
  type PosicaoNoCatalogo,
} from "@/lib/balcao/navegacao";
import { formatarQuantidade } from "@/lib/estoque/quantidade";
import { formatarMoeda } from "@/lib/format";
import type { LinhaDoCarrinho } from "@/lib/vendas/carrinho";
import { Contador } from "./contador";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

// Cartões de categoria, subcategoria e produto (prévia aprovada em 02/12/2026):
// azul-claro com borda azul e texto escuro nos temas claros, azul discreto no
// escuro, sobre o fundo do catálogo de sempre. Só os tokens `--color-balcao-*`
// de globals.css, definidos em todos os temas: o tema troca a paleta, nunca a
// estrutura (lib/aparencia).
const CARTAO =
  "rounded-[10px] border text-[color:var(--color-balcao-cartao-texto)] shadow-[var(--shadow-balcao-cartao)] transition-colors";
const COMUM =
  "border-[color:var(--color-balcao-cartao-borda)] bg-[color:var(--color-balcao-cartao)] hover:border-[color:var(--color-balcao-cartao-borda-hover)] hover:bg-[color:var(--color-balcao-cartao-hover)]";
/** Já no carrinho: fundo mais intenso e borda azul forte (dupla). */
const NO_CARRINHO =
  "border-[color:var(--color-balcao-cartao-forte)] bg-[color:var(--color-balcao-cartao-ativo)] shadow-[inset_0_0_0_1px_var(--color-balcao-cartao-forte)]";
/** Foco pelo teclado: contorno azul forte afastado do cartão. */
const FOCO = "outline-offset-2 outline-[color:var(--color-balcao-cartao-forte)]";
/** Contador sobre o cartão (quantidade ou "N no carrinho"). */
const SELO = "rounded-full bg-[color:var(--color-balcao-cartao-forte)] font-bold text-[color:var(--color-balcao-cartao-forte-texto)]";

export function CatalogoDoBalcao({
  tenantId,
  posicao,
  aoMudarPosicao,
  busca,
  aoBuscar,
  linhas,
  lugares,
  desativado,
  aoTocar,
  aoSomar,
  aoDigitarQuantidade,
}: {
  tenantId: string;
  posicao: PosicaoNoCatalogo;
  aoMudarPosicao: (p: PosicaoNoCatalogo) => void;
  busca: string;
  aoBuscar: (texto: string) => void;
  linhas: readonly LinhaDoCarrinho[];
  lugares: readonly LugarNoCarrinho[];
  desativado: boolean;
  aoTocar: (p: ProdutoDoBalcao) => void;
  aoSomar: (productId: string, unidades: number) => void;
  aoDigitarQuantidade: (productId: string, texto: string) => void;
}) {
  const categorias = useLeituraPlataforma(caminhoDasCategoriasDoBalcao(tenantId), ehCategoriasDoBalcao);
  const lista = categorias.estado.status === "pronto" ? categorias.estado.dados.categories : [];
  const vista = vistaDoCatalogo(posicao, lista, busca, lugares);
  const filtro = vista.tipo === "blocos" ? null : vista.filtro;
  const produtos = useLeituraPlataforma(filtro ? caminhoDoCatalogoDoBalcao(tenantId, filtro) : null, ehCatalogoDoBalcao);
  const campo = useRef<HTMLInputElement>(null);

  // Rolagem guardada por nível: voltar devolve a pessoa onde estava.
  const grade = useRef<HTMLDivElement>(null);
  const rolagens = useRef(new Map<string, number>());
  const chave = chaveDaPosicao(posicao, busca);
  useLayoutEffect(() => {
    const el = grade.current;
    if (el) el.scrollTop = rolagens.current.get(chave) ?? 0;
  }, [chave]);

  // "/" leva à busca (computador), fora de um campo de texto.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || alvo?.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      campo.current?.focus();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);

  const trilha = caminhoNoCatalogo(posicao, lista);
  const naRaiz = trilha.length === 1;
  let corpo: ReactNode;
  if (categorias.estado.status === "carregando" || (filtro && produtos.estado.status === "carregando")) {
    corpo = <Skeleton className="h-28 w-full" />;
  } else if (categorias.estado.status === "erro" || (filtro && produtos.estado.status === "erro")) {
    const permissao = categorias.estado.status === "erro" ? categorias.estado.motivo === "permissao" : produtos.estado.status === "erro" && produtos.estado.motivo === "permissao";
    corpo = (
      <div role="alert" className="space-y-2 p-1 text-sm text-ink">
        <p>{permissao ? "Novas vendas não estão disponíveis para sua conta neste estabelecimento agora." : "Não foi possível carregar os produtos."}</p>
        <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => (categorias.estado.status === "erro" ? categorias.recarregar() : produtos.recarregar())}>
          Tentar novamente
        </Botao>
      </div>
    );
  } else if (vista.tipo === "blocos") {
    corpo =
      vista.blocos.length === 0 ? (
        <Vazio>Nenhum produto à venda. Os produtos vêm do Estoque, com finalidade Venda ou Ambos.</Vazio>
      ) : (
        <ul className="grid gap-2.5 lg:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]" data-testid="blocos-do-catalogo">
          {vista.blocos.map((b) => (
            <li key={`${b.destino.categoriaId}:${b.destino.subcategoria}`}>
              <button
                type="button"
                onClick={() => aoMudarPosicao(b.destino)}
                className={clsx(
                  CARTAO,
                  "flex min-h-14 w-full items-center gap-2 p-3 text-left lg:min-h-[92px] lg:flex-col lg:items-start",
                  FOCO,
                  "focus-visible:outline-2",
                  b.tracejado && "border-dashed",
                  b.noCarrinho > 0 ? NO_CARRINHO : COMUM,
                )}
                data-testid="bloco-do-catalogo"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug font-semibold break-words" data-testid="nome-do-bloco">{b.nome}</span>
                  {b.detalhes.length > 0 && <span className="block text-xs break-words text-ink-soft">{b.detalhes.join(" · ")}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs text-ink-soft lg:mt-auto">
                  {plural(b.produtos, "produto", "produtos")}
                  {b.noCarrinho > 0 && <span className={clsx(SELO, "px-2 leading-5")}>{b.noCarrinho} no carrinho</span>}
                </span>
                <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-ink-soft lg:hidden" />
              </button>
            </li>
          ))}
        </ul>
      );
  } else {
    const dados = produtos.estado.status === "pronto" ? produtos.estado.dados : null;
    corpo =
      !dados || dados.products.length === 0 ? (
        <Vazio>{vista.tipo === "busca" ? `Nenhum produto com “${busca.trim()}”.` : "Nenhum produto disponível aqui."}</Vazio>
      ) : (
        <>
          <ul className="grid gap-2.5 lg:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]" data-testid="catalogo">
            {dados.products.map((p) => (
              <ProdutoNoCatalogo
                key={p.id}
                produto={p}
                comCaminho={vista.tipo === "busca"}
                linha={linhas.find((l) => l.productId === p.id) ?? null}
                bloqueado={semPrecoDeVenda(p)}
                desativado={desativado}
                aoTocar={() => aoTocar(p)}
                aoSomar={(n) => aoSomar(p.id, n)}
                aoDigitar={(t) => aoDigitarQuantidade(p.id, t)}
              />
            ))}
          </ul>
          {dados.nextCursor && (
            <p className="mt-3 text-xs text-ink-soft">Mostrando os primeiros produtos. Escolha uma subcategoria ou busque pelo nome para achar outros.</p>
          )}
        </>
      );
  }

  return (
    <section aria-label="Catálogo" className="flex min-h-0 flex-col lg:h-full lg:rounded-[var(--radius-card)] lg:border lg:border-border lg:bg-card">
      <div className="lg:border-b lg:border-border lg:p-3.5">
        <div className="relative">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft" />
          <input
            ref={campo}
            type="search"
            aria-label="Buscar produto"
            className="min-h-11 w-full rounded-[var(--radius-control)] border border-border-control bg-card pr-3 pl-9 text-base text-ink placeholder:text-ink-soft focus-visible:outline-2 focus-visible:outline-focus sm:text-sm"
            value={busca}
            maxLength={80}
            autoComplete="off"
            onChange={(e) => aoBuscar(e.target.value)}
            placeholder="Buscar produto pelo nome"
            data-testid="busca-do-balcao"
          />
        </div>
      </div>
      <nav aria-label="Caminho no catálogo" className="flex min-h-11 flex-wrap items-center gap-x-1.5 gap-y-1 py-2 text-sm lg:border-b lg:border-border lg:px-3.5">
        {busca.trim() ? (
          <>
            <span className="text-ink-soft">Busca em todas as categorias</span>
            <button type="button" className="ml-auto min-h-11 px-2 font-semibold text-[color:var(--color-accent-hover)] underline" onClick={() => aoBuscar("")}>
              Limpar busca
            </button>
          </>
        ) : naRaiz ? (
          <span aria-current="location" className="font-semibold text-ink">
            Categorias
          </span>
        ) : (
          <>
            <Botao type="button" variante="secundaria" tamanho="sm" className="mr-1 min-h-11" onClick={() => aoMudarPosicao(voltarUmNivel(posicao, lista))} data-testid="voltar-catalogo">
              <ChevronLeft size={16} aria-hidden="true" />
              Voltar
            </Botao>
            {trilha.map((passo, i) => (
              <span key={`${passo.rotulo}-${i}`} className="inline-flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true" className="text-ink-soft">›</span>}
                {passo.destino ? (
                  <button type="button" className="min-h-11 rounded px-1 font-semibold text-[color:var(--color-accent-hover)] underline" onClick={() => aoMudarPosicao(passo.destino!)}>
                    {passo.rotulo}
                  </button>
                ) : (
                  <span aria-current="location" className="font-bold break-words text-ink">
                    {passo.rotulo}
                  </span>
                )}
              </span>
            ))}
          </>
        )}
      </nav>
      <div
        ref={grade}
        onScroll={(e) => rolagens.current.set(chave, e.currentTarget.scrollTop)}
        className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:p-3 lg:[overflow-anchor:none]"
        data-testid="grade-do-catalogo"
      >
        {corpo}
        <p className="mt-3 text-xs text-ink-soft">A disponibilidade é só indicação: a quantidade é conferida no estoque quando a venda é confirmada.</p>
      </div>
    </section>
  );
}

function Vazio({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm text-ink-soft" data-testid="catalogo-vazio">
      <PackageSearch size={16} aria-hidden="true" className="shrink-0" />
      {children}
    </p>
  );
}

function ProdutoNoCatalogo({
  produto: p,
  comCaminho,
  linha,
  bloqueado,
  desativado,
  aoTocar,
  aoSomar,
  aoDigitar,
}: {
  produto: ProdutoDoBalcao;
  comCaminho: boolean;
  linha: LinhaDoCarrinho | null;
  bloqueado: boolean;
  desativado: boolean;
  aoTocar: () => void;
  aoSomar: (unidades: number) => void;
  aoDigitar: (texto: string) => void;
}) {
  const noCarrinho = linha !== null;
  return (
    <li
      className={clsx(
        CARTAO,
        "relative flex items-center gap-3 p-3 lg:min-h-[112px] lg:flex-col lg:items-stretch lg:gap-1.5",
        // Foco pelo teclado no botão do cartão também marca o cartão.
        FOCO,
        "has-[button:focus-visible]:outline-2",
        noCarrinho ? NO_CARRINHO : COMUM,
      )}
      data-testid="produto-venda"
      data-no-carrinho={noCarrinho || undefined}
    >
      {noCarrinho && (
        <span aria-hidden="true" className={clsx(SELO, "absolute -top-2 -right-2 hidden min-w-6 px-1.5 text-center text-xs leading-6 lg:block")}>
          {linha.quantidade}
        </span>
      )}
      <div className="min-w-0 flex-1">
        {comCaminho && <p className="mb-0.5 text-[11px] text-ink-soft">{caminhoDoProduto(p)}</p>}
        <p className="line-clamp-3 text-[15px] leading-snug font-semibold break-words">{p.name}</p>
        {p.salePriceCents !== null && (
          <p className="mt-1 text-base leading-tight font-bold tabular-nums" data-testid="preco-do-produto">
            {formatarMoeda(p.salePriceCents)} <span className="text-xs font-normal text-ink-soft">/ {p.unit}</span>
          </p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
          {noCarrinho && <span className={clsx(SELO, "px-2 text-xs leading-5 lg:hidden")}>No carrinho</span>}
          {!p.available ? (
            <Badge cor="aviso">Sem saldo</Badge>
          ) : p.balanceMilli !== undefined ? (
            <span className="text-xs text-ink-soft">Disponível: {formatarQuantidade(p.balanceMilli, p.unit)}</span>
          ) : (
            // Quem não consulta o estoque vê só a indicação, nunca o número.
            <span className="text-xs text-ink-soft">Disponível</span>
          )}
          {bloqueado && <Badge cor="neutro">Sem preço de venda</Badge>}
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-end lg:mt-auto">
        {noCarrinho && (
          <span className="lg:hidden">
            <Contador linha={linha} desativado={desativado} aoSomar={aoSomar} aoDigitar={aoDigitar} idPrefixo="cat" />
          </span>
        )}
        {/* No celular, o produto já no carrinho mostra só a quantidade. */}
        <span className={noCarrinho ? "hidden lg:block" : "block"}>
          <Botao
            type="button"
            className="min-h-11 min-w-11 px-0"
            disabled={desativado || bloqueado}
            onClick={aoTocar}
            aria-label={noCarrinho ? `Adicionar mais ${p.name} (${linha.quantidade} no carrinho)` : `Adicionar ${p.name}`}
          >
            <Plus size={18} aria-hidden="true" />
          </Botao>
        </span>
      </div>
    </li>
  );
}
