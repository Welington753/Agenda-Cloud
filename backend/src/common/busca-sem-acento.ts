// Busca por nome que ignora maiúsculas, acentos e espaços repetidos, igual em
// qualquer locale do servidor. Num banco com ctype C, `ILIKE` e `lower` só
// conhecem A-Z ("Ó" não vira "ó"). Os dois lados passam pela função imutável
// do banco `consumer_name_key` (migration ConsumerIdentity), a única fonte
// dessa chave. Usada pelo catálogo do Balcão e pelas buscas de clientes.

/** O termo com os curingas do `LIKE` (`%`, `_` e a barra) escapados. */
export function literalDeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** `parametro` recebe `literalDeLike(q)`: a chave preserva os curingas
 * escapados, que continuam literais. */
export function nomeContemSemAcento(coluna: string, parametro: string): string {
  return `consumer_name_key(${coluna}) LIKE '%' || consumer_name_key(${parametro}) || '%'`;
}
