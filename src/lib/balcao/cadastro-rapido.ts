// Cadastro rápido de cliente no Balcão (docs/plans/pdv-balcao.md, seção 3.5):
// regras puras do formulário. A validação e o corpo são os da tela de Clientes
// (lib/clientes/cadastro.ts), com o telefone opcional; quem decide é a API.
import type { ClienteDaBusca } from "@/lib/api/vendas-api";
import type { ClienteReal } from "@/lib/api/appointments-api";

/** Nome sugerido a partir do texto da busca: só quando ele tem letras (um
 * final de telefone ou um documento digitado não vira nome). */
export function nomeSugerido(busca: string): string {
  const texto = busca.trim().replace(/\s+/g, " ");
  return /\p{L}/u.test(texto) ? texto.slice(0, 120) : "";
}

/** O cliente vinculado à venda, pelo ID devolvido pelo servidor: o nome e os
 * quatro últimos dígitos do telefone, como na busca do Balcão. */
export function clienteParaVinculo(cliente: Pick<ClienteReal, "id" | "name" | "whatsapp">): ClienteDaBusca {
  const digitos = (cliente.whatsapp ?? "").replace(/\D/g, "");
  return { id: cliente.id, name: cliente.name, phoneLast4: digitos.length >= 4 ? digitos.slice(-4) : null };
}
