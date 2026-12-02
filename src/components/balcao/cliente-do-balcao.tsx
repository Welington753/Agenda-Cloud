"use client";

// Cliente do Balcão, opcional e compacto no rodapé do carrinho: "Sem cliente"
// com "Vincular cliente"; a busca limitada (nome ou final do telefone) e a
// escolha por TOQUE num resultado. O texto digitado nunca escolhe ninguém,
// nem com um resultado só. Com a busca aberta e nada tocado, a venda não
// confirma (nunca vira venda sem cliente sozinha): "Cancelar" volta a "Sem
// cliente". As regras são as da nova venda (lib/vendas/apresentacao.ts).
// Quem pode cadastrar clientes (área CLIENTES_GERENCIAR) vê "Cadastrar
// cliente" também quando a busca não acha ninguém (cadastro-rapido-cliente.tsx).
import { useEffect, useState } from "react";
import clsx from "clsx";
import { Search, UserPlus, UserRound } from "lucide-react";
import { Botao } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { caminhoBuscaDeClientes, ehBuscaDeClientes, type ClienteDaBusca } from "@/lib/api/vendas-api";
import { nomeSugerido } from "@/lib/balcao/cadastro-rapido";
import { buscaDeClientePronta, clienteTocado, idsComNomeRepetido, rotuloDoCliente, type ModoDoCliente } from "@/lib/vendas/apresentacao";
import { CadastroRapidoDoCliente } from "./cadastro-rapido-cliente";

const LINK = "inline-flex min-h-11 items-center px-2 text-sm font-semibold text-[color:var(--color-accent-hover)] underline disabled:text-ink-soft lg:min-h-9";

export function ClienteDoBalcao({
  tenantId,
  modo,
  aoTrocarModo,
  cliente,
  aoEscolher,
  desativado,
  podeCadastrar,
}: {
  tenantId: string;
  modo: ModoDoCliente;
  aoTrocarModo: (modo: ModoDoCliente) => void;
  cliente: ClienteDaBusca | null;
  aoEscolher: (cliente: ClienteDaBusca | null) => void;
  desativado: boolean;
  podeCadastrar: boolean;
}) {
  const [busca, setBusca] = useState("");
  const [cadastrando, setCadastrando] = useState(false);
  const [consulta, setConsulta] = useState("");
  useEffect(() => {
    const espera = setTimeout(() => setConsulta(busca.trim()), 350);
    return () => clearTimeout(espera);
  }, [busca]);
  const aberta = modo === "cliente" && !cliente;
  const pronta = aberta && buscaDeClientePronta(consulta);
  const { estado } = useLeituraPlataforma(pronta ? caminhoBuscaDeClientes(tenantId, consulta) : null, ehBuscaDeClientes);
  const resultados = estado.status === "pronto" ? estado.dados.consumers : [];
  const repetidos = idsComNomeRepetido(resultados);

  if (aberta && cadastrando) {
    return (
      <div data-testid="escolha-de-cliente">
        <CadastroRapidoDoCliente
          tenantId={tenantId}
          nomeInicial={nomeSugerido(busca)}
          aoVincular={(c) => {
            setCadastrando(false);
            aoEscolher(c);
          }}
          aoCancelar={() => setCadastrando(false)}
        />
      </div>
    );
  }

  if (!aberta) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-2 text-sm" data-testid="escolha-de-cliente">
        <span className="min-w-0 truncate">
          <span className="text-ink-soft">Cliente: </span>
          {cliente ? (
            <b className="text-[color:var(--color-accent-hover)]" data-testid="cliente-escolhido">
              {rotuloDoCliente(cliente)}
            </b>
          ) : (
            <span className="text-ink" data-testid="sem-cliente">
              Sem cliente
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center">
          {cliente ? (
            <>
              <button type="button" className={LINK} disabled={desativado} onClick={() => aoEscolher(null)} aria-label="Trocar cliente">
                Trocar
              </button>
              <button type="button" className={LINK} disabled={desativado} onClick={() => aoTrocarModo("balcao")} aria-label="Remover cliente da venda">
                Remover
              </button>
            </>
          ) : (
            <Botao type="button" variante="secundaria" tamanho="sm" className="min-h-11 lg:min-h-9" disabled={desativado} onClick={() => aoTrocarModo("cliente")} data-testid="vincular-cliente">
              Vincular cliente
            </Botao>
          )}
        </span>
      </div>
    );
  }

  return (
    <fieldset disabled={desativado} className="space-y-2" data-testid="escolha-de-cliente">
      <div className="flex items-center justify-between gap-2">
        <legend className="text-sm font-semibold text-ink">Vincular cliente</legend>
        <button type="button" className={LINK} onClick={() => aoTrocarModo("balcao")} data-testid="cancelar-cliente">
          Cancelar
        </button>
      </div>
      <div className="relative">
        <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft" />
        <input
          aria-label="Procurar cliente"
          className="min-h-11 w-full rounded-[var(--radius-control)] border border-border-control bg-card pr-3 pl-9 text-base text-ink placeholder:text-ink-soft focus-visible:outline-2 focus-visible:outline-focus sm:text-sm"
          value={busca}
          maxLength={80}
          autoComplete="off"
          autoFocus
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Nome ou final do telefone"
        />
      </div>
      {!buscaDeClientePronta(busca) && <p className="text-xs text-ink-soft">Digite 2 letras ou mais e toque num resultado. Digitar o nome não vincula.</p>}
      {pronta && estado.status === "carregando" && <Skeleton className="h-11 w-full" />}
      {pronta && estado.status === "erro" && (
        <p role="alert" className="text-sm text-ink">
          Não foi possível procurar clientes agora.
        </p>
      )}
      {pronta && estado.status === "pronto" && resultados.length === 0 && (
        <p className="text-sm text-ink-soft" data-testid="sem-clientes">
          {podeCadastrar ? "Nenhum cliente ativo encontrado. Cadastre o cliente ou cancele para vender sem cliente." : "Nenhum cliente ativo encontrado. Cancele para vender sem cliente."}
        </p>
      )}
      {resultados.length > 0 && (
        <>
          {repetidos.size > 0 && (
            <p className="text-xs text-ink-soft" data-testid="aviso-nomes-iguais">
              Há cadastros com o mesmo nome. Confira o final do telefone antes de escolher.
            </p>
          )}
          <ul className="max-h-48 space-y-1 overflow-y-auto" data-testid="resultados-cliente">
            {resultados.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className={clsx(
                    "flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 text-left text-sm text-ink hover:bg-paper-muted",
                    repetidos.has(r.id) ? "border-[color:var(--color-warning)]" : "border-border",
                  )}
                  onClick={() => {
                    const tocado = clienteTocado(resultados, r.id);
                    if (tocado) aoEscolher(tocado);
                  }}
                  data-testid="resultado-cliente"
                >
                  <UserRound size={16} aria-hidden="true" className="shrink-0 text-ink-soft" />
                  <span className="min-w-0 break-words">{rotuloDoCliente(r)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {podeCadastrar && (
        <Botao type="button" variante="secundaria" tamanho="sm" className="min-h-11 lg:min-h-9" onClick={() => setCadastrando(true)} data-testid="cadastrar-cliente">
          <UserPlus size={16} aria-hidden="true" />
          Cadastrar cliente
        </Botao>
      )}
    </fieldset>
  );
}
