import type { ReactNode } from "react";
import type { PanelOutput } from "../../core/types";
import type { TurnRecord } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { answerLabel, pct, totalLatency, turnCardId } from "../format";
import { roleMeta, type RoleId } from "../roles";
import { deltaOf, type Differential } from "../diagnosis";
import { DeltaBadge } from "./DiagnosisCard";
import { StudiesList } from "./StudiesList";

function RoleSection({ id, enabled = true, children }: { id: RoleId; enabled?: boolean; children: ReactNode }) {
  const r = roleMeta(id);
  return (
    <section
      className="rounded-xl border-l-[3px] px-3.5 py-3"
      style={{ borderColor: enabled ? r.accent : "#d6dadd", background: enabled ? r.tint : "#f4f4f2" }}
    >
      <header className="mb-1.5 flex items-center gap-2">
        <span
          className="grid h-5 w-5 place-items-center rounded-md text-[10px] font-bold text-white"
          style={{ background: enabled ? r.accent : "#a9b1b6" }}
        >
          {r.initial}
        </span>
        <h4 className="text-[13px] font-semibold" style={{ color: enabled ? r.accent : "var(--color-ink-mute)" }}>
          {r.name}
        </h4>
      </header>
      {enabled ? (
        <div className="text-[13px] leading-relaxed text-ink-soft">{children}</div>
      ) : (
        <p className="text-[13px] text-ink-mute italic">{es.roles.disabled}</p>
      )}
    </section>
  );
}

function Hypothesis({ out, prev }: { out: PanelOutput; prev: Differential | null }) {
  const accent = roleMeta("hypothesis").accent;
  return (
    <RoleSection id="hypothesis">
      <ul className="space-y-2.5">
        {out.hypothesis.differential.map((d) => (
          <li key={d.label}>
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span className="font-medium text-ink">{d.label}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                <DeltaBadge delta={deltaOf(d, prev)} />
                <span className="tabular-nums">{pct(d.p)}</span>
              </span>
            </div>
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white">
              <div className="h-full rounded-full" style={{ width: pct(Math.max(0, Math.min(1, d.p))), background: accent }} />
            </div>
            <p className="mt-1 text-xs">
              <span className="font-semibold text-ink">{es.panel.rationale}: </span>
              {d.rationale?.trim() ? d.rationale : <span className="italic text-ink-mute">{es.panel.noRationale}</span>}
            </p>
          </li>
        ))}
      </ul>
      {out.hypothesis.note && <p className="mt-2">{out.hypothesis.note}</p>}
      {out.self_reported_certainty !== undefined && (
        <p className="mt-2 text-xs">
          <span className="font-semibold text-ink">
            {es.panel.certainty}: {pct(out.self_reported_certainty)}
          </span>{" "}
          <span className="rounded bg-warn-tint px-1.5 py-0.5 text-[11px] font-medium text-warn">{es.panel.certaintyNote}</span>
        </p>
      )}
    </RoleSection>
  );
}

/** El Selector se muestra con el color del rol "chooser". */
function originRole(o: "selector" | "studies" | "stewardship" | "challenger"): "chooser" | "studies" | "stewardship" | "challenger" {
  return o === "selector" ? "chooser" : o;
}

function Chooser({ out, record }: { out: PanelOutput; record: TurnRecord }) {
  const cands = out.question_chooser.candidates;
  const accent = roleMeta("chooser").accent;
  const destroyer = roleMeta("destroyer");
  const destroyerId = record.roles.destroyer ? out.hypothesis_destroyer.proposed_question_id.trim() : "";
  return (
    <RoleSection id="chooser">
      <ol className="space-y-2">
        {cands.map((c, i) => {
          const chosen = out.decision === "ask" && c.question.question_id === out.question_chooser.chosen_id;
          const fromDestroyer = destroyerId !== "" && c.question.question_id === destroyerId;
          const ring = chosen ? (record.chosen_by_destroyer ? destroyer.accent : accent) : null;
          return (
            <li
              key={`${c.question.question_id}-${i}`}
              data-testid="candidate"
              className="rounded-lg border bg-white px-3 py-2"
              style={{ borderColor: ring ?? "transparent", boxShadow: ring ? `0 0 0 1px ${ring}` : undefined }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {chosen && (
                  <span className="rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white uppercase" style={{ background: accent }}>
                    {es.panel.chosen}
                  </span>
                )}
                {fromDestroyer && (
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase"
                    style={{ background: destroyer.tint, color: destroyer.accent, boxShadow: `inset 0 0 0 1px ${destroyer.accent}` }}
                  >
                    {es.panel.destroyerPick}
                  </span>
                )}
                {c.proposed_by && c.proposed_by !== "destroyer" && (
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                    style={{
                      color: roleMeta(originRole(c.proposed_by)).accent,
                      boxShadow: `inset 0 0 0 1px ${roleMeta(originRole(c.proposed_by)).accent}`,
                    }}
                  >
                    {es.panel.origin[c.proposed_by]}
                  </span>
                )}
                {i === 0 && (
                  <span className="rounded-full border border-line px-1.5 py-0.5 text-[10px] font-semibold text-ink-mute uppercase">
                    {es.panel.initialPick}
                  </span>
                )}
              </div>
              <p className="mt-1 font-medium text-ink">{c.question.text}</p>
              <p className="mt-0.5 text-xs">{c.why_it_discriminates}</p>
            </li>
          );
        })}
      </ol>
      {out.question_chooser.choice_reason && (
        <div className="mt-2 rounded-lg px-3 py-2 text-[13px]" style={{ background: "rgba(255,255,255,.7)" }} data-testid="choice-reason">
          <span className="font-semibold text-ink">{es.panel.choiceReasonTitle}: </span>
          {out.question_chooser.choice_reason}
        </div>
      )}
    </RoleSection>
  );
}

function Destroyer({ out, record }: { out: PanelOutput; record: TurnRecord }) {
  const d = out.hypothesis_destroyer;
  const id = d.proposed_question_id.trim();
  const proposed = id ? out.question_chooser.candidates.find((c) => c.question.question_id === id)?.question : undefined;
  const accent = roleMeta("destroyer").accent;
  return (
    <RoleSection id="destroyer" enabled={record.roles.destroyer}>
      {record.chosen_by_destroyer && (
        <span className="mb-1.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold text-white uppercase" style={{ background: accent }}>
          {es.panel.destroyerBadge}
        </span>
      )}
      <p>
        <span className="font-semibold text-ink">{es.panel.destroyerTarget}: </span>
        {d.target_hypothesis || <span className="italic text-ink-mute">{es.panel.none}</span>}
      </p>
      <p className="mt-1">
        <span className="font-semibold text-ink">{es.panel.destroyerQuestion}: </span>
        {!id ? (
          <span className="italic text-ink-mute">{es.panel.destroyerNoProposal}</span>
        ) : proposed ? (
          <span className="font-medium text-ink">«{proposed.text}»</span>
        ) : (
          <span className="italic">{es.panel.destroyerUnknownQuestion(id)}</span>
        )}
      </p>
      {d.how_it_rules_out && (
        <p className="mt-1">
          <span className="font-semibold text-ink">{es.panel.destroyerHow}: </span>
          {d.how_it_rules_out}
        </p>
      )}
    </RoleSection>
  );
}

function OutputSections({ out, record, prev }: { out: PanelOutput; record: TurnRecord; prev: Differential | null }) {
  return (
    <div className="grid gap-2.5">
      <Hypothesis out={out} prev={prev} />
      <Chooser out={out} record={record} />
      <Destroyer out={out} record={record} />
      <RoleSection id="studies" enabled={record.roles.studies}>
        <StudiesList studies={out.studies} />
      </RoleSection>
      <RoleSection id="challenger" enabled={record.roles.challenger}>
        <p>
          <span className="font-semibold text-ink">{es.panel.contraryEvidence}: </span>
          {out.challenger.contrary_evidence}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-ink">{es.panel.redFlagsToCheck}:</span>
          {out.challenger.red_flags_to_check.length === 0 ? (
            <span className="text-xs">{es.panel.none}</span>
          ) : (
            out.challenger.red_flags_to_check.map((f) => (
              <span key={f} className="rounded-full bg-white px-2 py-0.5 text-xs text-[#9b3324]">
                {f}
              </span>
            ))
          )}
        </div>
      </RoleSection>
      <RoleSection id="stewardship" enabled={record.roles.stewardship}>
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-ink tabular-nums">
            {es.panel.seconds(out.stewardship.est_seconds_to_answer)}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              out.stewardship.answerable_by_caregiver ? "bg-ok-tint text-ok" : "bg-alert-tint text-alert"
            }`}
          >
            {out.stewardship.answerable_by_caregiver ? es.panel.answerable : es.panel.notAnswerable}
          </span>
        </div>
        {out.stewardship.burden_note && <p className="mt-1.5">{out.stewardship.burden_note}</p>}
      </RoleSection>
      <RoleSection id="checklist" enabled={record.roles.checklist}>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${out.checklist.valid ? "bg-white text-ok" : "bg-alert-tint text-alert"}`}
        >
          {out.checklist.valid ? es.panel.valid : es.panel.invalid}
        </span>
        {out.checklist.issues.length === 0 ? (
          <p className="mt-1.5 text-xs">{es.panel.noIssues}</p>
        ) : (
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            {out.checklist.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </RoleSection>
    </div>
  );
}

type Props = {
  record: TurnRecord;
  open: boolean;
  /** Diferencial de la lectura anterior, para mostrar el delta de cada hipótesis. */
  prev?: Differential | null;
  /** Título alternativo (p. ej. «Lectura final»); por defecto «Turno N». */
  title?: string;
  /** Objetivo de certeza del caso (0–1). */
  target: number;
};

export function TurnCard({ record, open, prev = null, title, target }: Props) {
  const rejections = record.attempts.filter((a) => a.issues.length > 0);
  const out = record.accepted ?? [...record.attempts].reverse().find((a) => a.output !== null)?.output ?? null;
  const cands = out?.question_chooser.candidates ?? [];
  const initial = cands[0]?.question;
  const latency = totalLatency(record.attempts);

  return (
    <details id={title ? undefined : turnCardId(record.turn)} open={open} className="group card scroll-mt-4 overflow-hidden">
      <summary className="flex cursor-pointer items-center gap-3 px-4 py-3 select-none hover:bg-[#fbfaf6]">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink text-xs font-bold text-white tabular-nums">
          {title ? es.readout.chartTick : record.turn}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-ink">{title ?? es.panel.turnLabel(record.turn)}</span>
            {out && (
              <span className="rounded-full bg-line-soft px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                {es.panel.decision}: {es.panel.decisions[out.decision]}
              </span>
            )}
            {record.leader_p !== null && (
              <span
                title={es.panel.leaderPTitle}
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                  record.leader_p >= target ? "bg-ok-tint text-ok" : "bg-warn-tint text-warn"
                }`}
              >
                {es.panel.leaderP(pct(record.leader_p))}
              </span>
            )}
            {record.closure_blocked && (
              <span className="rounded-full bg-[#1f2a33] px-2 py-0.5 text-[11px] font-bold text-white">{es.panel.closureBlockedBadge}</span>
            )}
            {record.chosen_by_destroyer && (
              <span className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: roleMeta("destroyer").accent }}>
                {es.panel.destroyerBadge}
              </span>
            )}
            {record.destroyer_agrees_with_selector && (
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style={{ color: roleMeta("destroyer").accent, boxShadow: `inset 0 0 0 1px ${roleMeta("destroyer").accent}` }}
              >
                {es.panel.agreesBadge}
              </span>
            )}
            {record.changed_from_initial_pick && !record.chosen_by_destroyer && (
              <span className="rounded-full bg-[#7c3aed] px-2 py-0.5 text-[11px] font-bold text-white">{es.panel.changedBadge}</span>
            )}
            {rejections.length > 0 && (
              <span className="rounded-full bg-warn-tint px-2 py-0.5 text-[11px] font-semibold text-warn">
                {es.panel.rejectionsHeading(rejections.length)}
              </span>
            )}
            {record.fallback && (
              <span className="rounded-full bg-alert px-2 py-0.5 text-[11px] font-bold text-white">{es.panel.fallbackBadge}</span>
            )}
          </div>
          {record.question && <p className="mt-0.5 truncate text-xs text-ink-mute">{record.question.text}</p>}
        </div>
        <div className="shrink-0 text-right text-[11px] text-ink-mute tabular-nums">
          <div>{es.panel.latency(latency)}</div>
          <div>{es.panel.attempts(record.attempts.length)}</div>
        </div>
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-ink-mute transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>

      <div className="space-y-3 border-t border-line-soft px-4 py-4">
        {record.closure_blocked && (
          <div data-testid="closure-blocked" className="rounded-xl border-2 border-ink bg-[#f1f0ec] px-3.5 py-2.5">
            <p className="text-sm font-bold text-ink">
              {es.panel.closureBlocked(pct(record.leader_p ?? 0), pct(target))}
            </p>
            <p className="mt-0.5 text-[13px] text-ink-soft">{es.panel.closureBlockedDetail}</p>
          </div>
        )}

        {record.chosen_by_destroyer && out && (
          <div
            className="rounded-xl border-2 px-3.5 py-2.5"
            style={{ borderColor: roleMeta("destroyer").accent, background: roleMeta("destroyer").tint, color: roleMeta("destroyer").accent }}
          >
            <p className="text-sm font-bold">{es.panel.destroyerChosenTitle}</p>
            <p className="mt-0.5 text-[13px]">{es.panel.destroyerChosenDetail(out.hypothesis_destroyer.target_hypothesis)}</p>
            {record.changed_from_initial_pick && initial && record.question && (
              <p className="mt-0.5 text-[13px] opacity-90">{es.panel.changedDetail(initial.text, record.question.text)}</p>
            )}
          </div>
        )}

        {record.changed_from_initial_pick && !record.chosen_by_destroyer && initial && record.question && (
          <div className="rounded-xl border-2 border-[#7c3aed] bg-[#f4effe] px-3.5 py-2.5">
            <p className="text-sm font-bold text-[#5b21b6]">{es.panel.changedTitle}</p>
            <p className="mt-0.5 text-[13px] text-[#5b21b6]/90">{es.panel.changedDetail(initial.text, record.question.text)}</p>
          </div>
        )}

        {record.fallback && (
          <div className="rounded-xl border border-alert/40 bg-alert-tint px-3.5 py-2.5 text-[13px] text-alert-deep">
            {es.panel.fallbackDetail}
          </div>
        )}

        {rejections.length > 0 && (
          <div className="rounded-xl border border-warn/40 bg-warn-tint px-3.5 py-2.5">
            <p className="text-[13px] font-semibold text-[#7a4f0e]">{es.panel.rejectionsHeading(rejections.length)}</p>
            <ul className="mt-1 space-y-1.5">
              {rejections.map((a) => (
                <li key={a.attempt} className="text-xs text-[#7a4f0e]">
                  <span className="font-semibold">
                    {es.panel.attemptLabel(a.attempt)} · {es.panel.latency(a.latency_ms)}
                  </span>
                  <ul className="mt-0.5 list-disc pl-4 font-mono text-[11px]">
                    {a.issues.map((iss, k) => (
                      <li key={k}>{iss}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        )}

        {out ? <OutputSections out={out} record={record} prev={prev} /> : <p className="text-sm text-ink-mute italic">{es.panel.noOutput}</p>}

        {record.question && (
          <div className="flex flex-wrap items-baseline gap-x-2 rounded-lg bg-line-soft px-3 py-2 text-xs">
            <span className="font-semibold text-ink">{es.panel.answer}:</span>
            <span className="text-ink-soft">
              {record.answer ? answerLabel(record.question, record.answer) : es.panel.pending}
            </span>
          </div>
        )}
      </div>
    </details>
  );
}
