// CPF ou CNPJ do cliente (opcional; migration ConsumerOptionalContact).
// Gravado normalizado: sem pontuação e em maiúsculas. CPF tem 11 dígitos; CNPJ
// tem 14 posições, as 12 primeiras de 0-9 ou A-Z (CNPJ alfanumérico da Receita
// Federal, desde julho de 2026) e os 2 dígitos verificadores. Os dois têm os
// dígitos verificadores conferidos (módulo 11); sequência repetida
// ("111.111.111-11") é recusada. O CHECK do banco confere só o formato.

/** Formato gravado: o mesmo do CHECK `ck_consumers_tax_document`. */
export const FORMATO_DO_DOCUMENTO = /^(\d{11}|[0-9A-Z]{12}\d{2})$/;

/** Tira pontuação e espaços e passa a maiúsculas ("12.345.678/0001-95"). */
export function normalizarDocumento(texto: string): string {
  return texto.replace(/[.\-/\s]/g, '').toUpperCase();
}

/** Dígito do módulo 11 com os pesos dados (valor de cada posição: código do
 * caractere menos 48, que dá o próprio dígito e A=17, B=18...). */
function digitoVerificador(base: string, pesos: readonly number[]): number {
  let soma = 0;
  for (let i = 0; i < pesos.length; i++) soma += (base.charCodeAt(i) - 48) * pesos[i];
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const PESOS_CPF_1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CPF_2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

/** Documento já normalizado: formato e dígitos verificadores. */
export function documentoValido(documento: string): boolean {
  if (!FORMATO_DO_DOCUMENTO.test(documento) || /^(.)\1+$/.test(documento)) return false;
  const [p1, p2] = documento.length === 11 ? [PESOS_CPF_1, PESOS_CPF_2] : [PESOS_CNPJ_1, PESOS_CNPJ_2];
  const dv1 = digitoVerificador(documento, p1);
  const dv2 = digitoVerificador(documento.slice(0, p1.length) + String(dv1), p2);
  return documento.endsWith(`${dv1}${dv2}`);
}
