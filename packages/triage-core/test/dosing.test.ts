import { describe, expect, it } from "vitest";
import { LUCAS_BASE, LUCAS_TREATMENT } from "@upa/contracts/fixtures";
import { calculatePediatricDose, type DoseRequest } from "../src";

const dose = (req: Omit<DoseRequest, "allergies" | "mgGivenLast24h" | "dosesGivenLast24h"> & Partial<DoseRequest>) =>
  calculatePediatricDose({ allergies: [], mgGivenLast24h: 0, dosesGivenLast24h: 0, ...req });

describe("dosing.ts — dosis pediátrica determinística por peso", () => {
  it("Lucas 8,5 kg: paracetamol 15 mg/kg = 127,5 mg → 127 mg (redondeo hacia abajo) cada 6 h, coincide con el fixture", () => {
    const d = dose({ drug: "paracetamol", weightKg: 8.5, ageMonths: 8 });
    if (!d.ok) throw new Error(d.explanation);
    expect(d).toMatchObject({ exactMg: 127.5, doseMg: 127, everyHours: 6, dosesPerDay: 4, dailyTotalMg: 508, maxDailyMg: 510, rounding: "down" });
    expect(d.cappedByMaxPerDose).toBe(false);
    expect(d.cappedByDailyMax).toBe(false);
    expect(LUCAS_TREATMENT.meds[0]!.doseMg).toBe(d.doseMg);
    expect(LUCAS_BASE.weightKg).toBe(8.5);
  });

  it("ibuprofeno 10 mg/kg en ≥ 6 meses: 8,5 kg → 85 mg cada 8 h, 3 tomas", () => {
    const d = dose({ drug: "ibuprofen", weightKg: 8.5, ageMonths: 8 });
    expect(d).toMatchObject({ ok: true, doseMg: 85, everyHours: 8, dosesPerDay: 3, dailyTotalMg: 255 });
  });

  it("rechaza ibuprofeno en < 6 meses", () => {
    const d = dose({ drug: "ibuprofen", weightKg: 6, ageMonths: 5 });
    expect(d).toMatchObject({ ok: false, reason: "below_min_age" });
  });

  it("topes por toma y diarios (adolescente de 80 kg)", () => {
    const p = dose({ drug: "paracetamol", weightKg: 80, ageMonths: 180 });
    expect(p).toMatchObject({ ok: true, exactMg: 1200, doseMg: 1000, cappedByMaxPerDose: true, dosesPerDay: 4, dailyTotalMg: 4000, maxDailyMg: 4000 });
    const i = dose({ drug: "ibuprofen", weightKg: 80, ageMonths: 180 });
    expect(i).toMatchObject({ ok: true, doseMg: 400, cappedByMaxPerDose: true, dosesPerDay: 3, dailyTotalMg: 1200 });
  });

  it("sin ruido de punto flotante: 0,1 + 0,2 kg… pesos con decimales dan mg exactos", () => {
    const d = dose({ drug: "paracetamol", weightKg: 0.1 + 0.2 + 7, ageMonths: 6 });
    expect(d).toMatchObject({ ok: true, weightGrams: 7300, exactMg: 109.5, doseMg: 109 });
    const e = dose({ drug: "paracetamol", weightKg: 12.345, ageMonths: 24 });
    expect(e).toMatchObject({ ok: true, weightGrams: 12345, exactMg: 185.175, doseMg: 185 });
  });

  it("bloquea peso inválido o dudoso, edad inválida, alergias y fármacos fuera de catálogo", () => {
    expect(dose({ drug: "paracetamol", weightKg: 0, ageMonths: 8 })).toMatchObject({ ok: false, reason: "invalid_weight" });
    expect(dose({ drug: "paracetamol", weightKg: Number.NaN, ageMonths: 8 })).toMatchObject({ ok: false, reason: "invalid_weight" });
    expect(dose({ drug: "paracetamol", weightKg: 200, ageMonths: 8 })).toMatchObject({ ok: false, reason: "invalid_weight" });
    expect(dose({ drug: "paracetamol", weightKg: 8, ageMonths: -1 })).toMatchObject({ ok: false, reason: "invalid_age" });
    expect(dose({ drug: "paracetamol", weightKg: 2, ageMonths: 2 })).toMatchObject({ ok: false, reason: "below_min_weight" });
    expect(dose({ drug: "ibuprofen", weightKg: 9, ageMonths: 10, allergies: ["AINEs"] })).toMatchObject({ ok: false, reason: "allergy" });
    expect(dose({ drug: "paracetamol", weightKg: 9, ageMonths: 10, allergies: ["Acetaminofén"] })).toMatchObject({ ok: false, reason: "allergy" });
    expect(dose({ drug: "amoxicilina" as never, weightKg: 9, ageMonths: 10 })).toMatchObject({ ok: false, reason: "unknown_drug" });
  });

  it("hallazgos del review: acetaminophen = paracetamol, alergias desconocidas, dosis previas en 24 h", () => {
    expect(dose({ drug: "paracetamol", weightKg: 9, ageMonths: 10, allergies: ["acetaminophen"] })).toMatchObject({ ok: false, reason: "allergy" });
    expect(dose({ drug: "paracetamol", weightKg: 9, ageMonths: 10, allergies: "unknown" })).toMatchObject({ ok: false, reason: "allergies_unknown" });
    // Lucas: máx. 510 mg/día; ya recibió 3 tomas de 127 mg (381 mg) → una 4ª entra (508); con 400 mg ya no.
    expect(dose({ drug: "paracetamol", weightKg: 8.5, ageMonths: 8, mgGivenLast24h: 381, dosesGivenLast24h: 3 })).toMatchObject({ ok: true, doseMg: 127 });
    // Ibuprofeno: 3 tomas de 85 mg (255 mg) ya agotan las 3 tomas/día aunque los mg no lleguen al tope.
    expect(dose({ drug: "ibuprofen", weightKg: 8.5, ageMonths: 8, mgGivenLast24h: 255, dosesGivenLast24h: 3 })).toMatchObject({ ok: false, reason: "daily_max_reached" });
    expect(dose({ drug: "paracetamol", weightKg: 8.5, ageMonths: 8, mgGivenLast24h: 400 })).toMatchObject({ ok: false, reason: "daily_max_reached" });
    expect(dose({ drug: "paracetamol", weightKg: 8.5, ageMonths: 8, mgGivenLast24h: -1 })).toMatchObject({ ok: false, reason: "invalid_prior_dose" });
  });

  it("el peso se redondea HACIA ABAJO a gramos: 8,4999 kg nunca da más que 10 mg/kg", () => {
    const d = dose({ drug: "ibuprofen", weightKg: 8.4999, ageMonths: 8 });
    expect(d).toMatchObject({ ok: true, weightGrams: 8499, doseMg: 84 });
  });

  it("nunca supera mg/kg por toma (barrido 0,5..150 kg)", () => {
    for (let g = 2500; g <= 150000; g += 777) {
      const kg = g / 1000;
      const d = dose({ drug: "paracetamol", weightKg: kg, ageMonths: 120 });
      if (!d.ok) throw new Error(d.explanation);
      expect(d.doseMg).toBeLessThanOrEqual(d.exactMg);
      expect(d.doseMg).toBeLessThanOrEqual(1000);
      expect(Number.isInteger(d.doseMg)).toBe(true);
      expect(d.dailyTotalMg).toBeLessThanOrEqual(d.maxDailyMg);
    }
  });
});
