/** FNV-1a 32 bits, isomórfico (browser + node). Para claves de cache y variación del mock. */
export function fnv1a(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}
export const shortHash = (input: string) => fnv1a(input).toString(36).padStart(7, '0')
