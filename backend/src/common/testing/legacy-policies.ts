// Só para testes: as políticas vivas recebem o sujeito (papel e modelo de
// acesso). As comparações com a regra de antes (specs de equivalência e
// comparação geral) perguntam por papel, que é exatamente o modelo LEGADO.
// `comoLegado` devolve o módulo com cada política (`can*`, `staff*`,
// `grantable*`) aceitando o papel e chamando-a com `legacySubject(papel)`; o
// resto passa igual.
import type { EstablishmentRole } from '../../entities/enums/establishment-role.enum.js';
import { legacySubject, type AccessSubject } from '../access-evaluation.js';

type ComoLegado<F> = F extends (subject: AccessSubject, ...rest: infer R) => infer X
  ? (role: EstablishmentRole | string, ...rest: R) => X
  : F;

export type ModuloLegado<T> = { readonly [K in keyof T]: ComoLegado<T[K]> };

export function comoLegado<T extends object>(modulo: T): ModuloLegado<T> {
  return Object.fromEntries(
    Object.entries(modulo).map(([nome, valor]) => [
      nome,
      typeof valor === 'function' && /^(can|staff|grantable)[A-Z]/.test(nome)
        ? (role: EstablishmentRole | string, ...rest: unknown[]) =>
            (valor as (s: AccessSubject, ...r: unknown[]) => unknown)(legacySubject(role), ...rest)
        : valor,
    ]),
  ) as ModuloLegado<T>;
}
