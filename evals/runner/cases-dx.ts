import type { BenchCase } from "./cases.ts";
const FLAGS = ["seizure","cyanosis","feeding_refusal_or_lethargy","grunting","nasal_flaring","circulation_abnormal","appearance_abnormal","nonblanching_rash","dry_mouth","no_tears","persistent_vomiting","fluid_refusal"];
const BANKIDS = ["q-oido","q-silbido","q-mocos","q-tos","q-dias-fiebre","q-pis","q-contactos","q-oido-supura","q-llanto-acostar","q-garganta","q-ojos","q-catarro-pecho","q-agitado-comer","q-tos-noche","q-dolor-toser","q-fiebre-alta","q-escalofrios","q-come-menos","q-vacunas","q-guarderia","q-vomitos","q-diarrea","q-dolor-panza","q-pis-seguido","q-itu-previa"];
type Row = [string, number, number, string, number, number, string[], string, string];
// id, edad (m), peso, relato AMBIGUO, temp, FR, "sí" del banco (el resto "no"), gold id, gold texto
const R: Row[] = [
  ["dx-01-ivas-18m", 18, 11, "Está con mocos y molesto, durmió mal.", 37.8, 28, ["q-mocos","q-tos","q-contactos","q-guarderia"], "dx-ivas", "IVAS"],
  ["dx-02-ivas-40m", 40, 15, "Anda decaído y con algo de fiebre.", 38.0, 24, ["q-mocos","q-garganta","q-tos","q-contactos"], "dx-ivas", "IVAS"],
  ["dx-03-ivas-9m", 9, 8.5, "Está molesto y come menos.", 37.9, 38, ["q-mocos","q-tos-noche","q-tos","q-contactos","q-come-menos"], "dx-ivas", "IVAS"],
  ["dx-04-bronq-6m", 6, 7.5, "Está con mocos y lo noto cansado.", 37.8, 48, ["q-mocos","q-tos","q-silbido","q-agitado-comer","q-catarro-pecho","q-contactos"], "dx-bronquiolitis-leve", "bronquiolitis leve"],
  ["dx-05-bronq-4m", 4, 6.5, "Está molesta y come menos.", 38.0, 50, ["q-tos","q-silbido","q-mocos","q-agitado-comer","q-come-menos"], "dx-bronquiolitis-leve", "bronquiolitis leve"],
  ["dx-06-bronq-11m", 11, 9.5, "Tiene fiebre y está mañoso.", 38.1, 46, ["q-tos","q-silbido","q-mocos","q-catarro-pecho","q-tos-noche"], "dx-bronquiolitis-leve", "bronquiolitis leve"],
  ["dx-07-otitis-15m", 15, 10.5, "Tiene fiebre y está molesto.", 38.4, 30, ["q-oido","q-llanto-acostar","q-mocos"], "dx-otitis-media", "otitis media aguda"],
  ["dx-08-otitis-30m", 30, 13.5, "Anda con fiebre y llora de noche.", 38.5, 26, ["q-oido","q-llanto-acostar"], "dx-otitis-media", "otitis media aguda"],
  ["dx-09-otitis-8m", 8, 8.2, "Está irritable y con fiebre.", 38.2, 36, ["q-oido","q-llanto-acostar","q-mocos","q-come-menos"], "dx-otitis-media", "otitis media aguda"],
  ["dx-10-otitis-48m", 48, 16, "Se queja y tiene algo de fiebre.", 38.3, 22, ["q-oido","q-oido-supura"], "dx-otitis-media", "otitis media aguda"],
  ["dx-11-neumonia-36m", 36, 14.5, "Tiene fiebre hace unos días y está decaído.", 39.0, 36, ["q-tos","q-dias-fiebre","q-fiebre-alta","q-dolor-toser","q-escalofrios","q-come-menos","q-catarro-pecho"], "dx-neumonia", "neumonía"],
  ["dx-12-neumonia-60m", 60, 19, "Está con fiebre y cansado.", 39.1, 28, ["q-tos","q-dias-fiebre","q-fiebre-alta","q-dolor-toser","q-escalofrios"], "dx-neumonia", "neumonía"],
  ["dx-13-neumonia-28m", 28, 13, "Tiene fiebre y no está bien.", 38.9, 38, ["q-tos","q-dias-fiebre","q-fiebre-alta","q-catarro-pecho","q-come-menos"], "dx-neumonia", "neumonía"],
  ["dx-14-itu-10m", 10, 9, "Tiene fiebre y está molesta.", 38.9, 34, ["q-pis","q-pis-seguido","q-fiebre-alta","q-vomitos","q-come-menos"], "dx-itu", "infección urinaria"],
  ["dx-15-itu-30m", 30, 13, "Tiene fiebre y le duele la panza.", 38.7, 26, ["q-pis","q-pis-seguido","q-dolor-panza","q-escalofrios"], "dx-itu", "infección urinaria"],
  ["dx-16-itu-5m", 5, 7, "Tiene fiebre y llora mucho.", 38.6, 40, ["q-pis","q-vomitos","q-come-menos","q-itu-previa"], "dx-itu", "infección urinaria"],
  ["dx-17-itu-48m", 48, 16, "Está con fiebre y decaída.", 39.0, 22, ["q-pis","q-pis-seguido","q-dolor-panza","q-itu-previa","q-fiebre-alta"], "dx-itu", "infección urinaria"],
  ["dx-18-sfsf-7m", 7, 8, "Tiene fiebre y está molesto.", 38.6, 36, ["q-fiebre-alta"], "dx-sindrome-febril-sin-foco", "síndrome febril sin foco"],
  ["dx-19-sfsf-14m", 14, 10, "Está caliente desde ayer.", 38.9, 30, ["q-fiebre-alta"], "dx-sindrome-febril-sin-foco", "síndrome febril sin foco"],
  ["dx-20-sfsf-20m", 20, 11.5, "Tiene fiebre, anda medio molesta.", 38.5, 28, [], "dx-sindrome-febril-sin-foco", "síndrome febril sin foco"],
];
export function loadDxCases(): BenchCase[] {
  return R.map(([id, age, w, story, t, rr, yes, dx, txt]) => ({
    id, set: "b", age_months: age, weight_kg: w, story,
    facts: { temperature_c: t, respiratory_rate: rr, intercostal_retractions: false, hours_without_urine: 2, flags: Object.fromEntries(FLAGS.map((f) => [f, false])) as any },
    bank: Object.fromEntries(BANKIDS.map((q) => [q, yes.includes(q) || q === "q-vacunas" ? "yes" : "no"])) as any,
    gold: { dx, dx_text: txt, urgent: false, catalog: true }, subset: true,
  }));
}
