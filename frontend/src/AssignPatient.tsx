import { useEffect, useState } from "react";
import * as api from "./api";
import type { DirectoryDoctor, Patient } from "./api";

interface Props {
  patient: Patient;
  onSaved: (p: Patient) => void;
  onCancel: () => void;
  onAuthLost: () => void;
}

/** Admin only: choose all the doctors a patient is assigned to. Several are allowed. */
export default function AssignPatient({ patient, onSaved, onCancel, onAuthLost }: Props) {
  const [doctors, setDoctors] = useState<DirectoryDoctor[]>([]);
  const [chosen, setChosen] = useState<number[]>((patient.doctors ?? []).map((d) => d.id));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));
  useEffect(() => { api.getDirectory().then(setDoctors).catch(fail); }, []);

  const toggle = (id: number) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const save = async () => {
    setBusy(true); setError("");
    try { onSaved(await api.setPatientDoctors(patient.id, chosen)); } catch (e) { fail(e); setBusy(false); }
  };

  return (
    <div className="overlay">
      <div className="card modal">
        <h3>Doctors for {patient.name}</h3>
        {error && <div className="err">{error}</div>}
        <label>Assigned doctors <small>(tick as many as needed)</small></label>
        {doctors.map((d) => (
          <label key={d.id} className="check">
            <input type="checkbox" checked={chosen.includes(d.id)} onChange={() => toggle(d.id)} />
            {d.name}{d.clinic ? ` · ${d.clinic}` : ""}
          </label>
        ))}
        <p className="muted"><small>All doctors can still open this record, and any doctor can add themselves. Every change is recorded in the audit log.</small></p>
        <div className="actions">
          <button className="secondary" onClick={onCancel}>Cancel</button>
          <button className="primary" disabled={busy} onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
