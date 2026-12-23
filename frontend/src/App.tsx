import logo from "./assets/logo-symbol.svg";
import { useEffect, useState } from "react";
import * as api from "./api";
import type { AnalyzeResult, Doctor, FormularyItem, Medicine, Patient, QA, Visit } from "./api";
import AskPanel from "./AskPanel";
import AssignPatient from "./AssignPatient";
import CareHistory from "./CareHistory";
import DoctorsManager from "./DoctorsManager";
import Login from "./Login";
import MedicinesManager from "./MedicinesManager";
import PatientForm from "./PatientForm";
import ProfileForm from "./ProfileForm";

const LIKELIHOOD: Record<string, string> = {
  most_likely: "Most likely", possible: "Possible", less_likely: "Less likely",
};

interface WorkspaceProps {
  me: Doctor;
  onMe: (d: Doctor) => void;
  onLogout: () => void;
  onAuthLost: () => void;
}

function Workspace({ me, onMe, onLogout, onAuthLost }: WorkspaceProps) {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [complaint, setComplaint] = useState("");
  const [qa, setQa] = useState<QA[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [items, setItems] = useState<Medicine[]>([]);
  const [formulary, setFormulary] = useState<FormularyItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<"none" | "add" | "edit" | "profile" | "medicines" | "doctors" | "assign">("none");
  const [mineOnly, setMineOnly] = useState(false);

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));

  useEffect(() => { api.getPatients().then(setPatients).catch(fail); }, []);

  const loadHistory = (id: number) => api.getHistory(id).then(setVisits).catch(fail);
  useEffect(() => { setVisits(null); if (patient) loadHistory(patient.id); }, [patient?.id]);

  const reset = () => { setQa([]); setAnswers([]); setResult(null); setItems([]); setPdfUrl(""); setError(""); };

  const run = async (history: QA[]) => {
    if (!patient) return;
    setBusy(true); setError("");
    try {
      const r = await api.analyze(patient.id, complaint, history);
      setResult(r); setQa(history); setAnswers(r.questions.map(() => ""));
      setItems(r.medicines);
    } catch (e) { fail(e); }
    setBusy(false);
  };

  // The doctor's own prescription, no AI: the same draft card with no medicines. The formulary picker, the
  // safety verdicts and the server-side re-check on signing are exactly the same as for an AI draft.
  const manual = result?.provider === "manual";
  const startManual = () => {
    if (!patient) return;
    setError(""); setPdfUrl(""); setQa([]); setAnswers([]); setItems([]);
    setResult({ status: "ready", questions: [], assessments: [], medicines: [], removed: [], red_flags: [], provider: "manual" });
  };
  const startAnalyze = () => {
    if (manual && items.length > 0 && !window.confirm("Replace your own prescription with the AI's suggestion?")) return;
    setPdfUrl(""); run([]);
  };

  const submitAnswers = () => {
    if (!result) return;
    run([...qa, ...result.questions.map((q, i) => ({ question: q, answer: answers[i] || "(not available)" }))]);
  };

  // Fetched per patient and per draft, so verdicts always match the current allergies and medicines.
  useEffect(() => {
    setFormulary([]);
    if (patient && result?.status === "ready") api.getFormulary(patient.id).then(setFormulary).catch(fail);
  }, [patient?.id, result]);

  const addItem = (name: string) => {
    const f = formulary.find((x) => x.name === name);
    if (!f || f.blocked) return;
    setItems([...items, { name: f.name, dose: "", frequency: "", duration: "", instructions: "", warnings: f.warnings }]);
  };

  const incomplete = items.some((m) => !m.dose.trim() || !m.frequency.trim() || !m.duration.trim());

  const editItem = (i: number, k: keyof Medicine, v: string) =>
    setItems(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));

  const approve = async () => {
    if (!patient || !result) return;
    if (!me.profile_complete) { setForm("profile"); return; }
    setBusy(true); setError("");
    try {
      const r = await api.sign(patient.id, complaint, result.assessments, items, manual ? "manual" : "ai");
      setPdfUrl(r.pdf_url);
      loadHistory(patient.id);
    } catch (e) { fail(e); }
    setBusy(false);
  };

  const saved = (p: Patient) => {
    setPatients((prev) => [...prev.filter((x) => x.id !== p.id), p].sort((a, b) => a.name.localeCompare(b.name)));
    const changed = patient?.id !== p.id || form === "edit";
    setPatient(p);
    if (changed && form === "edit") reset(); // allergies etc. may have changed: old AI draft is stale
    setForm("none");
  };

  const removePatient = async () => {
    if (!patient) return;
    if (!window.confirm(`Delete ${patient.name}? They are removed from the list. Signed prescriptions are kept.`)) return;
    try {
      await api.deletePatient(patient.id);
      setPatients((prev) => prev.filter((x) => x.id !== patient.id));
      setPatient(null); setComplaint(""); reset();
    } catch (e) { fail(e); }
  };

  const shown = patients.filter((p) => p.name.toLowerCase().includes(search.toLowerCase())
    && (!mineOnly || !!p.doctors?.some((d) => d.id === me.id)));
  const assignedToMe = !!patient?.doctors?.some((d) => d.id === me.id);
  // Any doctor can add or remove themselves. Assigning other doctors is admin only (the server enforces it too).
  const toggleMe = async () => {
    if (!patient) return;
    setError("");
    try {
      const p = await (assignedToMe ? api.unassignMe(patient.id) : api.assignMe(patient.id));
      setPatients((prev) => prev.map((x) => (x.id === p.id ? p : x)));
      setPatient(p);
    } catch (e) { fail(e); }
  };

  return (
    <div className="app">
      <aside>
        <div className="me">
          {me.picture && <img src={me.picture} alt="" referrerPolicy="no-referrer" />}
          <div>
            <b>{me.name}</b>
            <small>{me.email}</small>
          </div>
        </div>
        <div className="me-actions">
          <button className="link plain" onClick={() => setForm("profile")}>Profile</button>
          <button className="link plain" onClick={() => setForm("medicines")}>Medicines</button>
          {me.is_admin && <button className="link plain" onClick={() => setForm("doctors")}>Doctors</button>}
          <button className="link plain" onClick={onLogout}>Sign out</button>
        </div>
        <h2>Patients</h2>
        <button className="primary wide" onClick={() => setForm("add")}>+ Add patient</button>
        <input className="search" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="me-actions">
          <button className={"link " + (mineOnly ? "plain" : "")} onClick={() => setMineOnly(false)}>All patients</button>
          <button className={"link " + (mineOnly ? "" : "plain")} onClick={() => setMineOnly(true)}>My patients</button>
        </div>
        {shown.map((p) => (
          <button key={p.id} className={"pt" + (patient?.id === p.id ? " on" : "")}
            onClick={() => { setPatient(p); setComplaint(""); reset(); }}>
            <b>{p.name}</b><span>{p.age}y · {p.sex}{p.pregnant ? " · pregnant" : ""}</span>
          </button>
        ))}
        {shown.length === 0 && <p className="muted"><small>No patients found.</small></p>}
      </aside>

      <main>
        <h1 className="brand"><img src={logo} alt="" />Clinic AI <small>doctor assistant · AI drafts, doctor decides</small></h1>
        {error && <div className="err">{error}</div>}
        {!patient ? <p>Select a patient, or add a new one.</p> : (
          <>
            <section className="card">
              <div className="row">
                <span><b>{patient.name}</b> · {patient.age}y · {patient.weight_kg} kg</span>
                <span>
                  <button className="link plain" onClick={() => setForm("edit")}>Edit patient</button>{" "}
                  <button className="link" onClick={removePatient}>Delete</button>
                </span>
              </div>
              <div className="tags">
                <span className="tag">
                  Doctors: {patient.doctors?.length ? patient.doctors.map((d) => d.name).join(", ") : "nobody yet"}
                  {" · "}<button className="link plain" onClick={toggleMe}>{assignedToMe ? "Remove me" : "Assign to me"}</button>
                  {me.is_admin && <> · <button className="link plain" onClick={() => setForm("assign")}>Manage</button></>}
                </span>
                <span className="tag red">Allergies: {patient.allergies.join(", ") || "none"}</span>
                <span className="tag">Conditions: {patient.conditions.join(", ") || "none"}</span>
                <span className="tag">Current meds: {patient.current_meds.join(", ") || "none"}</span>
              </div>
            </section>

            <section className="card">
              <details>
                <summary><b>Visit history</b> ({visits ? visits.length : "loading…"})</summary>
                {visits && visits.length === 0 && <p className="muted">No previous visits.</p>}
                {(visits ?? []).map((v) => (
                  <div key={v.id} className="visit">
                    <div className="row">
                      <span><b>{v.issued_at}</b> <small className="muted">{v.doctor}</small></span>
                      <a href={v.pdf_url} target="_blank" rel="noreferrer">PDF</a>
                    </div>
                    <div>{v.complaint}</div>
                    {v.assessments[0] && <small>Dx: {v.assessments.map((a) => a.condition).join(", ")}</small>}
                    <div className="tags">
                      {v.items.map((m, i) => <span key={i} className="tag">{m.name} {m.dose}</span>)}
                    </div>
                  </div>
                ))}
              </details>
            </section>

            <CareHistory key={`${patient.id}:${visits?.length ?? 0}:${patient.doctors?.map((d) => d.id).join(",")}`} patientId={patient.id} meId={me.id}
              onAuthLost={onAuthLost} />

            <AskPanel key={patient.id} patientId={patient.id} onAuthLost={onAuthLost} />

            <section className="card">
              <label>Complaint &amp; examination findings</label>
              <textarea rows={4} value={complaint} onChange={(e) => setComplaint(e.target.value)}
                placeholder="e.g. 3 days of sore throat, fever 38.5, white patches on tonsils, no cough" />
              <div className="actions" style={{ justifyContent: "flex-start" }}>
                <button className="primary" disabled={busy || !complaint.trim()} onClick={startAnalyze}>
                  {busy ? "Thinking…" : "Analyze with AI"}
                </button>
                <button className="secondary" disabled={busy || !complaint.trim()} onClick={startManual}>
                  Write prescription myself
                </button>
              </div>
              <small className="muted">The AI is optional. If you already know what to prescribe, write it yourself:
                the same safety checks apply and nothing is signed until you approve.</small>
            </section>

            {result?.status === "needs_info" && (
              <section className="card ask">
                <b>The AI needs more information:</b>
                {result.questions.map((q, i) => (
                  <div key={i}>
                    <label>{q}</label>
                    <input value={answers[i] ?? ""} onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} />
                  </div>
                ))}
                <button className="primary" disabled={busy} onClick={submitAnswers}>Submit answers</button>
              </section>
            )}

            {result?.status === "ready" && (
              <>
                {result.red_flags.length > 0 && <div className="err">⚠ {result.red_flags.join(" · ")}</div>}
                {result.assessments.length > 0 && (
                  <section className="card">
                    <h3>Possible conditions</h3>
                    {result.assessments.map((a, i) => (
                      <div key={i} className="assess">
                        <b>{a.condition}</b> <span className={"tag " + a.likelihood}>{LIKELIHOOD[a.likelihood] ?? a.likelihood}</span>
                        <p>{a.reasoning}</p>
                      </div>
                    ))}
                  </section>
                )}

                <section className="card">
                  <h3>{manual ? "Your prescription" : "Suggested prescription"}{" "}
                    <small>{manual ? "(written by you, no AI)" : "(edit freely)"}</small></h3>
                  {items.map((m, i) => (
                    <div key={i} className="med">
                      <div className="row"><b>{m.name}</b>
                        <button className="link" disabled={!!pdfUrl} onClick={() => setItems(items.filter((_, j) => j !== i))}>remove</button></div>
                      {m.for_condition && <small>for {m.for_condition}</small>}
                      {!m.for_condition && <small className="muted">Typical: {formulary.find((f) => f.name === m.name)?.typical_dose}</small>}
                      {m.warnings?.map((w, k) => <div key={k} className="warn">⚠ {w.message}</div>)}
                      <div className="grid">
                        <textarea rows={2} value={m.dose} onChange={(e) => editItem(i, "dose", e.target.value)} placeholder="dose" />
                        <textarea rows={2} value={m.frequency} onChange={(e) => editItem(i, "frequency", e.target.value)} placeholder="frequency" />
                        <textarea rows={2} value={m.duration} onChange={(e) => editItem(i, "duration", e.target.value)} placeholder="duration" />
                      </div>
                      <textarea rows={2} value={m.instructions ?? ""} onChange={(e) => editItem(i, "instructions", e.target.value)} placeholder="instructions" />
                    </div>
                  ))}
                  {result.removed.map((r, i) => (
                    <div key={i} className="removed">Blocked: {r.name}. {r.reason}</div>
                  ))}
                  <select className="add-med" value="" disabled={!!pdfUrl} aria-label="Add medicine"
                    onChange={(e) => addItem(e.target.value)}>
                    <option value="">+ Add medicine from the clinic formulary…</option>
                    {formulary.filter((f) => !items.some((m) => m.name === f.name)).map((f) => (
                      <option key={f.name} value={f.name} disabled={f.blocked}>
                        {f.name}
                        {f.blocked ? ` (blocked: ${f.warnings.filter((w) => w.severity === "block").map((w) => w.message).join("; ")})`
                          : f.warnings.length ? " (⚠ has a warning)" : ""}
                      </option>
                    ))}
                  </select>
                  {incomplete && <div className="warn">Fill in dose, frequency and duration for every medicine before signing.</div>}
                  <button className="primary" disabled={busy || items.length === 0 || incomplete || !!pdfUrl} onClick={approve}>
                    {pdfUrl ? "Signed" : "Approve & sign"}
                  </button>
                  {pdfUrl && (
                    <div className="ok">
                      Prescription signed. <a href={pdfUrl} target="_blank" rel="noreferrer">Open PDF</a>
                    </div>
                  )}
                </section>
              </>
            )}
            {result && !manual && <small className="muted">Model provider: {result.provider}</small>}
          </>
        )}
      </main>

      {form === "medicines" && (
        // A changed formulary makes the current AI draft stale, the same as editing the patient does.
        <MedicinesManager onClose={(changed) => { if (changed) reset(); setForm("none"); }} onAuthLost={onAuthLost} />
      )}
      {form === "doctors" && <DoctorsManager me={me} onClose={() => setForm("none")} onAuthLost={onAuthLost} />}
      {form === "assign" && patient && me.is_admin && (
        <AssignPatient patient={patient} onSaved={saved} onCancel={() => setForm("none")} onAuthLost={onAuthLost} />
      )}
      {form === "add" && <PatientForm onSaved={saved} onCancel={() => setForm("none")} onAuthLost={onAuthLost} />}
      {form === "edit" && patient && (
        <PatientForm patient={patient} onSaved={saved} onCancel={() => setForm("none")} onAuthLost={onAuthLost} />
      )}
      {form === "profile" && (
        <ProfileForm doctor={me} onSaved={(d) => { onMe(d); setForm("none"); }} onCancel={() => setForm("none")} />
      )}
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState<Doctor | null | undefined>(undefined); // undefined = checking session

  useEffect(() => { api.getMe().then(setMe).catch(() => setMe(null)); }, []);

  const logout = async () => { await api.logout().catch(() => undefined); setMe(null); };

  if (me === undefined) return null;
  if (me === null) return <Login onLogin={setMe} />;
  if (!me.profile_complete) return <ProfileForm doctor={me} required onSaved={setMe} />;
  return (
    <>
      {import.meta.env.VITE_DEMO && <div className="demo-banner">Live demo: fictional patients, scripted AI answers, no real data. Try Aisha (penicillin allergy) or John (on warfarin).</div>}
      <Workspace me={me} onMe={setMe} onLogout={logout} onAuthLost={() => setMe(null)} />
    </>
  );
}
