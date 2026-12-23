import { useEffect, useState } from "react";
import * as api from "./api";
import type { CareTeam } from "./api";

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** Who is responsible for this patient, which doctors treated them, and which doctors opened the record. */
export default function CareHistory({ patientId, meId, onAuthLost }: { patientId: number; meId: number; onAuthLost: () => void }) {
  const [team, setTeam] = useState<CareTeam | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setTeam(null); setError("");
    api.getCareTeam(patientId).then(setTeam)
      .catch((e) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message)));
  }, [patientId]);

  const you = (id: number) => (id === meId ? " (you)" : "");

  return (
    <section className="card">
      <details>
        <summary><b>Care history</b> <small className="muted">who treated and who opened this record</small></summary>
        {error && <div className="err">{error}</div>}
        {!team && !error && <p className="muted">Loading…</p>}
        {team && (
          <>
            <p><b>Assigned doctors:</b> {team.assigned.length ? team.assigned.map((d) => d.name + you(d.id)).join(", ") : "nobody yet"}</p>
            <b>Treated by</b>
            {team.treated.length === 0 && <p className="muted">No prescriptions signed yet.</p>}
            {team.treated.map((t) => (
              <div key={t.doctor_id} className="visit">
                <span><b>{t.doctor}{you(t.doctor_id)}</b> · {t.visits} {t.visits === 1 ? "prescription" : "prescriptions"}</span>
                <small className="muted"> · last {when(t.last_at)}</small>
              </div>
            ))}
            <p />
            <b>Opened the record</b>
            {team.viewed.length === 0 && <p className="muted">Nobody yet.</p>}
            {team.viewed.map((v) => (
              <div key={v.doctor_id} className="visit">
                <span><b>{v.doctor}{you(v.doctor_id)}</b> · {v.times} {v.times === 1 ? "time" : "times"}</span>
                <small className="muted"> · last {when(v.last_at)}</small>
              </div>
            ))}
          </>
        )}
      </details>
    </section>
  );
}
