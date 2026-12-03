import { describe, expect, it } from "vitest";
import { paraDadosCliente, validarCliente } from "@/lib/clientes/cadastro";
import { clienteParaVinculo, nomeSugerido } from "./cadastro-rapido";

describe("cadastro rápido de cliente no Balcão", () => {
  it("sugere o nome só quando a busca tem letras", () => {
    expect(nomeSugerido("  ângela   núñez ")).toBe("ângela núñez");
    expect(nomeSugerido("4321")).toBe("");
    expect(nomeSugerido("529.982.247-25")).toBe("");
  });

  it("só o nome basta; opcionais vazios não são inválidos nem enviados", () => {
    const so = { nome: "Ana", whatsapp: " ", email: "", documento: "" };
    expect(validarCliente(so, { telefoneOpcional: true })).toEqual({});
    expect(paraDadosCliente(so)).toEqual({ name: "Ana" });
    expect(validarCliente({ ...so, nome: " " }, { telefoneOpcional: true })).toEqual({ nome: "Informe o nome do cliente." });
  });

  it("com os opcionais: telefone e CPF/CNPJ conferidos e normalizados", () => {
    const todos = { nome: "Ana", whatsapp: "(11) 98765-4321", email: "", documento: "529.982.247-25" };
    expect(validarCliente(todos, { telefoneOpcional: true })).toEqual({});
    expect(paraDadosCliente(todos)).toEqual({ name: "Ana", whatsapp: "(11) 98765-4321", taxDocument: "52998224725" });
    expect(validarCliente({ ...todos, documento: "529.982.247-24" }, { telefoneOpcional: true })).toEqual({ documento: "Informe um CPF ou CNPJ válido." });
    expect(validarCliente({ ...todos, whatsapp: "123" }, { telefoneOpcional: true }).whatsapp).toBe("Informe um telefone válido com DDD.");
  });

  it("a tela de Clientes continua exigindo o telefone", () => {
    expect(validarCliente({ nome: "Ana", whatsapp: "", email: "" }).whatsapp).toBe("Informe o WhatsApp do cliente.");
  });

  it("vincula pelo ID devolvido, com os quatro últimos dígitos do telefone", () => {
    expect(clienteParaVinculo({ id: "c1", name: "Ana", whatsapp: "(11) 98765-4321" })).toEqual({ id: "c1", name: "Ana", phoneLast4: "4321" });
    expect(clienteParaVinculo({ id: "c2", name: "Bia", whatsapp: null })).toEqual({ id: "c2", name: "Bia", phoneLast4: null });
  });
});
