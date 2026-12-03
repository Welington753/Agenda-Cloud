"use client";

// Cadastro rápido de cliente no Balcão (docs/plans/pdv-balcao.md, seção 3.5),
// dentro da escolha de cliente, sem sair para Clientes. Só aparece para quem
// tem a área CLIENTES_GERENCIAR; quem recusa é a API (o mesmo POST da tela de
// Clientes, com a mesma validação e a mesma regra de duplicidade).
//
// - Nome obrigatório; telefone e CPF/CNPJ opcionais (vazio nunca é inválido).
// - "Salvar e vincular": vincula pelo ID devolvido; o carrinho, os preços, as
//   quantidades e a rolagem não mudam (o estado é do Balcão).
// - Uma chave de pedido por formulário aberto: o reenvio devolve o mesmo
//   cadastro, nunca outro. Duplo clique não envia duas vezes.
// - Sem resposta: os campos travam e só resta "Enviar de novo" (a MESMA chave
//   com os MESMOS dados) ou "Cancelar"; nenhum cliente é vinculado sem a
//   confirmação do servidor.
// - Telefone ou CPF/CNPJ de cadastro existente: a tela mostra esse cadastro
//   (nome e final do telefone) para "Usar este"; no telefone, também "É outra
//   pessoa". Nome igual nunca une cadastros.
// - "Cancelar" não cria cliente nem confirma a venda.
import { useRef, useState, type FormEvent } from "react";
import { UserRound } from "lucide-react";
import { Botao } from "@/components/ui/button";
import { novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import type { ClienteReal } from "@/lib/api/appointments-api";
import { cadastrarCliente, type FalhaClientesReal } from "@/lib/api/consumers-api";
import type { ClienteDaBusca } from "@/lib/api/vendas-api";
import { clienteParaVinculo } from "@/lib/balcao/cadastro-rapido";
import { mensagemFalhaCadastro, paraDadosCliente, validarCliente, type ErrosCliente, type FormularioCliente } from "@/lib/clientes/cadastro";
import { rotuloDoCliente } from "@/lib/vendas/apresentacao";

const CAMPO =
  "min-h-11 w-full rounded-[var(--radius-control)] border bg-card px-3 text-base text-ink placeholder:text-ink-soft focus-visible:outline-2 focus-visible:outline-focus read-only:bg-paper-muted sm:text-sm";

export function CadastroRapidoDoCliente({
  tenantId,
  nomeInicial,
  aoVincular,
  aoCancelar,
}: {
  tenantId: string;
  nomeInicial: string;
  aoVincular: (cliente: ClienteDaBusca) => void;
  aoCancelar: () => void;
}) {
  const [campos, setCampos] = useState<FormularioCliente>({ nome: nomeInicial, whatsapp: "", email: "", documento: "" });
  const [erros, setErros] = useState<ErrosCliente>({});
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<FalhaClientesReal | null>(null);
  const chave = useRef(novaChaveDeFormulario());
  const emVoo = useRef(false);
  // Depois de um envio sem resposta, só o MESMO conteúdo pode ser reenviado.
  const incerto = falha?.tipo === "falha_comunicacao";

  async function salvar(outraPessoa: boolean) {
    if (emVoo.current) return;
    const validacao = validarCliente(campos, { telefoneOpcional: true });
    setErros(validacao);
    if (Object.keys(validacao).length > 0) return;
    emVoo.current = true;
    setEnviando(true);
    setFalha(null);
    const r = await cadastrarCliente(tenantId, {
      ...paraDadosCliente(campos),
      requestKey: chave.current,
      ...(outraPessoa ? { outraPessoa: true as const } : {}),
    });
    emVoo.current = false;
    setEnviando(false);
    if (r.ok) aoVincular(clienteParaVinculo(r.dados));
    else setFalha(r.falha);
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    void salvar(false);
  }

  function mudar(campo: keyof FormularioCliente, valor: string) {
    setCampos((atual) => ({ ...atual, [campo]: valor }));
    // Outro conteúdo, outro envio: a recusa anterior deixa de valer.
    if (falha && falha.tipo !== "falha_comunicacao") setFalha(null);
  }

  function campo(id: "nome" | "whatsapp" | "documento", rotulo: string, extra: { inputMode?: "tel" | "text"; autoFocus?: boolean } = {}) {
    const idCampo = `balcao-cliente-${id}`;
    return (
      <div>
        <label htmlFor={idCampo} className="mb-1 block text-sm font-medium text-ink">
          {rotulo}
        </label>
        <input
          id={idCampo}
          className={`${CAMPO} ${erros[id] ? "border-[color:var(--color-danger)]" : "border-border-control"}`}
          value={campos[id] ?? ""}
          maxLength={id === "nome" ? 120 : 30}
          autoComplete="off"
          inputMode={extra.inputMode}
          autoFocus={extra.autoFocus}
          readOnly={incerto || enviando}
          onChange={(e) => mudar(id, e.target.value)}
          aria-invalid={erros[id] ? true : undefined}
          aria-describedby={erros[id] ? `${idCampo}-erro` : undefined}
          data-testid={`cadastro-rapido-${id}`}
        />
        {erros[id] && (
          <p id={`${idCampo}-erro`} className="mt-1 text-xs text-[color:var(--color-danger)]">
            {erros[id]}
          </p>
        )}
      </div>
    );
  }

  const existentes: ClienteReal[] =
    falha && (falha.tipo === "duplicado" || falha.tipo === "documento_em_uso") ? (falha.cadastros ?? []) : [];

  return (
    <form onSubmit={enviar} noValidate className="space-y-2.5 rounded-[var(--radius-control)] border border-border bg-paper-muted p-3" data-testid="cadastro-rapido-cliente">
      <p className="text-sm font-semibold text-ink">Cadastrar cliente</p>
      {campo("nome", "Nome", { autoFocus: true })}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        {campo("whatsapp", "Telefone (opcional)", { inputMode: "tel" })}
        {campo("documento", "CPF/CNPJ (opcional)")}
      </div>

      {falha && (
        <div className="space-y-2" data-testid="cadastro-rapido-falha">
          <p role="alert" className="text-sm text-[color:var(--color-danger)]">
            {incerto
              ? "A conexão caiu antes de o servidor confirmar. Envie de novo: o mesmo envio nunca cria outro cadastro."
              : mensagemFalhaCadastro(falha)}
          </p>
          {existentes.length > 0 && (
            <ul className="space-y-1" data-testid="cadastros-existentes">
              {existentes.map((c) => {
                const vinculo = clienteParaVinculo(c);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-sm text-ink hover:bg-paper-muted focus-visible:outline-2 focus-visible:outline-focus"
                      onClick={() => aoVincular(vinculo)}
                      data-testid="usar-cadastro-existente"
                    >
                      <UserRound size={16} aria-hidden="true" className="shrink-0 text-ink-soft" />
                      <span className="min-w-0 flex-1 break-words">{rotuloDoCliente(vinculo)}</span>
                      <span className="shrink-0 font-semibold text-[color:var(--color-accent-hover)]">Usar este</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {falha.tipo === "duplicado" && (
            <Botao type="button" variante="secundaria" tamanho="sm" className="min-h-11" disabled={enviando} onClick={() => void salvar(true)} data-testid="cadastro-outra-pessoa">
              É outra pessoa no mesmo telefone: cadastrar assim mesmo
            </Botao>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Botao type="submit" className="min-h-11" disabled={enviando} aria-busy={enviando} data-testid="salvar-e-vincular">
          {enviando ? "Salvando..." : incerto ? "Enviar de novo" : "Salvar e vincular"}
        </Botao>
        <Botao type="button" variante="secundaria" className="min-h-11" disabled={enviando} onClick={aoCancelar} data-testid="cancelar-cadastro-rapido">
          Cancelar
        </Botao>
      </div>
    </form>
  );
}
