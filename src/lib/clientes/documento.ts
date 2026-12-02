// CPF ou CNPJ do cliente: espelho da regra do servidor
// (backend/src/consumers/consumer-tax-document.ts), só para antecipar a
// recusa e formatar. Quem decide é a API. CPF: 11 dígitos. CNPJ: 14
// posições, as 12 primeiras de 0-9 ou A-Z (CNPJ alfanumérico) e 2 dígitos
// verificadores. Os dois com dígitos verificadores (módulo 11).

const FORMATO = /^(\d{11}|[0-9A-Z]{12}\d{2})$/;

/** Tira pontuação e espaços e passa a maiúsculas. */
export function normalizarDocumento(texto: string): string {
  return texto.replace(/[.\-/\s]/g, "").toUpperCase();
}

function digito(base: string, pesos: readonly number[]): number {
  let soma = 0;
  for (let i = 0; i < pesos.length; i++) soma += (base.charCodeAt(i) - 48) * pesos[i];
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const PESOS = {
  cpf: [
    [10, 9, 8, 7, 6, 5, 4, 3, 2],
    [11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
  ],
  cnpj: [
    [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
    [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
  ],
} as const;

/** Documento já normalizado: formato e dígitos verificadores. */
export function documentoValido(documento: string): boolean {
  if (!FORMATO.test(documento) || /^(.)\1+$/.test(documento)) return false;
  const [p1, p2] = documento.length === 11 ? PESOS.cpf : PESOS.cnpj;
  const dv1 = digito(documento, p1);
  const dv2 = digito(documento.slice(0, p1.length) + String(dv1), p2);
  return documento.endsWith(`${dv1}${dv2}`);
}

/** "529.982.247-25" ou "11.222.333/0001-81"; outro formato volta como veio. */
export function formatarDocumento(documento: string): string {
  if (/^\d{11}$/.test(documento)) return documento.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  if (FORMATO.test(documento)) return documento.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  return documento;
}
