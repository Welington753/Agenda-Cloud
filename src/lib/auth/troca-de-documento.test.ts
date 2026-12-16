import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAVE_DAS_RECARGAS,
  JANELA_DE_RECARGAS_MS,
  LIMITE_DE_RECARGAS,
  destinoDaTroca,
  esquecerTrocaPedida,
  lerRegistroDeRecargas,
  recargaPermitida,
  registrarRecarga,
  trocarDocumento,
} from "./troca-de-documento";

class Memoria {
  dados = new Map<string, string>();
  getItem(k: string) {
    return this.dados.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.dados.set(k, v);
  }
}

describe("destinoDaTroca", () => {
  it("aceita caminho interno, com busca", () => {
    expect(destinoDaTroca("/conta/agendamentos/solicitacoes?id=1", "/login")).toBe("/conta/agendamentos/solicitacoes?id=1");
  });

  it.each([null, undefined, "", "https://evil.example/x", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "conta", "/a b"])(
    "recusa %s e usa o padrão",
    (bruto) => {
      expect(destinoDaTroca(bruto, "/portal")).toBe("/portal");
    },
  );

  it("padrão que não é interno é erro de programação, nunca destino", () => {
    expect(() => destinoDaTroca("https://evil.example", "https://evil.example")).toThrow();
  });
});

describe("registro de recargas", () => {
  it("lê só números; qualquer outra forma vale vazio", () => {
    expect(lerRegistroDeRecargas(null)).toEqual([]);
    expect(lerRegistroDeRecargas("{")).toEqual([]);
    expect(lerRegistroDeRecargas('{"a":1}')).toEqual([]);
    expect(lerRegistroDeRecargas('[1,"2",null,3]')).toEqual([1, 3]);
  });

  it(`permite ${LIMITE_DE_RECARGAS} trocas na janela e recusa a seguinte`, () => {
    let registro: number[] = [];
    for (let i = 0; i < LIMITE_DE_RECARGAS; i++) {
      const r = registrarRecarga(registro, 1_000 + i);
      expect(r.permitida).toBe(true);
      registro = r.registro;
    }
    expect(registrarRecarga(registro, 1_000 + LIMITE_DE_RECARGAS).permitida).toBe(false);
  });

  it("trocas antigas saem da janela; instantes no futuro não contam", () => {
    const antigas = Array.from({ length: LIMITE_DE_RECARGAS }, (_, i) => i);
    expect(registrarRecarga(antigas, JANELA_DE_RECARGAS_MS + LIMITE_DE_RECARGAS)).toEqual({
      permitida: true,
      registro: [JANELA_DE_RECARGAS_MS + LIMITE_DE_RECARGAS],
    });
    const futuras = Array.from({ length: LIMITE_DE_RECARGAS }, () => 99_999_999);
    expect(registrarRecarga(futuras, 5_000).permitida).toBe(true);
  });

  it("sem armazenamento, ou com ele falhando, recusa a recarga", () => {
    expect(recargaPermitida(null, 1)).toBe(false);
    const quebrado = {
      getItem: () => null,
      setItem: () => {
        throw new Error("cheio");
      },
    };
    expect(recargaPermitida(quebrado, 1)).toBe(false);
  });

  it("grava o registro na aba", () => {
    const m = new Memoria();
    expect(recargaPermitida(m, 10)).toBe(true);
    expect(JSON.parse(m.getItem(CHAVE_DAS_RECARGAS) ?? "")).toEqual([10]);
  });
});

describe("trocarDocumento", () => {
  let replace: ReturnType<typeof vi.fn>;
  let armazenamento: Memoria;

  beforeEach(() => {
    esquecerTrocaPedida();
    replace = vi.fn();
    armazenamento = new Memoria();
    vi.stubGlobal("window", { location: { replace }, sessionStorage: armazenamento });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("troca o documento pelo destino interno, sem passar pela navegação interna", () => {
    const interna = vi.fn();
    trocarDocumento({ destino: "/portal/visao-geral", padrao: "/portal", navegacaoInterna: interna });
    expect(replace).toHaveBeenCalledWith("/portal/visao-geral");
    expect(interna).not.toHaveBeenCalled();
  });

  it("destino externo vira o padrão", () => {
    trocarDocumento({ destino: "//evil.example", padrao: "/login", navegacaoInterna: vi.fn() });
    expect(replace).toHaveBeenCalledWith("/login");
  });

  it("uma troca por documento: a segunda chamada não faz nada", () => {
    const interna = vi.fn();
    trocarDocumento({ destino: "/conta", padrao: "/login", navegacaoInterna: interna });
    trocarDocumento({ destino: "/conta/visao-geral", padrao: "/login", navegacaoInterna: interna });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(interna).not.toHaveBeenCalled();
  });

  it("acima do limite na janela, usa a navegação interna e não recarrega", () => {
    armazenamento.setItem(CHAVE_DAS_RECARGAS, JSON.stringify(Array.from({ length: LIMITE_DE_RECARGAS }, () => Date.now())));
    const interna = vi.fn();
    trocarDocumento({ destino: "/portal?next=%2Fportal%2Fvisao-geral", padrao: "/portal", navegacaoInterna: interna });
    expect(replace).not.toHaveBeenCalled();
    expect(interna).toHaveBeenCalledWith("/portal?next=%2Fportal%2Fvisao-geral");
  });

  it("sem sessionStorage, usa a navegação interna", () => {
    vi.stubGlobal("window", {
      location: { replace },
      get sessionStorage(): Storage {
        throw new Error("bloqueado");
      },
    });
    const interna = vi.fn();
    trocarDocumento({ destino: "/conta", padrao: "/login", navegacaoInterna: interna });
    expect(replace).not.toHaveBeenCalled();
    expect(interna).toHaveBeenCalledWith("/conta");
  });
});
