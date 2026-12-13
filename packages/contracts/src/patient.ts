import { z } from "zod";
import { IsoSchema, NonEmpty } from "./common";

/** Perfil base mínimo del paciente (fecha de nacimiento → edad, peso). */
export const PatientBaseSchema = z.object({
  childName: NonEmpty,
  birthDate: IsoSchema,
  /** Derivado de birthDate. */
  ageMonths: z.number().int().min(0).max(216),
  /** Rango fisiológico realista: 0,5..150 kg. */
  weightKg: z.number().min(0.5).max(150),
  conditions: z.array(z.string()),
  allergies: z.array(z.string()),
});
export type PatientBase = z.infer<typeof PatientBaseSchema>;
/** Alias del blueprint (§4). */
export const BaseProfileSchema = PatientBaseSchema;
export type BaseProfile = PatientBase;
