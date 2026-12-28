import { Decimal } from 'decimal.js';

/** All money maths goes through this class: exact decimals, half rounds up. */
export const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Amount = string;
type Input = string | number | Decimal;

export const dec = (value: Input): Decimal => new Dec(value);
export const sum = (values: Input[]): Decimal =>
  values.reduce<Decimal>((total, value) => total.plus(value), new Dec(0));

/** Rounds to 2 decimals and always prints both, for example "10.50". */
export const money = (value: Input): Amount => new Dec(value).toFixed(2);

/** Prints a quantity or price without useless zeros, for example "2.5". */
export const plain = (value: Input): string => new Dec(value).toFixed();
