"use client";

// Edição de um acesso com PERMISSÕES INDIVIDUAIS e conversão de um acesso do
// modelo anterior (docs/plans/permissoes-individuais.md, etapa 3, bloco 3).
//
// - Editar: cargo, profissional da Agenda ligado e o conjunto final de
//   permissões. Trocar só o cargo não muda nenhuma permissão. Abre com
//   exatamente as permissões salvas, sem modelo; escolher um modelo só troca a
//   seleção (com confirmação e diferenças) e nada é gravado antes de salvar.
// - A conversão não oferece modelo: parte do que vale hoje.
// - Converter: parte do acesso que VALE HOJE (calculado pelo servidor, sem as
//   linhas que o perfil antigo ignorava), mostra o que entra e o que sai e só
//   grava com a confirmação explícita do dono. O profissional não muda aqui.
//
// As duas mandam a versão do acesso que a tela leu: se outra tela mudou o
// acesso nesse meio-tempo, o servidor recusa (409) sem gravar e a tela pede
// para atualizar. Pedem a senha do dono; o servidor confere tudo de novo.
import { useState, type FormEvent } from "react";
import { Botao } from "@/components/ui/button";
import { useAcaoSensivel } from "@/components/administracao/reautenticacao";
import { acaoAdministrativa, mensagemDoResultado } from "@/lib/administracao/api-contas";
import type { AcaoComAutorizacao, AcessoNaLista, ItemDoCatalogoIndividual, PermissaoIndividual, VisaoDaEquipe } from "@/lib/equipe/contratos";
import {
  ajustarAutorizacoes,
  CARGO_MAXIMO,
  ajustarAoProfissional,
  cargoParaEnvio,
  cargoSugerido,
  diferencas,
  mesmoConjunto,
  rotulosDe,
} from "@/lib/equipe/permissoes-individuais";
import { EditorIndividual } from "./editor-individual";
import { SeletorDeModelo } from "./seletor-de-modelo";

const CAMPO = "mt-1 min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-card px-3 text-sm";
const SEM_PROFISSIONAL = "";

function Diferencas({ catalogo, antes, depois }: { catalogo: readonly ItemDoCatalogoIndividual[]; antes: readonly PermissaoIndividual[]; depois: readonly PermissaoIndividual[] }) {
  const { entram, saem } = diferencas(catalogo, antes, depois);
  if (!entram.length && !saem.length) {
    return (
      <p className="text-sm text-ink-soft" data-testid="diferencas-individuais">
        Nenhuma permissão muda.
      </p>
    );
  }
  return (
    <div className="space-y-1 text-sm" data-testid="diferencas-individuais">
      {entram.length > 0 && <p className="text-ink">Passa a poder: {rotulosDe(catalogo, entram).join("; ").toLowerCase()}.</p>}
      {saem.length > 0 && <p className="text-ink">Deixa de poder: {rotulosDe(catalogo, saem).join("; ").toLowerCase()}.</p>}
    </div>
  );
}

export function EditarAcessoIndividual({
  visao,
  acesso,
  profissionaisLivres,
  aoConcluir,
  aoCancelar,
}: {
  visao: VisaoDaEquipe & { individualCatalog: NonNullable<VisaoDaEquipe["individualCatalog"]> };
  acesso: AcessoNaLista;
  profissionaisLivres: { id: string; name: string }[];
  aoConcluir: () => void;
  aoCancelar: () => void;
}) {
  const executarSensivel = useAcaoSensivel();
  const catalogo = visao.individualCatalog;
  const antes = acesso.individualAccess ?? [];
  const autorizacoesAntes = acesso.individualApproval ?? [];
  const [cargo, setCargo] = useState(acesso.jobTitle ?? "");
  const [profissionalId, setProfissionalId] = useState(acesso.professional?.id ?? SEM_PROFISSIONAL);
  const [marcadas, setMarcadas] = useState<PermissaoIndividual[]>([...antes]);
  const [comAutorizacao, setComAutorizacao] = useState<AcaoComAutorizacao[]>([...autorizacoesAntes]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const comProfissional = profissionalId !== SEM_PROFISSIONAL;
  const valem = ajustarAoProfissional(catalogo, marcadas, comProfissional);
  const autorizacoesValem = ajustarAutorizacoes(catalogo, valem, comAutorizacao);
  const opcoes = [
    ...(acesso.professional
      ? [{ id: acesso.professional.id, rotulo: `${acesso.professional.name} (atual${acesso.professional.active ? "" : ", desativado"})` }]
      : []),
    ...profissionaisLivres.filter((p) => p.id !== acesso.professional?.id).map((p) => ({ id: p.id, rotulo: p.name })),
  ];
  const mudou =
    cargoParaEnvio(cargo) !== (acesso.jobTitle ?? null) ||
    (profissionalId || null) !== (acesso.professional?.id ?? null) ||
    !mesmoConjunto(valem, antes) ||
    !mesmoConjunto(autorizacoesValem, autorizacoesAntes);

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (ocupado || !mudou || !acesso.accessVersion) return;
    setOcupado(true);
    setErro(null);
    const r = await executarSensivel(() =>
      acaoAdministrativa(
        `/tenants/${encodeURIComponent(visao.tenant.id)}/team/members/${encodeURIComponent(acesso.membershipId)}/individual-access`,
        "PUT",
        {
          expectedVersion: acesso.accessVersion,
          jobTitle: cargoParaEnvio(cargo),
          professionalId: comProfissional ? profissionalId : null,
          granted: valem,
          approval: autorizacoesValem,
        },
      ),
    );
    setOcupado(false);
    if (r.tipo === "ok") aoConcluir();
    else setErro(mensagemDoResultado(r));
  }

  return (
    <form onSubmit={(e) => void salvar(e)} className="space-y-4 rounded-lg border border-border p-3" data-testid="editar-acesso-individual">
      <fieldset disabled={ocupado} className="space-y-4">
        <legend className="text-sm font-semibold text-ink">Editar acesso de {acesso.user.name}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm font-medium">
            Cargo (opcional)
            <input maxLength={CARGO_MAXIMO} className={CAMPO} value={cargo} onChange={(e) => setCargo(e.target.value)} data-testid="cargo-individual" />
          </label>
          <label className="min-w-0 text-sm font-medium">
            Profissional da Agenda
            <select className={CAMPO} value={profissionalId} onChange={(e) => setProfissionalId(e.target.value)}>
              <option value={SEM_PROFISSIONAL}>Nenhum: não atende clientes</option>
              {opcoes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.rotulo}
                </option>
              ))}
            </select>
          </label>
        </div>
        {visao.accessTemplates && visao.accessTemplates.length > 0 && (
          <SeletorDeModelo
            edicao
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
        <Diferencas catalogo={catalogo} antes={antes} depois={valem} />
        {!mesmoConjunto(autorizacoesValem, autorizacoesAntes) && (
          <p className="text-sm text-ink" data-testid="diferenca-autorizacao">
            Somente com autorização:{" "}
            {autorizacoesValem.length ? rotulosDe(catalogo, autorizacoesValem).join("; ").toLowerCase() : "nenhuma ação"}.
          </p>
        )}
      </fieldset>
      {erro && (
        <p role="alert" className="text-sm text-ink" data-testid="erro-acesso-individual">
          {erro}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao type="submit" className="min-h-11" disabled={ocupado || !mudou}>
          {ocupado ? "Salvando..." : "Salvar acesso"}
        </Botao>
        <Botao type="button" variante="fantasma" className="min-h-11" onClick={aoCancelar} disabled={ocupado}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

export function ConverterAcesso({
  visao,
  acesso,
  cargoInicial,
  aoConcluir,
  aoCancelar,
}: {
  visao: VisaoDaEquipe & { individualCatalog: NonNullable<VisaoDaEquipe["individualCatalog"]> };
  acesso: AcessoNaLista;
  cargoInicial: string;
  aoConcluir: () => void;
  aoCancelar: () => void;
}) {
  const executarSensivel = useAcaoSensivel();
  const catalogo = visao.individualCatalog;
  const hoje = acesso.individualAccess ?? [];
  const comProfissional = !!acesso.professional;
  const [cargo, setCargo] = useState(cargoInicial);
  const [marcadas, setMarcadas] = useState<PermissaoIndividual[]>([...hoje]);
  const [conferido, setConferido] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const valem = ajustarAoProfissional(catalogo, marcadas, comProfissional);
  const rotulosDeHoje = rotulosDe(catalogo, hoje);

  function mudar(novas: PermissaoIndividual[]) {
    setMarcadas(novas);
    setConferido(false);
  }

  async function converter(evento: FormEvent) {
    evento.preventDefault();
    if (ocupado || !conferido || !acesso.accessVersion) return;
    setOcupado(true);
    setErro(null);
    const r = await executarSensivel(() =>
      acaoAdministrativa(
        `/tenants/${encodeURIComponent(visao.tenant.id)}/team/members/${encodeURIComponent(acesso.membershipId)}/individual-conversion`,
        "POST",
        { expectedVersion: acesso.accessVersion, jobTitle: cargoParaEnvio(cargo), granted: valem, confirmConversion: true },
      ),
    );
    setOcupado(false);
    if (r.tipo === "ok") aoConcluir();
    else setErro(mensagemDoResultado(r));
  }

  return (
    <form onSubmit={(e) => void converter(e)} className="space-y-4 rounded-lg border border-border p-3" data-testid="converter-acesso">
      <fieldset disabled={ocupado} className="space-y-4">
        <legend className="text-sm font-semibold text-ink">Passar {acesso.user.name} para permissões individuais</legend>
        <div className="space-y-1 text-sm" data-testid="acesso-de-hoje">
          <p className="font-medium text-ink">O que vale hoje</p>
          <p className="text-ink-soft">
            {rotulosDeHoje.length ? `${rotulosDeHoje.join("; ")}.` : "Nenhuma permissão além de Perfil e segurança e Aparência."}
          </p>
          <p className="text-xs text-ink-soft">
            Já vem marcado abaixo. Ajuste o que quiser: nada muda até você confirmar, e o login, a senha e o profissional ligado
            continuam os mesmos.
          </p>
        </div>
        <label className="block min-w-0 text-sm font-medium sm:max-w-sm">
          Cargo (opcional)
          <input maxLength={CARGO_MAXIMO} className={CAMPO} value={cargo} onChange={(e) => setCargo(e.target.value)} data-testid="cargo-individual" />
        </label>
        <EditorIndividual
          catalogo={catalogo}
          indisponiveis={visao.notYetAvailable ?? []}
          comProfissional={comProfissional}
          marcadas={valem}
          permiteNiveis={false}
          aoMudar={mudar}
        />
        <Diferencas catalogo={catalogo} antes={hoje} depois={valem} />
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" className="size-5 shrink-0" checked={conferido} onChange={(e) => setConferido(e.target.checked)} />
          <span>Conferi o que vale hoje e o que muda, e quero passar este acesso para as permissões individuais.</span>
        </label>
      </fieldset>
      {erro && (
        <p role="alert" className="text-sm text-ink" data-testid="erro-converter-acesso">
          {erro}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao type="submit" className="min-h-11" disabled={ocupado || !conferido}>
          {ocupado ? "Convertendo..." : "Confirmar conversão"}
        </Botao>
        <Botao type="button" variante="fantasma" className="min-h-11" onClick={aoCancelar} disabled={ocupado}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

type VisaoIndividual = VisaoDaEquipe & { individualCatalog: NonNullable<VisaoDaEquipe["individualCatalog"]> };

/** O formulário aberto no cartão do acesso: edição (individual) ou conversão
 * (modelo anterior). `aoConcluir` recebe o aviso de sucesso. */
export function PainelIndividual({
  modo,
  visao,
  acesso,
  profissionaisLivres,
  aoFechar,
  aoConcluir,
}: {
  modo: "editar" | "converter";
  visao: VisaoIndividual;
  acesso: AcessoNaLista;
  profissionaisLivres: { id: string; name: string }[];
  aoFechar: () => void;
  aoConcluir: (aviso: string) => void;
}) {
  if (modo === "editar") {
    return (
      <EditarAcessoIndividual
        visao={visao}
        acesso={acesso}
        profissionaisLivres={profissionaisLivres}
        aoCancelar={aoFechar}
        aoConcluir={() => aoConcluir("Acesso salvo. Vale a partir da próxima ação da pessoa.")}
      />
    );
  }
  return (
    <ConverterAcesso
      visao={visao}
      acesso={acesso}
      cargoInicial={cargoSugerido(acesso.role)}
      aoCancelar={aoFechar}
      aoConcluir={() => aoConcluir("Acesso convertido para permissões individuais. Vale a partir da próxima ação da pessoa.")}
    />
  );
}
