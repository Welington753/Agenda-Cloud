"use client";

// "Criar acesso", a única forma de criar um acesso da equipe nesta tela
// (docs/plans/permissoes-individuais.md, etapa 3, bloco 3): o dono cria o
// login interno do funcionário, define a senha (definitiva, a pessoa entra
// sem troca obrigatória), informa um cargo livre e opcional, liga ou não um
// profissional da Agenda e marca exatamente o que a pessoa pode fazer. O
// vínculo nasce no modelo individual: o papel interno não aparece e o cargo é
// só um nome. Um modelo de acesso (Gerente, Profissional, Recepcionista) só
// preenche uma sugestão na matriz; vale o que estiver marcado ao criar.
//
// Pede a senha do dono (a mesma reautenticação das outras mudanças de
// acesso). A chave do formulário torna o envio idempotente: sem resposta,
// "Conferir" repete o MESMO pedido e o servidor devolve o acesso já criado,
// sem criar outro nem mexer na senha. O servidor confere tudo de novo.
import { useState, type FormEvent } from "react";
import { CircleCheck, History } from "lucide-react";
import { Botao } from "@/components/ui/button";
import { useAcaoSensivel } from "@/components/administracao/reautenticacao";
import { acaoAdministrativa, mensagemDoResultado, novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import { LOGIN_MAXIMO, erroDoUsuario, sugestaoDeUsuario } from "@/lib/equipe/acesso-por-usuario";
import type { AcaoComAutorizacao, PermissaoIndividual, VisaoDaEquipe } from "@/lib/equipe/contratos";
import {
  ajustarAutorizacoes,
  CARGO_MAXIMO,
  ajustarAoProfissional,
  cargoParaEnvio,
  ehAcessoIndividualCriado,
  type AcessoIndividualCriado,
} from "@/lib/equipe/permissoes-individuais";
import { senhaPronta } from "@/lib/equipe/senha-do-acesso";
import { CamposDeSenha } from "./campos-de-senha";
import { EditorIndividual } from "./editor-individual";
import { SeletorDeModelo } from "./seletor-de-modelo";

const CAMPO = "mt-1 min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-card px-3 text-sm";
const SEM_PROFISSIONAL = "";

type Fase =
  | { tipo: "editando"; erro: string | null }
  | { tipo: "enviando" }
  | { tipo: "incerto" }
  | { tipo: "criado"; acesso: AcessoIndividualCriado };

export function CriarAcessoIndividual({
  visao,
  profissionaisLivres,
  profissionalInicial,
  aoConcluir,
  aoCancelar,
}: {
  visao: VisaoDaEquipe & { individualCatalog: NonNullable<VisaoDaEquipe["individualCatalog"]> };
  /** Profissionais ativos sem acesso e sem convite pendente. */
  profissionaisLivres: { id: string; name: string }[];
  profissionalInicial?: string;
  aoConcluir: () => void;
  aoCancelar: () => void;
}) {
  const executarSensivel = useAcaoSensivel();
  const catalogo = visao.individualCatalog;
  const [chave] = useState(novaChaveDeFormulario);
  const [profissionalId, setProfissionalId] = useState(profissionalInicial ?? SEM_PROFISSIONAL);
  const nomeSugerido = (id: string) => (profissionaisLivres.find((p) => p.id === id)?.name ?? "").replace(/^Profissional\s+/i, "");
  const [nome, setNome] = useState(() => nomeSugerido(profissionalInicial ?? ""));
  const [usuario, setUsuario] = useState(() => sugestaoDeUsuario(nome));
  const [usuarioEditado, setUsuarioEditado] = useState(false);
  const [cargo, setCargo] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [marcadas, setMarcadas] = useState<PermissaoIndividual[]>([]);
  const [comAutorizacao, setComAutorizacao] = useState<AcaoComAutorizacao[]>([]);
  const [fase, setFase] = useState<Fase>({ tipo: "editando", erro: null });
  const comProfissional = profissionalId !== SEM_PROFISSIONAL;
  const valem = ajustarAoProfissional(catalogo, marcadas, comProfissional);
  const autorizacoesValem = ajustarAutorizacoes(catalogo, valem, comAutorizacao);
  const problemaDoUsuario = erroDoUsuario(usuario);
  const faltaSenha = !senhaPronta(senha, confirmacao);
  const travado = fase.tipo !== "editando";

  function trocarNome(valor: string) {
    setNome(valor);
    if (!usuarioEditado) setUsuario(sugestaoDeUsuario(valor));
  }

  async function enviar() {
    setFase({ tipo: "enviando" });
    const r = await executarSensivel(() =>
      acaoAdministrativa(`/tenants/${encodeURIComponent(visao.tenant.id)}/team/individual-accounts`, "POST", {
        requestKey: chave,
        name: nome.trim(),
        username: usuario.trim().toLowerCase(),
        password: senha,
        jobTitle: cargoParaEnvio(cargo),
        professionalId: comProfissional ? profissionalId : null,
        granted: valem,
        approval: autorizacoesValem,
      }),
    );
    if (r.tipo === "ok") {
      if (ehAcessoIndividualCriado(r.dados)) {
        // Criado (ou já criado antes): a senha sai da memória da tela.
        setSenha("");
        setConfirmacao("");
        setFase({ tipo: "criado", acesso: r.dados });
      } else setFase({ tipo: "editando", erro: "Resposta inesperada do servidor. Atualize a lista antes de repetir." });
    } else if (r.tipo === "rede") {
      setFase({ tipo: "incerto" });
    } else {
      setFase({ tipo: "editando", erro: mensagemDoResultado(r) });
    }
  }

  function aoEnviar(evento: FormEvent) {
    evento.preventDefault();
    if (travado || problemaDoUsuario || faltaSenha || nome.trim().length < 2) return;
    void enviar();
  }

  if (fase.tipo === "criado") {
    const { acesso } = fase;
    return (
      <div role="status" className="space-y-2 rounded-xl border border-border bg-card p-3 text-sm" data-testid="acesso-individual-criado">
        {acesso.created ? (
          <>
            <p className="flex items-center gap-2 font-semibold">
              <CircleCheck size={16} aria-hidden="true" />
              Acesso criado (login <span data-testid="acesso-criado-usuario">{acesso.username}</span>).
            </p>
            <p className="text-ink-soft">
              A pessoa entra com este login e a senha que você definiu, sem precisar trocar, e vê só o que você liberou. A
              senha não aparece de novo; se ela esquecer, defina outra em “Definir nova senha”.
            </p>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 font-semibold">
              <History size={16} aria-hidden="true" />
              Este acesso já tinha sido criado (login {acesso.username}).
            </p>
            <p className="text-ink-soft">Nada foi criado de novo e a senha dele não mudou.</p>
          </>
        )}
        <Botao type="button" variante="secundaria" className="min-h-11" onClick={aoConcluir}>
          Concluir
        </Botao>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="titulo-criar-individual"
      className="space-y-4 rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-soft)]"
      data-testid="criar-acesso-individual"
    >
      <h2 id="titulo-criar-individual" className="text-base font-semibold text-ink">
        Criar acesso
      </h2>
      <form onSubmit={aoEnviar} className="space-y-4">
        <fieldset disabled={travado} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 text-sm font-medium">
              Nome da pessoa
              <input required minLength={2} maxLength={120} className={CAMPO} value={nome} onChange={(e) => trocarNome(e.target.value)} />
            </label>
            <label className="min-w-0 text-sm font-medium">
              Cargo (opcional)
              <input
                maxLength={CARGO_MAXIMO}
                className={CAMPO}
                value={cargo}
                onChange={(e) => setCargo(e.target.value)}
                placeholder="Ex.: Caixa, Atendente, Estoquista"
                aria-describedby="regra-cargo"
                data-testid="cargo-individual"
              />
            </label>
            <p id="regra-cargo" className="text-xs text-ink-soft sm:col-span-2">
              O cargo é só um nome para você reconhecer a pessoa. Ele não libera nada: vale só o que você marcar abaixo.
            </p>
            <label className="min-w-0 text-sm font-medium">
              Login
              <input
                required
                maxLength={LOGIN_MAXIMO}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className={CAMPO}
                value={usuario}
                onChange={(e) => {
                  setUsuarioEditado(true);
                  setUsuario(e.target.value);
                }}
                aria-describedby="regra-usuario-individual"
              />
            </label>
            <label className="min-w-0 text-sm font-medium">
              Profissional da Agenda (opcional)
              <select
                className={CAMPO}
                value={profissionalId}
                onChange={(e) => {
                  setProfissionalId(e.target.value);
                  if (!nome.trim() && e.target.value) trocarNome(nomeSugerido(e.target.value));
                }}
                aria-describedby="regra-profissional-individual"
              >
                <option value={SEM_PROFISSIONAL}>Nenhum: não atende clientes</option>
                {profissionaisLivres.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <p id="regra-usuario-individual" className="text-xs text-ink-soft">
              {problemaDoUsuario ?? "É com ele que a pessoa entra. Não precisa ser um e-mail real. Único na plataforma."}
            </p>
            <p id="regra-profissional-individual" className="text-xs text-ink-soft">
              Escolha um profissional só se esta pessoa também atende. A própria agenda e as próprias comissões dependem dele.
            </p>
          </div>

          <CamposDeSenha
            senha={senha}
            confirmacao={confirmacao}
            aoMudarSenha={setSenha}
            aoMudarConfirmacao={setConfirmacao}
            prefixo="novo-individual"
          />

          {visao.accessTemplates && visao.accessTemplates.length > 0 && (
            <SeletorDeModelo
              modelos={visao.accessTemplates}
              catalogo={catalogo}
              comProfissional={comProfissional}
              atual={{ marcadas: valem, comAutorizacao: autorizacoesValem }}
              aoAplicar={(s) => {
                setMarcadas(s.marcadas);
                setComAutorizacao(s.comAutorizacao);
              }}
            />
          )}

          <div className="space-y-2">
            <p className="text-sm font-semibold text-ink">Permissões</p>
            <EditorIndividual
              catalogo={catalogo}
              indisponiveis={visao.notYetAvailable ?? []}
              comProfissional={comProfissional}
              marcadas={valem}
              comAutorizacao={autorizacoesValem}
              aoMudar={(novas, autorizacoes) => {
                setMarcadas(novas);
                setComAutorizacao(autorizacoes);
              }}
            />
          </div>
        </fieldset>
        {fase.tipo === "editando" && fase.erro && (
          <p role="alert" className="text-sm text-ink" data-testid="erro-criar-individual">
            {fase.erro}
          </p>
        )}
        {fase.tipo === "incerto" ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>Não foi possível confirmar com o servidor. O acesso pode ter sido criado.</p>
            <Botao type="button" className="min-h-11" onClick={() => void enviar()}>
              Conferir
            </Botao>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Botao
              type="submit"
              className="min-h-11"
              disabled={travado || !!problemaDoUsuario || faltaSenha}
              aria-busy={fase.tipo === "enviando"}
            >
              {fase.tipo === "enviando" ? "Criando..." : "Criar acesso"}
            </Botao>
            <Botao type="button" variante="fantasma" className="min-h-11" onClick={aoCancelar} disabled={fase.tipo === "enviando"}>
              Cancelar
            </Botao>
          </div>
        )}
      </form>
      <p className="text-xs text-ink-soft">
        Sem e-mail e sem convite. A pessoa pode trocar a própria senha depois, em Perfil e segurança. Ocupa uma vaga de
        equipe do plano. Uma permissão retirada depois vale já na próxima ação da pessoa.
      </p>
    </section>
  );
}
