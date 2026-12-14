import { useEffect, useState } from "react";
import * as api from "./api";
import type { Drug, DrugInput } from "./api";

interface Props {
  onClose: (changed: boolean) => void;
  onAuthLost: () => void;
}

const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** View, add, edit and delete the clinic formulary. */
export default function MedicinesManager({ onClose, onAuthLost }: Props) {
  const [drugs, setDrugs] = useState<Drug[]>([]);
  const [editing, setEditing] = useState<Drug | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));
  const load = () => api.getMedicines().then(setDrugs).catch(fail);
  useEffect(() => { load(); }, []);

  const remove = async (d: Drug) => {
    if (!window.confirm(`Delete ${d.name} from the formulary? Signed prescriptions are not affected.`)) return;
    setError("");
    try { await api.deleteMedicine(d.id); setChanged(true); await load(); } catch (e) { fail(e); }
  };

  const shown = drugs.filter((d) => `${d.name} ${d.drug_class}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="overlay">
      <div className="card modal big">
        {editing ? (
          <MedicineForm drug={editing === "new" ? undefined : editing} onCancel={() => setEditing(null)}
            onAuthLost={onAuthLost} onSaved={() => { setEditing(null); setChanged(true); load(); }} />
        ) : (
          <>
            <h3>Medicines <small>clinic formulary · {drugs.length}</small></h3>
            {error && <div className="err">{error}</div>}
            <div className="ask-row">
              <input placeholder="Search name or class…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <button className="primary" onClick={() => setEditing("new")}>+ Add</button>
            </div>
            <div className="drugs">
              {shown.map((d) => (
                <div key={d.id} className="med">
                  <div className="row">
                    <b>{d.name}</b>
                    <span>
                      <button className="link plain" onClick={() => setEditing(d)}>Edit</button>{" "}
                      <button className="link" onClick={() => remove(d)}>Delete</button>
                    </span>
                  </div>
                  <small>{d.drug_class} · {d.typical_dose}</small>
                  <div className="tags">
                    <span className="tag">{d.min_age ? `Age ${d.min_age}+` : "Any age"}</span>
                    <span className={"tag" + (d.pregnancy_safe ? "" : " red")}>
                      {d.pregnancy_safe ? "Allowed in pregnancy" : "Blocked in pregnancy"}
                    </span>
                    {d.allergy_class && <span className="tag">Allergy class: {d.allergy_class}</span>}
                    {d.interacts_with.length > 0 && <span className="tag">Interacts: {d.interacts_with.join(", ")}</span>}
                  </div>
                </div>
              ))}
              {shown.length === 0 && <p className="muted">No medicines found.</p>}
            </div>
            <div className="actions"><button className="secondary" onClick={() => onClose(changed)}>Close</button></div>
          </>
        )}
      </div>
    </div>
  );
}

function MedicineForm({ drug, onSaved, onCancel, onAuthLost }:
  { drug?: Drug; onSaved: () => void; onCancel: () => void; onAuthLost: () => void }) {
  const [name, setName] = useState(drug?.name ?? "");
  const [cls, setCls] = useState(drug?.drug_class ?? "");
  const [dose, setDose] = useState(drug?.typical_dose ?? "");
  const [allergy, setAllergy] = useState(drug?.allergy_class ?? "");
  const [interacts, setInteracts] = useState(drug?.interacts_with.join(", ") ?? "");
  const [pregnancy, setPregnancy] = useState(drug ? (drug.pregnancy_safe ? "yes" : "no") : ""); // must be chosen
  const [minAge, setMinAge] = useState(drug ? String(drug.min_age) : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const valid = name.trim() && cls.trim() && dose.trim() && pregnancy !== "" && minAge !== "";

  const save = async () => {
    setBusy(true); setError("");
    const data: DrugInput = {
      name, drug_class: cls, typical_dose: dose, allergy_class: allergy, interacts_with: split(interacts),
      pregnancy_safe: pregnancy === "yes", min_age: Number(minAge),
    };
    try {
      if (drug) await api.updateMedicine(drug.id, data); else await api.createMedicine(data);
      onSaved();
    } catch (e) {
      if (e instanceof api.AuthError) onAuthLost(); else setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <h3>{drug ? `Edit ${drug.name}` : "Add medicine"}</h3>
      {error && <div className="err">{error}</div>}
      <label>Name {drug && <small>(cannot be changed)</small>}</label>
      <input value={name} onChange={(e) => setName(e.target.value)} disabled={!!drug} autoFocus />
      <label>Drug class</label>
      <input value={cls} onChange={(e) => setCls(e.target.value)} placeholder="e.g. nsaid, penicillin" />
      <label>Typical dose</label>
      <input value={dose} onChange={(e) => setDose(e.target.value)} placeholder="e.g. Adult 500 mg every 8h" />
      <div className="grid">
        <div><label>Minimum age</label>
          <input type="number" min={0} max={130} value={minAge} onChange={(e) => setMinAge(e.target.value)} /></div>
        <div><label>In pregnancy</label>
          <select value={pregnancy} onChange={(e) => setPregnancy(e.target.value)}>
            <option value="">Choose…</option><option value="yes">Allowed</option><option value="no">Blocked</option>
          </select></div>
        <div><label>Allergy class</label>
          <input value={allergy} onChange={(e) => setAllergy(e.target.value)} placeholder="e.g. penicillin" /></div>
      </div>
      <label>Interacts with <small>(comma separated medicine names, e.g. warfarin, aspirin)</small></label>
      <input value={interacts} onChange={(e) => setInteracts(e.target.value)} />
      <p className="muted"><small>These fields drive the safety checks. Every change is recorded in the audit log.</small></p>
      <div className="actions">
        <button className="secondary" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy || !valid} onClick={save}>{drug ? "Save changes" : "Add medicine"}</button>
      </div>
    </>
  );
}
