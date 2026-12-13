import { Fragment, memo, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PanelOutput } from "../../core/types";
import type { ScreeningItem, TurnRecord } from "../../engine/loop";
import { DEFAULT_LOOP_CONFIG } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { answerLabel, pct } from "../format";
import { roleMeta, type RoleId } from "../roles";
import type { CaseSnapshot } from "../useCase";

type Candidate = PanelOutput["question_chooser"]["candidates"][number];
type Origin = NonNullable<Candidate["proposed_by"]>;

export const CHOSEN = roleMeta("chooser").accent;
export const DROPPED = "#b4bfbd";
export const ALERT = "#c8322b";
const OK = "#2f7d4f";
const WARN = "#b7791f";

export type NodeKind = "start" | "screen" | "turn" | "chosen" | "dropped" | "answer" | "pending" | "note" | "end" | "alert" | "readout";
type EdgeKind = "chosen" | "dropped" | "alert" | "pending";
type EdgeDef = { from: string; to: string; kind: EdgeKind };

export type Box = { x: number; y: number; w: number; h: number; kind: NodeKind };
export type GraphLayout = {
  boxes: ReadonlyMap<string, Box>;
  width: number;
  height: number;
  /** Último nodo del tronco (lo más nuevo del caso). */
  frontier: string | null;
  /** Número del último turno dibujado. */
  latestTurn: number | null;
  /** Y del tronco, en coordenadas del lienzo. */
  trunkY: number;
};

/** Prefijo de id de todos los nodos de un turno (sirve para encuadrarlo entero). */
export const turnPrefix = (n: number) => `t${n}-`;

function originRole(o: Origin): RoleId {
  return o === "selector" ? "chooser" : o;
}

/** Salida del turno: la aceptada o, si no hubo, la última que llegó a parsearse. */
function outputOf(record: TurnRecord): PanelOutput | null {
  return record.accepted ?? [...record.attempts].reverse().find((a) => a.output !== null)?.output ?? null;
}

function chosenIdOf(record: TurnRecord, out: PanelOutput | null): string | null {
  if (record.question) return record.question.question_id;
  if (out && out.decision === "ask") return out.question_chooser.chosen_id;
  return null;
}

function Pill({ children, style, className = "" }: { children: ReactNode; style?: CSSProperties; className?: string }) {
  return (
    <span className={`inline-block rounded-full px-1.5 py-px text-[10px] leading-4 font-semibold whitespace-nowrap ${className}`} style={style}>
      {children}
    </span>
  );
}

/** Atributos que el lienzo usa para medir cada nodo. */
function nodeAttrs(id: string, kind: NodeKind) {
  return { "data-qid": id, "data-kind": kind };
}

function TurnBadges({ record, target }: { record: TurnRecord; target: number }) {
  const destroyer = roleMeta("destroyer");
  const rejections = record.attempts.filter((a) => a.issues.length > 0).length;
  return (
    <>
      {record.leader_p !== null && (
        <Pill className={`tabular-nums ${record.leader_p >= target ? "bg-ok-tint text-ok" : "bg-warn-tint text-warn"}`}>
          <span title={es.panel.leaderPTitle}>{es.panel.leaderP(pct(record.leader_p))}</span>
        </Pill>
      )}
      {record.chosen_by_destroyer && (
        <Pill className="text-white" style={{ background: destroyer.accent }}>
          {es.panel.destroyerBadge}
        </Pill>
      )}
      {record.destroyer_agrees_with_selector && (
        <Pill style={{ color: destroyer.accent, boxShadow: `inset 0 0 0 1px ${destroyer.accent}` }}>{es.panel.agreesBadge}</Pill>
      )}
      {record.changed_from_initial_pick && !record.chosen_by_destroyer && <Pill className="bg-[#7c3aed] text-white">{es.panel.changedBadge}</Pill>}
      {record.closure_blocked && <Pill className="bg-ink text-white">{es.panel.closureBlockedBadge}</Pill>}
      {rejections > 0 && <Pill className="bg-warn-tint text-warn">{es.panel.rejectionsHeading(rejections)}</Pill>}
      {record.fallback && <Pill className="bg-alert text-white">{es.panel.fallbackBadge}</Pill>}
    </>
  );
}

/** Texto largo recortado; un clic lo expande. */
function ClampText({ text, lines = 4, className = "" }: { text: string; lines?: 3 | 4; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
      title={open ? undefined : text}
      className={`w-full text-left ${open ? "block" : lines === 3 ? "line-clamp-3" : "line-clamp-4"} ${className}`}
    >
      {text}
    </button>
  );
}

function NarrativeNode({ id, narrative }: { id: string; narrative: string }) {
  return (
    <div {...nodeAttrs(id, "start")} className="qnode w-[240px] rounded-xl border border-ink/15 bg-white px-3 py-2.5 shadow-sm">
      <div className="eyebrow flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full bg-ink" aria-hidden />
        {es.tree.narrative}
      </div>
      <ClampText text={narrative} className="mt-1 text-[12.5px] leading-snug text-ink-soft" />
    </div>
  );
}

function ScreeningNode({
  id,
  items,
  triggeredIds,
  pending,
}: {
  id: string;
  items: readonly ScreeningItem[];
  triggeredIds: ReadonlySet<string>;
  pending: string | null;
}) {
  const triggered = items.some((i) => triggeredIds.has(i.question.question_id));
  return (
    <div
      {...nodeAttrs(id, triggered ? "alert" : "screen")}
      className="qnode w-[280px] rounded-xl border bg-white px-3 py-2.5 shadow-sm"
      style={{ borderColor: triggered ? `${ALERT}88` : "#cfe3d6" }}
    >
      <div className="eyebrow flex items-center gap-1.5" style={{ color: triggered ? ALERT : OK }}>
        <span className="h-2 w-2 rounded-full" style={{ background: triggered ? ALERT : OK }} aria-hidden />
        {es.tree.screening}
      </div>
      <ul className="mt-1.5 space-y-1">
        {items.length === 0 && !pending && <li className="text-[12px] text-ink-mute italic">{es.tree.screeningEmpty}</li>}
        {items.map((it, i) => {
          const hit = triggeredIds.has(it.question.question_id);
          return (
            <li
              key={`${it.question.question_id}-${i}`}
              data-testid="tree-screening-item"
              className={`rounded-lg border px-2 py-1 text-[11.5px] leading-snug ${
                hit ? "border-alert/50 bg-alert-tint text-alert-deep" : "border-line-soft bg-[#fbfaf7] text-ink-soft"
              }`}
            >
              <span>{it.question.text}</span>
              <span className={`ml-1 font-semibold ${hit ? "text-alert-deep" : "text-ink"}`}>→ {answerLabel(it.question, it.answer)}</span>
              {hit && <Pill className="mt-0.5 ml-1 bg-alert text-white uppercase">{es.tree.screeningTriggered}</Pill>}
            </li>
          );
        })}
        {pending && (
          <li className="rounded-lg border border-dashed border-line px-2 py-1 text-[11.5px] leading-snug text-ink-mute">
            {pending}{" "}
            <span className="inline-flex items-center gap-1 italic">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand" aria-hidden />
              {es.tree.awaiting}
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}

function TurnNode({
  id,
  record,
  out,
  target,
  onJump,
}: {
  id: string;
  record: TurnRecord;
  out: PanelOutput | null;
  target: number;
  onJump: (turn: number) => void;
}) {
  return (
    <button
      type="button"
      {...nodeAttrs(id, "turn")}
      data-testid="tree-turn"
      onClick={() => onJump(record.turn)}
      aria-label={es.tree.turnAria(record.turn)}
      title={es.tree.goToCard}
      className="qnode group block w-max max-w-[260px] min-w-[176px] rounded-xl border-2 border-ink bg-white px-2.5 py-2 text-left shadow-sm transition-colors hover:border-brand-deep hover:bg-brand-tint"
    >
      <span className="block">
        <span className="inline-block rounded-md bg-ink px-2 py-0.5 text-[13px] font-bold whitespace-nowrap text-white group-hover:bg-brand-deep">
          {es.panel.turnLabel(record.turn)}
        </span>
      </span>
      <span className="mt-1.5 flex flex-wrap gap-1">
        {out && out.decision !== "ask" && (
          <Pill className="bg-line-soft text-ink-soft">
            {es.panel.decision}: {es.panel.decisions[out.decision]}
          </Pill>
        )}
        <TurnBadges record={record} target={target} />
      </span>
      <span className="mt-1.5 block text-right text-[10.5px] font-medium text-ink-mute group-hover:text-brand-deep">{es.tree.goToCard} →</span>
    </button>
  );
}

function CandidateNode({ id, cand, index, chosen, tipUp = false }: { id: string; cand: Candidate; index: number; chosen: boolean; tipUp?: boolean }) {
  const origin = cand.proposed_by;
  const originMeta = origin ? roleMeta(originRole(origin)) : null;
  const why = cand.why_it_discriminates?.trim();
  return (
    <div
      {...nodeAttrs(id, chosen ? "chosen" : "dropped")}
      data-testid={chosen ? "tree-chosen" : "tree-candidate"}
      data-tip={tipUp ? "up" : undefined}
      tabIndex={why ? 0 : undefined}
      className={`qnode qcand group relative w-[248px] rounded-xl border px-2.5 py-2 ${
        chosen ? "bg-white shadow-md" : "border-line bg-[#faf9f5] opacity-80 hover:opacity-100 focus-visible:opacity-100"
      }`}
      style={chosen ? { borderColor: CHOSEN, boxShadow: `0 0 0 1.5px ${CHOSEN}, 0 4px 14px rgba(14,124,134,0.12)` } : undefined}
    >
      <div className="flex flex-wrap items-center gap-1">
        {chosen && (
          <Pill className="text-white uppercase" style={{ background: CHOSEN }}>
            {es.panel.chosen}
          </Pill>
        )}
        {origin && originMeta && (
          <Pill style={{ color: originMeta.accent, background: originMeta.tint, boxShadow: `inset 0 0 0 1px ${originMeta.accent}` }}>
            {es.panel.origin[origin]}
          </Pill>
        )}
        {index === 0 && <Pill className="border border-line bg-white text-ink-mute">{es.panel.initialPick}</Pill>}
      </div>
      <p className={`mt-1 text-[12.5px] leading-snug ${chosen ? "font-semibold text-ink" : "text-ink-soft"}`}>{cand.question.text}</p>
      {why && (
        <>
          <p className="mt-1 text-[10.5px] font-medium text-ink-mute group-hover:text-brand-deep">ⓘ {es.tree.whyToggle}</p>
          <div role="tooltip" className="qcand-tip">
            <span className="font-semibold text-white">{es.tree.whyToggle}: </span>
            {why}
          </div>
        </>
      )}
    </div>
  );
}

function ReasonBox({ reason }: { reason: string }) {
  return (
    <div data-testid="tree-choice-reason" className="w-[248px] rounded-lg bg-brand-tint px-2.5 py-1.5 text-[11.5px] leading-snug text-brand-deep">
      <span className="font-semibold">{es.panel.choiceReasonTitle}</span>
      {reason.length > 150 ? <ClampText text={reason} lines={3} className="mt-0.5" /> : <p className="mt-0.5">{reason}</p>}
    </div>
  );
}

function NoteNode({ id, text, kind }: { id: string; text: string; kind: NodeKind }) {
  return (
    <div {...nodeAttrs(id, kind)} className="qnode w-[220px] rounded-xl border border-dashed border-line bg-white px-3 py-2 text-[12px] leading-snug text-ink-mute italic">
      {text}
    </div>
  );
}

type AnswerState = { kind: "answered"; label: string } | { kind: "awaiting" } | { kind: "cut" };

function AnswerNode({ id, answer }: { id: string; answer: AnswerState }) {
  if (answer.kind === "answered") {
    return (
      <div
        {...nodeAttrs(id, "answer")}
        data-testid="tree-answer"
        className="qnode max-w-[190px] min-w-[96px] rounded-lg border px-2.5 py-1.5 text-[12px] leading-snug text-ink shadow-sm"
        style={{ borderColor: `${CHOSEN}66`, background: "#f1f9f9" }}
      >
        <div className="text-[9.5px] font-bold tracking-wider text-brand-deep uppercase">{es.tree.answerEdge}</div>
        {answer.label}
      </div>
    );
  }
  return (
    <div
      {...nodeAttrs(id, "pending")}
      data-testid="tree-answer"
      className="qnode max-w-[190px] rounded-lg border border-dashed border-line bg-white px-2.5 py-1.5 text-[12px] text-ink-mute italic"
    >
      {answer.kind === "awaiting" ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 animate-pulse rounded-full bg-brand" aria-hidden />
          {es.tree.awaiting}
        </span>
      ) : (
        es.tree.cutOff
      )}
    </div>
  );
}

function ThinkingNode({ id, turn }: { id: string; turn: number }) {
  return (
    <div
      {...nodeAttrs(id, "pending")}
      data-testid="tree-thinking"
      className="qnode qpulse flex w-[200px] items-center gap-2 rounded-xl border-2 border-dashed bg-white px-2.5 py-2"
      style={{ borderColor: CHOSEN }}
    >
      <span className="shrink-0 rounded-md border px-2 py-0.5 text-[12px] font-bold whitespace-nowrap" style={{ borderColor: CHOSEN, color: CHOSEN }}>
        {es.panel.turnLabel(turn)}
      </span>
      <span className="text-[11.5px] leading-tight text-ink-mute italic">{es.tree.thinking}</span>
    </div>
  );
}

function EndNode({ id, snap }: { id: string; snap: CaseSnapshot }) {
  const outcome = snap.outcome;
  if (!outcome) return null;
  const emergency = outcome.disposition === "emergency";
  const color = emergency ? ALERT : outcome.reason === "panel_final" ? OK : WARN;
  const flagText = (fid: string) => snap.screening.find((s) => s.question.question_id === fid)?.question.text ?? fid;
  return (
    <div
      {...nodeAttrs(id, emergency ? "alert" : "end")}
      data-testid="tree-end"
      className="qnode w-[280px] rounded-xl border-2 px-3 py-2.5 shadow-md"
      style={{ borderColor: color, background: emergency ? "#fdecea" : "#fffdf9" }}
    >
      <div className="eyebrow flex items-center gap-1.5" style={{ color }}>
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden />
        {es.tree.end}
      </div>
      <p className="mt-0.5 text-[13px] font-semibold text-ink">{es.reasons[outcome.reason]}</p>
      {outcome.disposition && (
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="font-semibold text-ink">{es.summary.disposition}:</span>
          <span className="text-ink-soft">{es.dispositions[outcome.disposition]}</span>
          <Pill className="bg-warn-tint text-warn">{es.summary.dispositionNote}</Pill>
        </p>
      )}
      {outcome.red_flags.length > 0 && (
        <div className="mt-1 text-[12px] text-alert-deep">
          <span className="font-semibold">{es.tree.redFlags}: </span>
          {outcome.red_flags.map(flagText).join(" · ")}
        </div>
      )}
      {outcome.summary_for_clinician && <ClampText text={outcome.summary_for_clinician} className="mt-1 text-[12px] leading-snug text-ink-soft" />}
    </div>
  );
}

function ReadoutNode({ id, snap }: { id: string; snap: CaseSnapshot }) {
  const readoutOut = snap.readout?.accepted ?? null;
  const leader = readoutOut?.hypothesis.differential.reduce<{ label: string; p: number } | null>(
    (best, d) => (best === null || d.p > best.p ? d : best),
    null,
  );
  const accent = roleMeta("hypothesis").accent;
  const loading = snap.readoutStatus === "loading";
  return (
    <div
      {...nodeAttrs(id, loading ? "pending" : "readout")}
      data-testid="tree-readout"
      className={`qnode w-[250px] rounded-xl border bg-white px-3 py-2.5 shadow-sm ${loading ? "qpulse border-dashed" : ""}`}
      style={{ borderColor: `${accent}66` }}
    >
      <div className="eyebrow" style={{ color: accent }}>
        {es.readout.turnTitle}
      </div>
      {loading && <p className="mt-0.5 text-[12px] text-ink-mute italic">{es.tree.readoutLoading}</p>}
      {snap.readoutStatus === "error" && <p className="mt-0.5 text-[12px] text-ink-mute italic">{es.tree.readoutError}</p>}
      {snap.readoutStatus === "done" && readoutOut && (
        <>
          {leader && (
            <p className="mt-0.5 text-[12.5px] text-ink">
              <span className="font-semibold">{leader.label}</span> <span className="tabular-nums text-ink-mute">{pct(leader.p)}</span>
            </p>
          )}
          {readoutOut.final?.summary_for_clinician && (
            <ClampText text={readoutOut.final.summary_for_clinician} className="mt-1 text-[12px] leading-snug text-ink-soft" />
          )}
        </>
      )}
    </div>
  );
}

type Column = { key: string; above?: ReactNode[]; trunk: ReactNode; below?: ReactNode[] };

type Model = { cols: Column[]; edges: EdgeDef[]; frontier: string | null; latestTurn: number | null };

/** Arma columnas (izquierda → derecha) y aristas a partir del snapshot. Solo lee el caso. */
function buildModel(snap: CaseSnapshot, onJump: (turn: number) => void): Model {
  const target = snap.setup?.certaintyTarget ?? DEFAULT_LOOP_CONFIG.certaintyTarget;
  const outcome = snap.outcome;
  const turns = snap.turns;
  const cols: Column[] = [];
  const edges: EdgeDef[] = [];
  let prev: string | null = null;
  const trunk = (key: string, node: ReactNode, id: string, kind: EdgeKind, extra?: Omit<Column, "key" | "trunk">) => {
    cols.push({ key, trunk: node, ...extra });
    if (prev) edges.push({ from: prev, to: id, kind });
    prev = id;
  };

  // Qué respuesta del chequeo disparó la emergencia: por id; si los ids no coinciden, la última respondida.
  const triggeredIds = new Set<string>();
  if (outcome?.reason === "deterministic_emergency") {
    const ids = new Set(outcome.red_flags);
    for (const it of snap.screening) if (ids.has(it.question.question_id)) triggeredIds.add(it.question.question_id);
    const last = snap.screening[snap.screening.length - 1];
    if (triggeredIds.size === 0 && turns.length === 0 && last) triggeredIds.add(last.question.question_id);
  }
  const pendingScreening = snap.phase === "screening" && snap.pending ? snap.pending.text : null;

  if (snap.state) trunk("start", <NarrativeNode id="start" narrative={snap.state.narrative} />, "start", "chosen");
  trunk(
    "screen",
    <ScreeningNode id="screen" items={snap.screening} triggeredIds={triggeredIds} pending={pendingScreening} />,
    "screen",
    "chosen",
  );

  const lastIdx = turns.length - 1;
  turns.forEach((t, i) => {
    const n = t.turn;
    const p = turnPrefix(n);
    const out = outputOf(t);
    const cands = out?.question_chooser.candidates ?? [];
    const chosenId = chosenIdOf(t, out);
    const chosenIdx = chosenId === null ? -1 : cands.findIndex((c) => c.question.question_id === chosenId);
    const nodeId = `${p}node`;
    trunk(`${p}node`, <TurnNode id={nodeId} record={t} out={out} target={target} onJump={onJump} />, nodeId, "chosen");

    // Descartadas: mitad arriba, mitad abajo del tronco.
    const dropped = cands.map((c, idx) => ({ c, idx })).filter(({ idx }) => idx !== chosenIdx);
    const half = Math.ceil(dropped.length / 2);
    const leaf =
      (tipUp: boolean) =>
      ({ c, idx }: { c: Candidate; idx: number }) => {
        const id = `${p}c${idx}`;
        edges.push({ from: nodeId, to: id, kind: "dropped" });
        return <CandidateNode key={id} id={id} cand={c} index={idx} chosen={false} tipUp={tipUp} />;
      };
    const above = dropped.slice(0, half).map(leaf(true));
    const below = dropped.slice(half).map(leaf(false));
    const reason = out?.question_chooser.choice_reason?.trim();
    const chosenCand = chosenIdx >= 0 ? cands[chosenIdx] : undefined;

    if (chosenCand) {
      const id = `${p}c${chosenIdx}`;
      if (reason) below.unshift(<ReasonBox key={`${p}reason`} reason={reason} />);
      trunk(`${p}cands`, <CandidateNode id={id} cand={chosenCand} index={chosenIdx} chosen />, id, "chosen", { above, below });
    } else {
      const id = `${p}note`;
      const text =
        cands.length === 0
          ? es.tree.noCandidates
          : out && out.decision !== "ask"
            ? es.tree.decidedHere(es.panel.decisions[out.decision])
            : es.tree.noChosen;
      const decided = out !== null && out.decision !== "ask";
      trunk(`${p}cands`, <NoteNode id={id} text={text} kind="note" />, id, decided ? "chosen" : "dropped", { above, below });
    }

    if (!chosenCand) return;
    const q = t.question;
    let answer: AnswerState | null = null;
    if (q && t.answer) answer = { kind: "answered", label: answerLabel(q, t.answer) };
    else if (i === lastIdx && snap.phase === "asking") answer = { kind: "awaiting" };
    else if (q && outcome) answer = { kind: "cut" };
    if (answer) {
      const id = `${p}ans`;
      trunk(`${p}ans`, <AnswerNode id={id} answer={answer} />, id, answer.kind === "answered" ? "chosen" : "pending");
    }
  });

  if (snap.phase === "thinking") {
    const n = (turns[lastIdx]?.turn ?? 0) + 1;
    trunk("thinking", <ThinkingNode id="thinking" turn={n} />, "thinking", "pending");
  }
  if (outcome) {
    trunk("end", <EndNode id="end" snap={snap} />, "end", outcome.disposition === "emergency" ? "alert" : "chosen");
    if (snap.readoutStatus !== "idle") trunk("readout", <ReadoutNode id="readout" snap={snap} />, "readout", "pending");
  }

  return { cols, edges, frontier: prev, latestTurn: turns[lastIdx]?.turn ?? null };
}

function sameBoxes(a: ReadonlyMap<string, Box>, b: ReadonlyMap<string, Box>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    const w = b.get(k);
    if (!w || w.x !== v.x || w.y !== v.y || w.w !== v.w || w.h !== v.h || w.kind !== v.kind) return false;
  }
  return true;
}

function curve(a: Box, b: Box): string {
  const x1 = a.x + a.w;
  const y1 = a.y + a.h / 2;
  const x2 = b.x;
  const y2 = b.y + b.h / 2;
  const dx = Math.max(22, (x2 - x1) * 0.55);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

const EDGE_STYLE: Record<EdgeKind, { stroke: string; width: number; dash?: string; marker?: string }> = {
  chosen: { stroke: CHOSEN, width: 2.5, marker: "url(#qarrow-chosen)" },
  alert: { stroke: ALERT, width: 3, marker: "url(#qarrow-alert)" },
  dropped: { stroke: DROPPED, width: 1.6, dash: "5 4" },
  pending: { stroke: CHOSEN, width: 2, dash: "4 5" },
};

function Edges({ edges, boxes, width, height }: { edges: readonly EdgeDef[]; boxes: ReadonlyMap<string, Box>; width: number; height: number }) {
  return (
    <svg className="qcanvas-edges" width={width} height={height} aria-hidden>
      <defs>
        <marker id="qarrow-chosen" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill={CHOSEN} />
        </marker>
        <marker id="qarrow-alert" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill={ALERT} />
        </marker>
      </defs>
      {edges.map((e) => {
        const a = boxes.get(e.from);
        const b = boxes.get(e.to);
        if (!a || !b) return null;
        const s = EDGE_STYLE[e.kind];
        const cutX = b.x + b.w;
        const cutY = b.y + b.h / 2;
        return (
          <g key={`${e.from}>${e.to}`} className={e.kind === "pending" ? "qedge-pending" : undefined}>
            <path d={curve(a, b)} fill="none" stroke={s.stroke} strokeWidth={s.width} strokeDasharray={s.dash} strokeLinecap="round" markerEnd={s.marker} />
            {e.kind === "dropped" && (
              // Rama cortada: un tramo corto a la derecha de la hoja que termina en una barra.
              <path d={`M${cutX + 4},${cutY} h12 M${cutX + 16},${cutY - 5} v10`} fill="none" stroke={DROPPED} strokeWidth={1.6} strokeLinecap="round" strokeDasharray="3 3" />
            )}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Lienzo del árbol en una grilla de 3 filas: descartadas arriba, tronco al medio, descartadas abajo.
 * Mide cada nodo después del layout y dibuja las aristas en SVG.
 */
export const QuestionTreeGraph = memo(function QuestionTreeGraph({
  snap,
  onJump,
  onLayout,
}: {
  snap: CaseSnapshot;
  onJump: (turn: number) => void;
  onLayout: (layout: GraphLayout) => void;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<ReadonlyMap<string, Box>>(() => new Map());
  const [size, setSize] = useState({ w: 0, h: 0 });
  const boxesRef = useRef(boxes);
  const sizeRef = useRef(size);
  const model = buildModel(snap, onJump);
  const modelRef = useRef(model);
  modelRef.current = model;
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const measure = () => {
      const next = new Map<string, Box>();
      for (const el of layer.querySelectorAll<HTMLElement>("[data-qid]")) {
        let x = 0;
        let y = 0;
        let e: HTMLElement | null = el;
        while (e && e !== layer) {
          x += e.offsetLeft;
          y += e.offsetTop;
          const parent: Element | null = e.offsetParent;
          e = parent instanceof HTMLElement ? parent : null;
        }
        const id = el.dataset.qid ?? "";
        next.set(id, { x, y, w: el.offsetWidth, h: el.offsetHeight, kind: (el.dataset.kind ?? "note") as NodeKind });
      }
      const w = layer.offsetWidth;
      const h = layer.offsetHeight;
      const changed = !sameBoxes(next, boxesRef.current) || w !== sizeRef.current.w || h !== sizeRef.current.h;
      if (changed) {
        boxesRef.current = next;
        sizeRef.current = { w, h };
        setBoxes(next);
        setSize({ w, h });
      }
      const m = modelRef.current;
      onLayoutRef.current({
        boxes: next,
        width: w,
        height: h,
        frontier: m.frontier,
        latestTurn: m.latestTurn,
        trunkY: h / 2,
      });
    };
    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(layer);
    for (const el of layer.querySelectorAll<HTMLElement>("[data-qid]")) ro.observe(el);
    return () => ro.disconnect();
  });

  return (
    <div ref={layerRef} className="qcanvas-grid">
      <Edges edges={model.edges} boxes={boxes} width={size.w} height={size.h} />
      {model.cols.map((c, i) => (
        <Fragment key={c.key}>
          {c.above && c.above.length > 0 && (
            <div className="qcanvas-above" style={{ gridColumn: i + 1, gridRow: 1 }}>
              {c.above}
            </div>
          )}
          {/* Sin hojas, el nodo ocupa las 3 filas (centrado = tronco) y no estira la fila del medio. */}
          <div className="qcanvas-trunk" style={{ gridColumn: i + 1, gridRow: (c.above?.length ?? 0) + (c.below?.length ?? 0) > 0 ? 2 : "1 / 4" }}>
            {c.trunk}
          </div>
          {c.below && c.below.length > 0 && (
            <div className="qcanvas-below" style={{ gridColumn: i + 1, gridRow: 3 }}>
              {c.below}
            </div>
          )}
        </Fragment>
      ))}
    </div>
  );
});
