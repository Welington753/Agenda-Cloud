import { describe, expect, it } from "vitest";
import { PilhaDeCamadas } from "./camada-modal";

function corpo(overflow = "") {
  return { style: { overflow } };
}

describe("PilhaDeCamadas", () => {
  it("trava a rolagem na primeira camada e devolve o valor de antes só quando a última fecha", () => {
    const pilha = new PilhaDeCamadas();
    const body = corpo("auto");
    const painel = Symbol("painel");
    const janela = Symbol("janela");

    pilha.empilhar(painel, body);
    expect(body.style.overflow).toBe("hidden");
    pilha.empilhar(janela, body);
    pilha.desempilhar(janela, body);
    // A janela fechou sobre o painel: o fundo continua travado.
    expect(body.style.overflow).toBe("hidden");
    pilha.desempilhar(painel, body);
    expect(body.style.overflow).toBe("auto");
    expect(pilha.tamanho).toBe(0);
  });

  it("só a camada de cima responde ao teclado", () => {
    const pilha = new PilhaDeCamadas();
    const body = corpo();
    const painel = Symbol("painel");
    const janela = Symbol("janela");

    pilha.empilhar(painel, body);
    expect(pilha.noTopo(painel)).toBe(true);
    pilha.empilhar(janela, body);
    expect(pilha.noTopo(painel)).toBe(false);
    expect(pilha.noTopo(janela)).toBe(true);
    pilha.desempilhar(janela, body);
    expect(pilha.noTopo(painel)).toBe(true);
  });

  it("fechar fora de ordem não destrava o fundo enquanto houver camada aberta", () => {
    const pilha = new PilhaDeCamadas();
    const body = corpo();
    const painel = Symbol("painel");
    const janela = Symbol("janela");

    pilha.empilhar(painel, body);
    pilha.empilhar(janela, body);
    pilha.desempilhar(painel, body);
    expect(body.style.overflow).toBe("hidden");
    expect(pilha.noTopo(janela)).toBe(true);
    pilha.desempilhar(janela, body);
    expect(body.style.overflow).toBe("");
  });

  it("desempilhar uma camada que não está na pilha não mexe na rolagem", () => {
    const pilha = new PilhaDeCamadas();
    const body = corpo("scroll");
    pilha.desempilhar(Symbol("nenhuma"), body);
    expect(body.style.overflow).toBe("scroll");
  });
});
