"use client";

// Um acesso de equipe (profissional ou gerente): perfil, situação,
// profissional ligado e as permissões que VALEM agora. As ações aparecem
// conforme a situação; o servidor confere cada uma de novo (vaga,
// profissional ativo, conta bloqueada, permissões que o dono pode dar).
//
// Suspender, reativar, remover, mudar permissões, editar perfil e
// profissional e definir nova senha pedem a senha do dono (useAcaoSensivel, a
// mesma reautenticação da administração).
import { useState } from "react";
import { CircleSlash } from "lucide-react";
import { Badge } from "@/components/ui/badge-base";
import { Botao } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useAcaoSensivel } from "@/components/administracao/reautenticacao";
import { acaoAdministrativa, mensagemDoResultado, type ResultadoAcao } from "@/lib/administracao/api-contas";
import {
  ROTULO_PERFIL,
  type AcessoNaLista,
  type PerfilDaEquipe,
  type PermissaoDaEquipe,
  type VisaoDaEquipe,
} from "@/lib/equipe/contratos";
import { catalogoDoPerfil, mesmasPermissoes, resumoDasPermissoes } from "@/lib/equipe/permissoes";
import { EditorDePermissoes } from "./editor-de-permissoes";
import { DefinirSenha } from "./definir-senha";
import { EditarAcesso } from "./editar-acesso";
import { SituacaoDoAcesso, TEXTO_PERGUNTA, explicacao, type Pergunta } from "./situacao-do-acesso";
import { PainelIndividual } from "./acesso-individual";
import { rotulosDe } from "@/lib/equipe/permissoes-individuais";

export function AcessoEquipe({
  acesso,
  visao,
  profissionaisLivres,
  aoMudar,
}: {
  acesso: AcessoNaLista;
  visao: VisaoDaEquipe;
  /** Profissionais ativos sem acesso e sem convite pendente. */
  profissionaisLivres: { id: string; name: string }[];
  aoMudar: () => void;
}) {
  const executarSensivel = useAcaoSensivel();
  const { notificar } = useToast();
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [editando, setEditando] = useState(false);
  const [editandoAcesso, setEditandoAcesso] = useState(false);
  const [marcadas, setMarcadas] = useState<PermissaoDaEquipe[]>(acesso.grantedPermissions);
  const [individual, setIndividual] = useState<"editar" | "converter" | null>(null);
  const base = `/tenants/${encodeURIComponent(visao.tenant.id)}/team`;
  const deEquipe = acesso.role === "PROFISSIONAL" || acesso.role === "GERENTE" || acesso.role === "RECEPCIONISTA";
  const perfil = (acesso.role === "GERENTE" || acesso.role === "RECEPCIONISTA" ? acesso.role : "PROFISSIONAL") as PerfilDaEquipe;
  const comProfissional = !!acesso.professional;
  const mudou = !mesmasPermissoes(marcadas, acesso.grantedPermissions);
  const efetivas = resumoDasPermissoes(
    catalogoDoPerfil(visao, perfil),
    visao.permissionLabels,
    acesso.grantedPermissions,
  );
  // Permissões individuais: só com a API que as conhece (catálogo e versão).
  const catalogoIndividual = visao.individualCatalog;
  const ehIndividual = acesso.accessModel === "INDIVIDUAL";
  const visaoIndividual = catalogoIndividual ? { ...visao, individualCatalog: catalogoIndividual } : null;
  const podeIndividual = deEquipe && !!visaoIndividual && !!acesso.accessVersion;
  const ocupadoNoIndividual = individual !== null;
  const individuaisQueValem = catalogoIndividual && ehIndividual ? rotulosDe(catalogoIndividual, acesso.individualAccess ?? []) : [];
  const login = acesso.user.hasEmail === false ? `login ${acesso.user.email}` : acesso.user.email;

  function responder(r: ResultadoAcao<unknown>, sucesso: string) {
    if (r.tipo === "ok") {
      setMensagem("");
      notificar(sucesso, "sucesso");
      aoMudar();
    } else setMensagem(mensagemDoResultado(r));
  }

  async function confirmar() {
    if (!pergunta || ocupado) return;
    setOcupado(true);
    const id = encodeURIComponent(acesso.membershipId);
    const chamadas: Record<Pergunta, [() => Promise<ResultadoAcao<unknown>>, string]> = {
      suspender: [() => acaoAdministrativa(`${base}/members/${id}/suspend`, "POST"), "Acesso suspenso."],
      reativar: [() => acaoAdministrativa(`${base}/members/${id}/reactivate`, "POST"), "Acesso reativado."],
      remover: [() => acaoAdministrativa(`${base}/members/${id}`, "DELETE"), "Acesso removido."],
    };
    const [chamada, sucesso] = chamadas[pergunta];
    const r = await executarSensivel(chamada);
    setOcupado(false);
    setPergunta(null);
    responder(r, sucesso);
  }

  async function salvarPermissoes() {
    if (ocupado) return;
    setOcupado(true);
    const r = await executarSensivel(() =>
      acaoAdministrativa(`${base}/members/${encodeURIComponent(acesso.membershipId)}/permissions`, "PUT", {
        expectedGranted: acesso.grantedPermissions,
        granted: marcadas,
      }),
    );
    setOcupado(false);
    if (r.tipo === "ok") setEditando(false);
    responder(r, "Permissões salvas. Valem a partir da próxima ação da pessoa.");
  }

  return (
    <li
      className="space-y-3 rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-soft)]"
      data-testid="acesso-equipe"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-semibold text-ink">{acesso.user.name}</p>
          <p className="break-all text-sm text-ink-soft" data-testid="identificacao-acesso">
            {login}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {ehIndividual ? (
            <>
              <Badge cor="neutro" data-testid="cargo-acesso">
                {acesso.jobTitle || "Sem cargo"}
              </Badge>
              <Badge cor="info" data-testid="modelo-individual">
                Permissões individuais
              </Badge>
            </>
          ) : (
            <Badge cor="neutro" data-testid="perfil-acesso">
              {ROTULO_PERFIL[acesso.role] ?? acesso.role}
            </Badge>
          )}
          <SituacaoDoAcesso situacao={acesso.situation} />
          {acesso.user.status === "SUSPENDED" && (
            <Badge cor="erro">
              <CircleSlash size={14} aria-hidden="true" />
              Conta bloqueada pela plataforma
            </Badge>
          )}
        </div>
      </div>

      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs text-ink-soft">Profissional vinculado</dt>
          <dd className="text-ink" data-testid="profissional-vinculado">
            {acesso.professional
              ? `${acesso.professional.name}${acesso.professional.active ? "" : " (desativado)"}`
              : "Nenhum: não atende clientes"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-ink-soft">Permissões que valem agora</dt>
          <dd className="text-ink" data-testid="permissoes-efetivas">
            {ehIndividual ? (
              individuaisQueValem.length === 0 ? (
                "Nenhuma: só Perfil e segurança e Aparência."
              ) : (
                <ul className="list-disc space-y-0.5 pl-5">
                  {individuaisQueValem.map((linha) => (
                    <li key={linha}>{linha}</li>
                  ))}
                </ul>
              )
            ) : acesso.situation === "PERMISSIONS_PENDING" ? (
              "Nenhuma até você confirmar as permissões abaixo."
            ) : acesso.situation === "LEGACY_ROLE" ? (
              "Nenhuma: papel antigo sem área."
            ) : efetivas.length === 0 ? (
              comProfissional ? "Ver a própria agenda." : "Nenhuma área do estabelecimento."
            ) : (
              <ul className="list-disc space-y-0.5 pl-5">
                {comProfissional && <li>Ver a própria agenda</li>}
                {efetivas.map((linha) => (
                  <li key={linha}>{linha}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
      </dl>

      {acesso.situation === "PERMISSIONS_PENDING" && (
        <p className="text-xs text-ink-soft" data-testid="aviso-gerente-antigo">
          Acesso de gerente anterior à tela de permissões: por segurança, nada foi liberado automaticamente. Marque o que
          esta pessoa pode fazer e salve para confirmar.
        </p>
      )}
      {acesso.professional && !acesso.professional.active && acesso.professional.futureAppointments > 0 && (
        <p className="text-xs text-ink-soft">
          {acesso.professional.futureAppointments} reserva(s) futura(s) do profissional desativado continua(m) na agenda e
          precisam de tratamento.
        </p>
      )}

      {deEquipe && !ehIndividual && !ocupadoNoIndividual && (editando || acesso.situation === "PERMISSIONS_PENDING") && (
        <fieldset className="space-y-3" disabled={ocupado}>
          <legend className="sr-only">Permissões de {acesso.user.name}</legend>
          <EditorDePermissoes
            visao={visao}
            perfil={perfil}
            comProfissional={comProfissional}
            marcadas={marcadas}
            aoMudar={setMarcadas}
            prefixo={acesso.membershipId}
          />
          <div className="flex flex-wrap gap-2">
            <Botao
              type="button"
              className="min-h-11"
              disabled={!mudou && acesso.situation !== "PERMISSIONS_PENDING"}
              onClick={() => void salvarPermissoes()}
            >
              {acesso.situation === "PERMISSIONS_PENDING" ? "Confirmar permissões" : "Salvar permissões"}
            </Botao>
            {editando && (
              <Botao
                type="button"
                variante="fantasma"
                className="min-h-11"
                onClick={() => {
                  setMarcadas(acesso.grantedPermissions);
                  setEditando(false);
                }}
              >
                Cancelar
              </Botao>
            )}
          </div>
        </fieldset>
      )}

      {podeIndividual && visaoIndividual && individual && (
        <PainelIndividual
          modo={individual}
          visao={visaoIndividual}
          acesso={acesso}
          profissionaisLivres={profissionaisLivres}
          aoFechar={() => setIndividual(null)}
          aoConcluir={(texto) => {
            setIndividual(null);
            notificar(texto, "sucesso");
            aoMudar();
          }}
        />
      )}

      {deEquipe && !ehIndividual && editandoAcesso && (
        <EditarAcesso
          visao={visao}
          acesso={acesso}
          profissionaisLivres={profissionaisLivres}
          aoCancelar={() => setEditandoAcesso(false)}
          aoConcluir={() => {
            setEditandoAcesso(false);
            notificar("Acesso alterado. Vale a partir da próxima ação da pessoa.", "sucesso");
            aoMudar();
          }}
        />
      )}

      {deEquipe && (
        <div className="flex flex-wrap gap-2">
          {ehIndividual && podeIndividual && !ocupadoNoIndividual && (
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setIndividual("editar")}>
              Editar acesso
            </Botao>
          )}
          {!ehIndividual && podeIndividual && !editando && !editandoAcesso && !ocupadoNoIndividual && (
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setIndividual("converter")}>
              Passar para permissões individuais
            </Botao>
          )}
          {!ehIndividual && !ocupadoNoIndividual && !editando && !editandoAcesso && acesso.situation !== "PERMISSIONS_PENDING" && (
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setEditando(true)}>
              Editar permissões
            </Botao>
          )}
          {!ehIndividual && !ocupadoNoIndividual && !editando && !editandoAcesso && (
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setEditandoAcesso(true)}>
              Editar perfil e profissional
            </Botao>
          )}
          {acesso.status === "ACTIVE" ? (
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setPergunta("suspender")}>
              Suspender acesso
            </Botao>
          ) : (
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setPergunta("reativar")}>
              Reativar acesso
            </Botao>
          )}
          <Botao type="button" variante="fantasma" className="min-h-11" onClick={() => setPergunta("remover")}>
            Remover acesso
          </Botao>
        </div>
      )}
      {acesso.canResetTemporaryPassword ? (
        <DefinirSenha tenantId={visao.tenant.id} acesso={acesso} />
      ) : (
        deEquipe && (
          <p className="text-xs text-ink-soft">
            Esta conta entra por e-mail ou também trabalha em outro lugar: a senha dela não é só deste estabelecimento. A
            recuperação é pela administração da plataforma.
          </p>
        )
      )}
      {mensagem && (
        <p role="status" className="text-sm text-ink-soft" data-testid="mensagem-acesso">
          {mensagem}
        </p>
      )}

      <Modal
        aberto={pergunta !== null}
        aoFechar={() => !ocupado && setPergunta(null)}
        titulo={pergunta ? TEXTO_PERGUNTA[pergunta].titulo : ""}
        rodape={
          <>
            <Botao variante="secundaria" onClick={() => setPergunta(null)} disabled={ocupado} className="min-h-11">
              Cancelar
            </Botao>
            <Botao
              variante={pergunta && TEXTO_PERGUNTA[pergunta].perigo ? "perigo" : "primaria"}
              onClick={() => void confirmar()}
              disabled={ocupado}
              className="min-h-11"
            >
              {pergunta ? TEXTO_PERGUNTA[pergunta].botao : ""}
            </Botao>
          </>
        }
      >
        {pergunta && <p>{explicacao(pergunta, acesso)}</p>}
      </Modal>
    </li>
  );
}
