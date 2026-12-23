import { useEffect, useState } from "react";
import { Accordion, Alert, ListGroup, Spinner } from "react-bootstrap";
import * as api from "./api";
import type { CareTeam } from "./api";

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

interface Props { patientId: number; meId: number; refreshKey: string; onAuthLost: () => void }

/** Who is responsible for this patient, which doctors treated them, and which doctors opened the record.
 *  `refreshKey` reloads the data without closing the panel (a new prescription, a changed assignment). */
export default function CareHistory({ patientId, meId, refreshKey, onAuthLost }: Props) {
  const [team, setTeam] = useState<CareTeam | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { setTeam(null); setError(""); }, [patientId]);
  useEffect(() => {
    api.getCareTeam(patientId).then(setTeam)
      .catch((e) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message)));
  }, [patientId, refreshKey]);

  const you = (id: number) => (id === meId ? " (you)" : "");

  return (
    <Accordion className="mb-3">
      <Accordion.Item eventKey="care">
        <Accordion.Header>
          <b>Care history</b><span className="text-body-secondary small ms-2 d-none d-sm-inline">who treated and who opened this record</span>
        </Accordion.Header>
        <Accordion.Body>
          {error && <Alert variant="danger">{error}</Alert>}
          {!team && !error && <Spinner animation="border" size="sm" role="status" aria-label="Loading" />}
          {team && (
            <>
              <p><b>Assigned doctors:</b> {team.assigned.length ? team.assigned.map((d) => d.name + you(d.id)).join(", ") : "nobody yet"}</p>
              <h6>Treated by</h6>
              <ListGroup variant="flush" className="mb-3">
                {team.treated.length === 0 && <ListGroup.Item className="text-body-secondary px-0">No prescriptions signed yet.</ListGroup.Item>}
                {team.treated.map((t) => (
                  <ListGroup.Item key={t.doctor_id} className="px-0 d-flex flex-wrap justify-content-between gap-1">
                    <span><b>{t.doctor}{you(t.doctor_id)}</b> · {t.visits} {t.visits === 1 ? "prescription" : "prescriptions"}</span>
                    <small className="text-body-secondary">last {when(t.last_at)}</small>
                  </ListGroup.Item>
                ))}
              </ListGroup>
              <h6>Opened the record</h6>
              <ListGroup variant="flush">
                {team.viewed.length === 0 && <ListGroup.Item className="text-body-secondary px-0">Nobody yet.</ListGroup.Item>}
                {team.viewed.map((v) => (
                  <ListGroup.Item key={v.doctor_id} className="px-0 d-flex flex-wrap justify-content-between gap-1">
                    <span><b>{v.doctor}{you(v.doctor_id)}</b> · {v.times} {v.times === 1 ? "time" : "times"}</span>
                    <small className="text-body-secondary">last {when(v.last_at)}</small>
                  </ListGroup.Item>
                ))}
              </ListGroup>
            </>
          )}
        </Accordion.Body>
      </Accordion.Item>
    </Accordion>
  );
}
