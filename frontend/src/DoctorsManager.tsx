import { useEffect, useState } from "react";
import * as api from "./api";
import type { Doctor, ManagedDoctor } from "./api";

interface Props {
  me: Doctor;
  onClose: () => void;
  onAuthLost: () => void;
}

/** Admin only: choose who may sign in. Removing a doctor archives them, their prescriptions stay valid. */
export default function DoctorsManager({ me, onClose, onAuthLost }: Props) {
  const [doctors, setDoctors] = useState<ManagedDoctor[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"doctor" | "admin">("doctor");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));
  const load = () => api.getDoctors().then(setDoctors).catch(fail);
  useEffect(() => { load(); }, []);

  const add = async (d: { email: string; name: string; role: "doctor" | "admin" }) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api.addDoctor(d);
      setNotice(`${d.email} can now sign in with that Google account.`);
      setEmail(""); setName(""); setRole("doctor");
      await load();
    } catch (e) { fail(e); }
    setBusy(false);
  };

  const remove = async (d: ManagedDoctor) => {
    if (!window.confirm(`Remove ${d.name} (${d.email})? They are signed out and cannot sign in again until an admin restores them. Their signed prescriptions stay valid.`)) return;
    setError(""); setNotice("");
    try { await api.removeDoctor(d.id); await load(); } catch (e) { fail(e); }
  };

  const active = doctors.filter((d) => !d.archived);
  const removed = doctors.filter((d) => d.archived);

  return (
    <div className="overlay">
      <div className="card modal big">
        <h3>Doctors <small>who can sign in · {active.length}</small></h3>
        {error && <div className="err">{error}</div>}
        {notice && <p className="muted"><small>{notice}</small></p>}

        <label>Add a doctor <small>(they sign in with this Google account)</small></label>
        <div className="grid">
          <div><input type="email" placeholder="doctor@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div><input placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div>
            <select value={role} onChange={(e) => setRole(e.target.value as "doctor" | "admin")}>
              <option value="doctor">Doctor</option>
              <option value="admin">Admin (can manage doctors)</option>
            </select>
          </div>
        </div>
        <div className="actions">
          <button className="primary" disabled={busy || !email.trim()} onClick={() => add({ email, name, role })}>Add doctor</button>
        </div>

        <div className="drugs">
          {active.map((d) => (
            <div key={d.id} className="med">
              <div className="row">
                <b>{d.name}{d.id === me.id && " (you)"}</b>
                {d.id !== me.id && !d.permanent && <button className="link" onClick={() => remove(d)}>Remove</button>}
              </div>
              <small>{d.email}</small>
              <div className="tags">
                <span className="tag">{d.role === "admin" ? "Admin" : "Doctor"}</span>
                {d.permanent && <span className="tag">Set in server settings</span>}
                {!d.profile_complete && <span className="tag red">Has not completed profile</span>}
              </div>
            </div>
          ))}
          {removed.length > 0 && <h4>Removed</h4>}
          {removed.map((d) => (
            <div key={d.id} className="med">
              <div className="row">
                <b>{d.name}</b>
                <button className="link plain" disabled={busy} onClick={() => add({ email: d.email, name: d.name, role: d.role })}>Restore</button>
              </div>
              <small>{d.email}</small>
            </div>
          ))}
        </div>
        <div className="actions"><button className="secondary" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
