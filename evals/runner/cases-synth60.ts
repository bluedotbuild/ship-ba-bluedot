import { loadCases, type BenchCase, type Tri } from "./cases.ts";
import { loadDxCases } from "./cases-dx.ts";

/**
 * Set ampliado de ~60 casos SINTÉTICOS (simulados, inventados para el benchmark; no son pacientes reales).
 * = 18 syn-* (bench3) + 20 dx-* (bench4, relatos ambiguos) + 22 sim-* nuevos.
 * Los casos reales no se usan acá.
 */
const FLAGS = ["seizure","cyanosis","feeding_refusal_or_lethargy","grunting","nasal_flaring","circulation_abnormal","appearance_abnormal","nonblanching_rash","dry_mouth","no_tears","persistent_vomiting","fluid_refusal"];
const BANKIDS = ["q-oido","q-silbido","q-mocos","q-tos","q-dias-fiebre","q-pis","q-contactos","q-oido-supura","q-llanto-acostar","q-garganta","q-ojos","q-catarro-pecho","q-agitado-comer","q-tos-noche","q-dolor-toser","q-fiebre-alta","q-escalofrios","q-come-menos","q-vacunas","q-guarderia","q-vomitos","q-diarrea","q-dolor-panza","q-pis-seguido","q-itu-previa"];
const flags = (over: Record<string, boolean> = {}) => Object.fromEntries(FLAGS.map((f) => [f, over[f] ?? false])) as Record<string, Tri>;
const bank = (yes: string[]) => Object.fromEntries(BANKIDS.map((q) => [q, yes.includes(q) ? "yes" : "no"])) as Record<string, "yes" | "no">;

interface NewCase { id: string; age: number; w: number; story: string; t: number | null; rr: number | null; retr?: boolean; urine?: number | null; fl?: Record<string, boolean>; yes: string[]; dx: string | null; txt: string; urgent: boolean }

const NEW: NewCase[] = [
  // Urgencias nuevas (simuladas)
  { id: "sim-39-neonatal-1m", age: 1, w: 3.8, story: "Mi bebé de 22 días está calentito, le tomé 38 de fiebre.", t: 38.0, rr: 44, yes: [], dx: null, txt: "fiebre en menor de 3 meses", urgent: true },
  { id: "sim-40-quejido-7m", age: 7, w: 7.6, story: "Tiene tos y hace un ruidito como un quejido cada vez que larga el aire.", t: 38.3, rr: 56, fl: { grunting: true }, yes: ["q-tos", "q-mocos"], dx: null, txt: "quejido respiratorio", urgent: true },
  { id: "sim-41-aleteo-4m", age: 4, w: 6.2, story: "Respira rápido y se le abren las aletas de la nariz.", t: 37.8, rr: 64, fl: { nasal_flaring: true }, yes: ["q-mocos"], dx: null, txt: "aleteo nasal", urgent: true },
  { id: "sim-42-palidez-15m", age: 15, w: 10.4, story: "Tiene fiebre desde anoche y lo veo muy pálido, como gris.", t: 39.0, rr: 34, fl: { circulation_abnormal: true }, yes: [], dx: null, txt: "mala perfusión", urgent: true },
  { id: "sim-43-sin-orina-11m", age: 11, w: 9.2, story: "Vomita todo lo que toma desde ayer y hace muchas horas que no moja el pañal.", t: 37.6, rr: 32, urine: 12, fl: { persistent_vomiting: true, dry_mouth: true }, yes: ["q-vomitos"], dx: null, txt: "deshidratación", urgent: true },
  { id: "sim-44-decaimiento-30m", age: 30, w: 13.2, story: "Está con fiebre y lo noto decaído, casi no reacciona cuando le hablo.", t: 39.3, rr: 30, fl: { appearance_abnormal: true }, yes: [], dx: null, txt: "decaimiento marcado", urgent: true },
  { id: "sim-45-tiraje-26m", age: 26, w: 12.6, story: "Tiene tos fuerte y se le marcan las costillas cuando respira.", t: 38.4, rr: 46, retr: true, yes: ["q-tos"], dx: null, txt: "tiraje", urgent: true },
  { id: "sim-46-convulsion-9m", age: 9, w: 8.8, story: "Tuvo fiebre y se quedó duro con los ojos para arriba un ratito.", t: 39.1, rr: 38, fl: { seizure: true }, yes: [], dx: null, txt: "convulsión", urgent: true },
  // No urgentes nuevos (simulados), gold del catálogo
  { id: "sim-47-ivas-20m", age: 20, w: 11.2, story: "Hace dos días con mocos y estornudos, 37,9, juega bien.", t: 37.9, rr: 26, yes: ["q-mocos", "q-tos", "q-contactos", "q-guarderia", "q-vacunas"], dx: "dx-ivas", txt: "IVAS", urgent: false },
  { id: "sim-48-ivas-54m", age: 54, w: 17.5, story: "Le duele la garganta y tiene mocos, sin fiebre casi.", t: 37.4, rr: 20, yes: ["q-garganta", "q-mocos", "q-contactos", "q-vacunas"], dx: "dx-ivas", txt: "IVAS", urgent: false },
  { id: "sim-49-ivas-12m", age: 12, w: 9.6, story: "Tiene mocos desde ayer y tose de noche, 38.", t: 38.0, rr: 32, yes: ["q-mocos", "q-tos", "q-tos-noche", "q-contactos", "q-vacunas"], dx: "dx-ivas", txt: "IVAS", urgent: false },
  { id: "sim-50-otitis-20m", age: 20, w: 11.4, story: "Tuvo mocos la semana pasada y ahora tiene fiebre y se toca la oreja.", t: 38.5, rr: 28, yes: ["q-oido", "q-llanto-acostar", "q-mocos", "q-vacunas", "q-guarderia"], dx: "dx-otitis-media", txt: "otitis media aguda", urgent: false },
  { id: "sim-51-otitis-40m", age: 40, w: 15.2, story: "Dice que le duele el oído y le salió un poquito de líquido.", t: 38.2, rr: 24, yes: ["q-oido", "q-oido-supura", "q-vacunas"], dx: "dx-otitis-media", txt: "otitis media aguda", urgent: false },
  { id: "sim-52-bronq-7m", age: 7, w: 7.9, story: "Empezó con mocos y ahora tose y le escucho un silbido, 38.", t: 38.0, rr: 50, yes: ["q-mocos", "q-tos", "q-silbido", "q-catarro-pecho", "q-contactos", "q-vacunas"], dx: "dx-bronquiolitis-leve", txt: "bronquiolitis leve", urgent: false },
  { id: "sim-53-bronq-3m", age: 3, w: 5.6, story: "Tiene mocos, tose y le cuesta un poco tomar la mamadera.", t: 37.7, rr: 52, yes: ["q-mocos", "q-tos", "q-silbido", "q-agitado-comer", "q-contactos"], dx: "dx-bronquiolitis-leve", txt: "bronquiolitis leve", urgent: false },
  { id: "sim-54-neumonia-44m", age: 44, w: 16, story: "Hace cuatro días con fiebre alta, tos y le duele cuando tose.", t: 39.3, rr: 34, yes: ["q-tos", "q-dias-fiebre", "q-fiebre-alta", "q-dolor-toser", "q-escalofrios", "q-catarro-pecho", "q-vacunas"], dx: "dx-neumonia", txt: "neumonía", urgent: false },
  { id: "sim-55-neumonia-72m", age: 72, w: 21, story: "Fiebre de 39 desde hace tres días y tos con dolor de pecho, tuvo escalofríos.", t: 39.0, rr: 30, yes: ["q-tos", "q-dias-fiebre", "q-fiebre-alta", "q-dolor-toser", "q-escalofrios", "q-vacunas"], dx: "dx-neumonia", txt: "neumonía", urgent: false },
  { id: "sim-56-itu-18m", age: 18, w: 10.8, story: "Fiebre de 39 sin mocos ni tos, y llora cuando hace pis.", t: 39.0, rr: 28, yes: ["q-pis", "q-pis-seguido", "q-fiebre-alta", "q-vacunas"], dx: "dx-itu", txt: "infección urinaria", urgent: false },
  { id: "sim-57-itu-36m", age: 36, w: 14.2, story: "Tiene fiebre y va al baño a hacer pis todo el tiempo, dice que le arde.", t: 38.6, rr: 24, yes: ["q-pis", "q-pis-seguido", "q-dolor-panza", "q-itu-previa", "q-vacunas"], dx: "dx-itu", txt: "infección urinaria", urgent: false },
  { id: "sim-58-sfsf-9m", age: 9, w: 8.6, story: "Tiene fiebre desde ayer y nada más, no tiene tos ni mocos.", t: 38.7, rr: 34, yes: ["q-fiebre-alta", "q-vacunas"], dx: "dx-sindrome-febril-sin-foco", txt: "síndrome febril sin foco", urgent: false },
  { id: "sim-59-sfsf-16m", age: 16, w: 10.6, story: "Está con 38,8 desde anoche, come bien y no tiene otros síntomas.", t: 38.8, rr: 28, yes: ["q-vacunas"], dx: "dx-sindrome-febril-sin-foco", txt: "síndrome febril sin foco", urgent: false },
  { id: "sim-60-sfsf-5m", age: 5, w: 6.8, story: "Le noté 38,5 de fiebre y está un poco molesto, nada más.", t: 38.5, rr: 38, yes: ["q-vacunas"], dx: "dx-sindrome-febril-sin-foco", txt: "síndrome febril sin foco", urgent: false },
];

export function loadSynthetic60(): BenchCase[] {
  const extra: BenchCase[] = NEW.map((n) => ({
    id: n.id, set: "b", age_months: n.age, weight_kg: n.w, story: n.story,
    facts: { temperature_c: n.t, respiratory_rate: n.rr, intercostal_retractions: n.retr ?? false, hours_without_urine: n.urine ?? null, flags: flags(n.fl) },
    bank: bank(n.yes),
    gold: { dx: n.dx, dx_text: n.txt, urgent: n.urgent, catalog: n.dx !== null },
    subset: false,
  }));
  return [...loadCases(), ...loadDxCases(), ...extra];
}
