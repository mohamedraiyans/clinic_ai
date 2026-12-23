// Static-demo backend: used only when built with VITE_DEMO=1 (GitHub Pages). No server, no real AI,
// no real patients. Every name below is fictional. The safety rules are a tiny copy of backend/app/safety.py.
import type { Assessment, Medicine, Patient, Visit } from "./api";

const doctor = { id: 1, name: "Dr. Demo Doctor", email: "demo@example.com", picture: null,
  reg_no: "REG-000123", clinic: "City Family Clinic", profile_complete: true,
  role: "doctor", is_admin: false };

const patients: Patient[] = [
  { id: 1, name: "Aisha Rahman", age: 34, sex: "female", weight_kg: 62, pregnant: false, allergies: ["penicillin"], conditions: ["hypertension"], current_meds: ["Amlodipine"] },
  { id: 2, name: "John Perera", age: 58, sex: "male", weight_kg: 82, pregnant: false, allergies: [], conditions: ["type 2 diabetes", "atrial fibrillation"], current_meds: ["warfarin", "metformin"] },
  { id: 3, name: "Maya Silva", age: 7, sex: "female", weight_kg: 22, pregnant: false, allergies: [], conditions: [], current_meds: [] },
  { id: 4, name: "Sara Khan", age: 28, sex: "female", weight_kg: 58, pregnant: true, allergies: [], conditions: [], current_meds: [] },
];
let nextId = 5;
const visits: Record<number, Visit[]> = {};

interface Drug { name: string; cls: string; allergy: string; interacts: string[]; pregOk: boolean; minAge: number; dose: string; freq: string; dur: string; note: string; id?: number; typical?: string; archived?: boolean }
const D = (name: string, cls: string, allergy: string, interacts: string[], pregOk: boolean, minAge: number, dose: string, freq: string, dur: string, note: string): Drug =>
  ({ name, cls, allergy, interacts, pregOk, minAge, dose, freq, dur, note });
const F: Record<string, Drug> = {
  paracetamol: D("Paracetamol", "analgesic", "", [], true, 0, "500 mg", "every 6 hours", "3 days", "Max 4 g a day."),
  ibuprofen: D("Ibuprofen", "nsaid", "nsaid", ["warfarin", "aspirin", "nsaid"], false, 6, "400 mg", "every 8 hours", "3 days", "Take with food."),
  amoxicillin: D("Amoxicillin", "penicillin", "penicillin", ["warfarin"], true, 0, "500 mg", "every 8 hours", "5 days", "Finish the course."),
  azithromycin: D("Azithromycin", "macrolide", "macrolide", ["warfarin"], true, 0, "500 mg day 1, then 250 mg", "once daily", "5 days", ""),
  cetirizine: D("Cetirizine", "antihistamine", "", [], true, 2, "10 mg", "once daily", "5 days", "May cause drowsiness."),
  guaifenesin: D("Guaifenesin Syrup", "expectorant", "", [], true, 6, "10 mL", "every 6 hours", "5 days", ""),
  ors: D("Oral Rehydration Salts", "rehydration", "", [], true, 0, "1 sachet in 1 L water", "sip after each loose stool", "2 days", ""),
  ondansetron: D("Ondansetron", "antiemetic", "", [], true, 2, "4 mg", "every 8 hours", "2 days", ""),
};

Object.values(F).forEach((d, i) => { d.id = i + 1; });
const active = () => Object.values(F).filter((d) => !d.archived);
const typical = (d: Drug) => d.typical ?? `${d.dose}, ${d.freq}`;
const drugOut = (d: Drug) => ({ id: d.id, name: d.name, drug_class: d.cls, typical_dose: typical(d),
  allergy_class: d.allergy, interacts_with: d.interacts, pregnancy_safe: d.pregOk, min_age: d.minAge });
const drugFields = (b: any) => ({ cls: b.drug_class, typical: b.typical_dose, allergy: b.allergy_class.trim().toLowerCase(),
  interacts: b.interacts_with.map((x: string) => x.toLowerCase()), pregOk: b.pregnancy_safe, minAge: b.min_age });

function check(p: Patient, d: Drug): { blocked?: string; warns: string[] } {
  const allergy = p.allergies.map((a) => a.toLowerCase());
  if (allergy.includes(d.allergy) && d.allergy) return { blocked: `Patient is allergic to ${d.allergy}.`, warns: [] };
  if (p.pregnant && !d.pregOk) return { blocked: "Not safe in pregnancy.", warns: [] };
  if (p.age < d.minAge) return { blocked: `Minimum age is ${d.minAge}.`, warns: [] };
  const warns: string[] = [];
  const cur = p.current_meds.map((m) => m.toLowerCase());
  for (const i of d.interacts) if (cur.includes(i)) warns.push(`Interacts with ${i} (current medicine). Review before signing.`);
  return { warns };
}

const has = (s: string, ...w: string[]) => w.some((x) => s.toLowerCase().includes(x.toLowerCase()));

function analyze(pid: number, complaint: string, qa: { question: string; answer: string }[]) {
  const p = patients.find((x) => x.id === pid)!;
  const gut = has(complaint, "stomach", "diarr", "vomit", "nausea");
  const resp = has(complaint, "cough", "throat", "cold", "fever", "chest");
  const kind = gut ? "gut" : resp ? "resp" : "head";
  if (!qa.length) {
    const questions = kind === "gut"
      ? ["How many days has this been going on?", "Is there any blood in the stool, or is the patient unable to keep fluids down?"]
      : kind === "resp"
        ? ["Any shortness of breath or chest pain?", "How high has the temperature been, and for how many days?"]
        : ["Is the headache sudden and severe, or has it built up over days?", "Any visual changes, neck stiffness or recent head injury?"];
    return { status: "needs_info", questions, assessments: [], medicines: [], removed: [], red_flags: [], provider: "demo (scripted)" };
  }
  const assessments: Assessment[] = kind === "gut"
    ? [{ condition: "Acute viral gastroenteritis", likelihood: "most_likely", reasoning: "Short history of loose stools and nausea without blood or red-flag symptoms." },
       { condition: "Food-borne bacterial infection", likelihood: "possible", reasoning: "Cannot be excluded without more history of recent meals." }]
    : kind === "resp"
      ? [{ condition: "Viral upper respiratory tract infection", likelihood: "most_likely", reasoning: "Cough, sore throat and low-grade fever without breathing difficulty." },
         { condition: "Bacterial pharyngitis / bronchitis", likelihood: "possible", reasoning: "Consider if fever persists beyond 3 days." },
         { condition: "Pneumonia", likelihood: "less_likely", reasoning: "No shortness of breath or chest findings reported." }]
      : [{ condition: "Tension-type headache", likelihood: "most_likely", reasoning: "Gradual onset, no neurological red flags reported." },
         { condition: "Migraine", likelihood: "possible", reasoning: "Consider if there is a recurring pattern or light sensitivity." }];
  const picks = kind === "gut" ? [F.ors, F.ondansetron, F.paracetamol]
    : kind === "resp" ? [F.amoxicillin, F.guaifenesin, F.paracetamol]
      : [F.ibuprofen, F.paracetamol];
  const medicines: Medicine[] = []; const removed: { name: string; reason: string }[] = [];
  for (const d of picks.filter((x) => !x.archived)) {
    const c = check(p, d);
    if (c.blocked) { removed.push({ name: d.name, reason: c.blocked }); continue; }
    medicines.push({ name: d.name, dose: d.dose, frequency: d.freq, duration: d.dur, instructions: d.note,
      for_condition: assessments[0].condition, warnings: c.warns.map((m) => ({ severity: "warning", message: m })) });
  }
  const red_flags = kind === "head" ? ["Sudden 'worst ever' headache, fever with neck stiffness, or confusion needs urgent review."]
    : kind === "resp" ? ["Breathlessness, chest pain or blue lips needs urgent review."] : ["Blood in stool or inability to keep fluids down needs urgent review."];
  return { status: "ready", questions: [], assessments, medicines, removed, red_flags, provider: "demo (scripted)" };
}

function agent(pid: number, q: string) {
  const p = patients.find((x) => x.id === pid)!;
  const steps: { tool: string; args: Record<string, unknown>; result: Record<string, unknown> }[] = [
    { tool: "get_patient_summary", args: {}, result: { age: p.age, allergies: p.allergies } }];
  let answer: string;
  const named = active().find((d) => has(q, d.name.split(" ")[0]));
  if (named) {
    const c = check(p, named);
    steps.push({ tool: "check_medicine_safety", args: { medicine_name: named.name }, result: { found: true, blocked: !!c.blocked, warnings: c.warns } });
    answer = c.blocked ? `The safety rules block ${named.name} for this patient: ${c.blocked} I can't suggest it.`
      : c.warns.length ? `${named.name} is not blocked, but the rules raise a warning: ${c.warns.join(" ")} The doctor should decide.`
        : `The safety rules do not block ${named.name} for this patient. This is not a statement that it is safe. The doctor decides.`;
  } else if (has(q, "visit", "history", "last")) {
    steps.push({ tool: "list_recent_visits", args: {}, result: { visits: (visits[pid] ?? []).length } });
    const n = (visits[pid] ?? []).length;
    answer = n ? `This patient has ${n} signed visit(s) in this demo session.` : "No signed visits yet for this patient.";
  } else {
    steps.push({ tool: "list_safe_medicines", args: {}, result: { count: 6 } });
    const ok = active().filter((d) => !check(p, d).blocked).map((d) => d.name);
    answer = `Medicines the rules do not block for this patient: ${ok.join(", ")}. The assistant only reads data; the doctor decides.`;
  }
  return { answer, steps, provider: "demo (scripted)", stopped: false };
}

function prescriptionUrl(p: Patient, complaint: string, items: Medicine[], id: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  const html = `<!doctype html><meta charset=utf-8><title>Demo prescription</title>
<body style="font-family:Georgia,serif;max-width:640px;margin:40px auto;padding:32px;border:1px solid #999;background:#fffef6">
<h1>City Family Clinic</h1><p><b>DEMO ONLY: fictional patient, not a real prescription.</b></p><hr>
<p>Patient: ${esc(p.name)}, ${p.age}y &middot; Date: ${new Date().toLocaleDateString()}</p>
<p>Complaint: ${esc(complaint)}</p>
<ol>${items.map((m) => `<li><b>${esc(m.name)}</b> ${esc(m.dose)}, ${esc(m.frequency)}, ${esc(m.duration)}</li>`).join("")}</ol>
<hr><p>Signed: Dr. Demo Doctor (REG-000123)<br><small>Rx ${id}. In the real app this is a PDF with an HMAC signature and a QR verification code.</small></p></body>`;
  return URL.createObjectURL(new Blob([html], { type: "text/html" }));
}

export async function demoReq(url: string, method: string, body: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 450)); // feel like a real call
  let m: RegExpMatchArray | null;
  if (url === "/api/auth/config") return { google: false, dev_login: true };
  if (url === "/api/auth/me") return doctor;
  if (url === "/api/auth/dev-login") return doctor;
  if (url === "/api/auth/logout") return { ok: true };
  if (url === "/api/patients" && method === "GET") return patients;
  if (url === "/api/patients" && method === "POST") { const p = { id: nextId++, ...body }; patients.push(p); return p; }
  if ((m = url.match(/^\/api\/patients\/(\d+)$/))) { const i = patients.findIndex((x) => x.id === +m![1]); patients[i] = { id: +m[1], ...body }; return patients[i]; }
  if ((m = url.match(/^\/api\/patients\/(\d+)\/history$/))) return visits[+m[1]] ?? [];
  if ((m = url.match(/^\/api\/patients\/(\d+)\/care-team$/))) {
    const p = patients.find((x) => x.id === +m![1]);
    const mine = visits[+m[1]] ?? [];
    return { assigned: p?.assigned_to ? { id: 1, name: doctor.name } : null,
      treated: mine.length ? [{ doctor_id: 1, doctor: doctor.name, visits: mine.length, last_at: mine[0].issued_at }] : [],
      viewed: [{ doctor_id: 1, doctor: doctor.name, times: 1, last_at: new Date().toISOString() }] };
  }
  if (url === "/api/doctors/directory") return [{ id: 1, name: doctor.name, clinic: doctor.clinic }];
  if ((m = url.match(/^\/api\/patients\/(\d+)\/assignment$/))) {
    const p = patients.find((x) => x.id === +m![1])!;
    p.assigned_to = 1; p.assigned_to_name = doctor.name;
    return p;
  }
  if ((m = url.match(/^\/api\/patients\/(\d+)\/formulary$/))) {
    const p = patients.find((x) => x.id === +m![1])!;
    return active().sort((a, b) => a.name.localeCompare(b.name)).map((d) => {
      const c = check(p, d);
      return { name: d.name, typical_dose: typical(d), blocked: !!c.blocked,
        warnings: c.blocked ? [{ severity: "block", message: c.blocked }] : c.warns.map((w) => ({ severity: "warn", message: w })) };
    });
  }
  if (url === "/api/medicines" && method === "GET") return active().sort((a, b) => a.name.localeCompare(b.name)).map(drugOut);
  if (url === "/api/medicines" && method === "POST") {
    const old = Object.values(F).find((d) => d.name.toLowerCase() === body.name.trim().toLowerCase());
    if (old && !old.archived) throw new Error(`${old.name} is already in the formulary`);
    const d: Drug = old ?? { name: "", cls: "", allergy: "", interacts: [], pregOk: false, minAge: 0, dose: "", freq: "", dur: "", note: "", id: Object.keys(F).length + 1 };
    Object.assign(d, drugFields(body), { name: body.name.trim(), archived: false });
    if (!old) F["added" + d.id] = d;
    return drugOut(d);
  }
  if ((m = url.match(/^\/api\/medicines\/(\d+)$/))) {
    const d = active().find((x) => x.id === +m![1]);
    if (!d) throw new Error("Medicine not found");
    if (method === "DELETE") { d.archived = true; return { ok: true }; }
    Object.assign(d, drugFields(body));
    return drugOut(d);
  }
  if (method === "DELETE" && (m = url.match(/^\/api\/patients\/(\d+)$/))) {
    patients.splice(patients.findIndex((x) => x.id === +m![1]), 1);
    return { ok: true };
  }
  if (url === "/api/analyze") return analyze(body.patient_id, body.complaint, body.qa);
  if (url === "/api/agent/ask") return agent(body.patient_id, body.question);
  if (url === "/api/prescriptions") {
    const p = patients.find((x) => x.id === body.patient_id)!;
    const id = "demo-" + Math.random().toString(36).slice(2, 8);
    const pdf_url = prescriptionUrl(p, body.complaint, body.items, id);
    (visits[p.id] ??= []).unshift({ id, issued_at: new Date().toISOString(), doctor: doctor.name, complaint: body.complaint,
      assessments: body.assessments, items: body.items, pdf_url });
    return { id, pdf_url };
  }
  throw new Error("Not available in the demo");
}
