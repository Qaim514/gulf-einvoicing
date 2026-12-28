import { sha256 } from '@noble/hashes/sha2.js';

/* The same helpers in Node.js and in a browser, because a shop computer signs without a server. */

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
export const toBase64 = (bytes: Uint8Array): string =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
export const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
export const hash256 = (text: string): Uint8Array => sha256(utf8(text));
export const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
