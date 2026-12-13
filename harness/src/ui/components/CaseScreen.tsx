import type { UseCase } from "../useCase";
import { CaregiverView } from "./CaregiverView";
import { PanelView } from "./PanelView";

export function CaseScreen({ kase }: { kase: UseCase }) {
  return (
    <div className="rise-in grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <CaregiverView kase={kase} />
      <PanelView kase={kase} />
    </div>
  );
}
