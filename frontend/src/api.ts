export interface Patient {
  id: number; name: string; age: number; sex: string; weight_kg: number;
  pregnant: boolean; allergies: string[]; conditions: string[]; current_meds: string[];
  /** The doctors this patient is assigned to (several are allowed). Everyone can still open the record.
   *  Absent in the static demo. */
  doctors?: { id: number; name: string }[];
}
export type PatientInput = Omit<Patient, "id" | "doctors">;
export interface DirectoryDoctor { id: number; name: string; clinic: string }
export interface CareTeam {
  assigned: { id: number; name: string }[];
  treated: { doctor_id: number; doctor: string; visits: number; last_at: string }[];
  viewed: { doctor_id: number; doctor: string; times: number; last_at: string }[];
}
export interface Doctor {
  id: number; name: string; email: string; picture: string | null;
  reg_no: string; clinic: string; profile_complete: boolean;
  role: "doctor" | "admin"; is_admin: boolean;
}
/** A doctor as an admin sees them in the Doctors screen. */
export interface ManagedDoctor {
  id: number; name: string; email: string; role: "doctor" | "admin"; picture: string | null;
  profile_complete: boolean; archived: boolean; permanent: boolean;
}
export interface AuthConfig { google: boolean; dev_login: boolean }
export interface Assessment { condition: string; likelihood: string; reasoning: string }
export interface Warning { severity: string; message: string }
export interface Medicine {
  name: string; dose: string; frequency: string; duration: string;
  instructions?: string; for_condition?: string; warnings?: Warning[];
}
export interface Drug {
  id: number; name: string; drug_class: string; typical_dose: string; allergy_class: string;
  interacts_with: string[]; pregnancy_safe: boolean; min_age: number;
}
export type DrugInput = Omit<Drug, "id">;
export interface FormularyItem { name: string; typical_dose: string; blocked: boolean; warnings: Warning[] }
export interface QA { question: string; answer: string }
export interface AnalyzeResult {
  status: "needs_info" | "ready"; questions: string[]; assessments: Assessment[];
  medicines: Medicine[]; removed: { name: string; reason: string }[];
  red_flags: string[]; provider: string;
}
export interface Visit {
  id: string; issued_at: string; doctor: string; complaint: string;
  assessments: Assessment[]; items: Medicine[]; pdf_url: string;
}

/** Thrown when the session is missing or expired, so the UI can go back to the login screen. */
export class AuthError extends Error {}

function errorText(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) // FastAPI validation errors
    return detail.map((d) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`).join("; ");
  return fallback;
}

async function req<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  if (import.meta.env.VITE_DEMO) return (await import("./demo")).demoReq(url, method, body);
  const r = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) throw new AuthError("Please sign in");
  if (!r.ok) throw new Error(errorText((await r.json().catch(() => ({}))).detail, r.statusText));
  return r.json();
}

export const getConfig = () => req<AuthConfig>("/api/auth/config");
export const getMe = () => req<Doctor>("/api/auth/me");
export const updateMe = (p: { name: string; reg_no: string; clinic: string }) => req<Doctor>("/api/auth/me", "PUT", p);
export const devLogin = (email: string) => req<Doctor>("/api/auth/dev-login", "POST", { email });
export const logout = () => req<{ ok: boolean }>("/api/auth/logout", "POST");

export const getDoctors = () => req<ManagedDoctor[]>("/api/doctors");
export const addDoctor = (d: { email: string; name: string; role: "doctor" | "admin" }) =>
  req<ManagedDoctor>("/api/doctors", "POST", d);
export const removeDoctor = (id: number) => req<{ ok: boolean }>(`/api/doctors/${id}`, "DELETE");

export const getDirectory = () => req<DirectoryDoctor[]>("/api/doctors/directory");
/** Admin only: set exactly which doctors a patient is assigned to. */
export const setPatientDoctors = (id: number, doctor_ids: number[]) =>
  req<Patient>(`/api/patients/${id}/doctors`, "PUT", { doctor_ids });
/** Any doctor: add or remove themselves. */
export const assignMe = (id: number) => req<Patient>(`/api/patients/${id}/doctors/me`, "POST");
export const unassignMe = (id: number) => req<Patient>(`/api/patients/${id}/doctors/me`, "DELETE");
export const getCareTeam = (id: number) => req<CareTeam>(`/api/patients/${id}/care-team`);

export const getPatients = () => req<Patient[]>("/api/patients");
export const createPatient = (p: PatientInput) => req<Patient>("/api/patients", "POST", p);
export const updatePatient = (id: number, p: PatientInput) => req<Patient>(`/api/patients/${id}`, "PUT", p);
export const deletePatient = (id: number) => req<{ ok: boolean }>(`/api/patients/${id}`, "DELETE");
export const getMedicines = () => req<Drug[]>("/api/medicines");
export const createMedicine = (m: DrugInput) => req<Drug>("/api/medicines", "POST", m);
export const updateMedicine = (id: number, m: DrugInput) => req<Drug>(`/api/medicines/${id}`, "PUT", m);
export const deleteMedicine = (id: number) => req<{ ok: boolean }>(`/api/medicines/${id}`, "DELETE");
export const getFormulary = (id: number) => req<FormularyItem[]>(`/api/patients/${id}/formulary`);
export const getHistory = (id: number) => req<Visit[]>(`/api/patients/${id}/history`);

export interface AgentStep { tool: string; args: Record<string, unknown>; result: Record<string, unknown> }
export interface AgentReply { answer: string; steps: AgentStep[]; provider: string; stopped: boolean }
export interface ChatTurn { role: "user" | "assistant"; content: string }
export const askAgent = (patient_id: number, question: string, history: ChatTurn[]) =>
  req<AgentReply>("/api/agent/ask", "POST", { patient_id, question, history });

export const analyze = (patient_id: number, complaint: string, qa: QA[]) =>
  req<AnalyzeResult>("/api/analyze", "POST", { patient_id, complaint, qa });
export const sign = (patient_id: number, complaint: string, assessments: Assessment[], items: Medicine[],
  source: "ai" | "manual" = "ai") =>
  req<{ id: string; pdf_url: string }>("/api/prescriptions", "POST", { patient_id, complaint, assessments, items, source });
