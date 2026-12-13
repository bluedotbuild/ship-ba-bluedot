import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { LUCAS_PROTOCOL } from "@upa/contracts/fixtures";
import { canonicalJson, sha256Hex, utf8Encode } from "../src";

const node = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("sha256Hex (TypeScript puro)", () => {
  it("vectores oficiales NIST", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("coincide con node:crypto en bordes de bloque y unicode (ñ, °, emoji, surrogates sueltos)", () => {
    const samples = ["ñandú 38,2 °C", "🫁 tiraje", "\uD800 suelto", "x\uDC00", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(1000)];
    for (const s of samples) expect(sha256Hex(s)).toBe(node(s));
    expect(Array.from(utf8Encode("ñ°🫁"))).toEqual(Array.from(new TextEncoder().encode("ñ°🫁")));
  });

  it("reproduce el hash del fixture de Lucas en @upa/contracts", () => {
    expect(sha256Hex("pediatric-fever-respiratory@fixture-2026-12-13")).toBe(LUCAS_PROTOCOL.sha256);
  });
});

describe("canonicalJson", () => {
  it("ordena claves recursivamente y normaliza -0", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: -0 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"y":0,"z":1}]},"b":1}');
  });
  it("rechaza números no finitos", () => {
    expect(() => canonicalJson({ x: Number.NaN })).toThrow();
  });
});
