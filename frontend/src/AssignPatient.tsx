import { useEffect, useState } from "react";
import * as api from "./api";
import type { DirectoryDoctor, Patient } from "./api";

interface Props {
  patient: Patient;
  onSaved: (p: Patient) => void;
  onCancel: () => void;
  onAuthLost: () => void;
}

/** Choose which doctor a patient belongs to. The server decides who is allowed to change it. */
export default function AssignPatient({ patient, onSaved, onCancel, onAuthLost }: Props) {
  const [doctors, setDoctors] = useState<DirectoryDoctor[]>([]);
  const [chosen, setChosen] = useState(patient.assigned_to ? String(patient.assigned_to) : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));
  useEffect(() => { api.getDirectory().then(setDoctors).catch(fail); }, []);

  const save = async () => {
    setBusy(true); setError("");
    try { onSaved(await api.assignPatient(patient.id, Number(chosen))); } catch (e) { fail(e); setBusy(false); }
  };

  return (
    <div className="overlay">
      <div className="card modal">
        <h3>Assign {patient.name}</h3>
        {error && <div className="err">{error}</div>}
        <label>Responsible doctor</label>
        <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Choose…</option>
          {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}{d.clinic ? ` · ${d.clinic}` : ""}</option>)}
        </select>
        <p className="muted"><small>All doctors can still open this record. Every change is recorded in the audit log.</small></p>
        <div className="actions">
          <button className="secondary" onClick={onCancel}>Cancel</button>
          <button className="primary" disabled={busy || !chosen || chosen === String(patient.assigned_to)} onClick={save}>Assign</button>
        </div>
      </div>
    </div>
  );
}
