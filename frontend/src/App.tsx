import logo from "./assets/logo-symbol.svg";
import { useEffect, useState } from "react";
import {
  Accordion, Alert, Badge, Button, Card, Col, Container, Dropdown, Form, ListGroup, Navbar, Offcanvas, Row, Spinner,
} from "react-bootstrap";
import * as api from "./api";
import type { AnalyzeResult, Doctor, FormularyItem, Medicine, Patient, QA, Visit } from "./api";
import AskPanel from "./AskPanel";
import AssignPatient from "./AssignPatient";
import CareHistory from "./CareHistory";
import { useConfirm } from "./Confirm";
import DoctorsManager from "./DoctorsManager";
import Login from "./Login";
import MedicinesManager from "./MedicinesManager";
import PatientForm from "./PatientForm";
import PatientList from "./PatientList";
import ProfileForm from "./ProfileForm";
import { useToast } from "./Toasts";

const LIKELIHOOD: Record<string, { label: string; bg: string; text: string }> = {
  most_likely: { label: "Most likely", bg: "success-subtle", text: "success-emphasis" },
  possible: { label: "Possible", bg: "warning-subtle", text: "warning-emphasis" },
  less_likely: { label: "Less likely", bg: "secondary-subtle", text: "secondary-emphasis" },
};

interface WorkspaceProps {
  me: Doctor;
  onMe: (d: Doctor) => void;
  onLogout: () => void;
  onAuthLost: () => void;
}

function Workspace({ me, onMe, onLogout, onAuthLost }: WorkspaceProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [complaint, setComplaint] = useState("");
  const [qa, setQa] = useState<QA[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [items, setItems] = useState<Medicine[]>([]);
  const [formulary, setFormulary] = useState<FormularyItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<"none" | "add" | "edit" | "profile" | "medicines" | "doctors" | "assign">("none");
  const [mineOnly, setMineOnly] = useState(false);
  const [drawer, setDrawer] = useState(false); // patient list on phones and small tablets

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : toast.error((e as Error).message));

  useEffect(() => { api.getPatients().then(setPatients).catch(fail); }, []);

  const loadHistory = (id: number) => api.getHistory(id).then(setVisits).catch(fail);
  useEffect(() => { setVisits(null); if (patient) loadHistory(patient.id); }, [patient?.id]);

  const reset = () => { setQa([]); setAnswers([]); setResult(null); setItems([]); setPdfUrl(""); };

  const run = async (history: QA[]) => {
    if (!patient) return;
    setBusy(true);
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
    setPdfUrl(""); setQa([]); setAnswers([]); setItems([]);
    setResult({ status: "ready", questions: [], assessments: [], medicines: [], removed: [], red_flags: [], provider: "manual" });
  };
  const startAnalyze = async () => {
    if (manual && items.length > 0) {
      const ok = await confirm({
        title: "Replace your prescription?",
        body: "The prescription you wrote will be replaced with the AI's suggestion.",
        confirmLabel: "Replace with AI suggestion",
      });
      if (!ok) return;
    }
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
    setBusy(true);
    try {
      const r = await api.sign(patient.id, complaint, result.assessments, items, manual ? "manual" : "ai");
      setPdfUrl(r.pdf_url);
      toast.success("Prescription signed.");
      loadHistory(patient.id);
    } catch (e) { fail(e); }
    setBusy(false);
  };

  const saved = (p: Patient) => {
    setPatients((prev) => [...prev.filter((x) => x.id !== p.id), p].sort((a, b) => a.name.localeCompare(b.name)));
    const changed = patient?.id !== p.id || form === "edit";
    setPatient(p);
    if (changed && form === "edit") reset(); // allergies etc. may have changed: old AI draft is stale
    toast.success(`${p.name} was saved.`);
    setForm("none");
  };

  const removePatient = async () => {
    if (!patient) return;
    const ok = await confirm({
      title: `Delete ${patient.name}?`,
      body: <>
        <p className="mb-2"><b>{patient.name}</b> is removed from the patient list.</p>
        <p className="mb-0 text-body-secondary">Signed prescriptions are kept.</p>
      </>,
      confirmLabel: "Delete patient", danger: true,
    });
    if (!ok) return;
    try {
      await api.deletePatient(patient.id);
      setPatients((prev) => prev.filter((x) => x.id !== patient.id));
      toast.success(`${patient.name} was deleted.`);
      setPatient(null); setComplaint(""); reset();
    } catch (e) { fail(e); }
  };

  const shown = patients.filter((p) => p.name.toLowerCase().includes(search.toLowerCase())
    && (!mineOnly || !!p.doctors?.some((d) => d.id === me.id)));
  const assignedToMe = !!patient?.doctors?.some((d) => d.id === me.id);
  // Any doctor can add or remove themselves. Assigning other doctors is admin only (the server enforces it too).
  const toggleMe = async () => {
    if (!patient) return;
    try {
      const p = await (assignedToMe ? api.unassignMe(patient.id) : api.assignMe(patient.id));
      setPatients((prev) => prev.map((x) => (x.id === p.id ? p : x)));
      setPatient(p);
    } catch (e) { fail(e); }
  };

  const select = (p: Patient) => { setPatient(p); setComplaint(""); reset(); setDrawer(false); };
  // Home: no patient selected. The logo in the top bar leads here from any patient.
  const goHome = () => { setPatient(null); setComplaint(""); reset(); setDrawer(false); };
  const list = (
    <PatientList patients={shown} selectedId={patient?.id} search={search} onSearch={setSearch}
      mineOnly={mineOnly} onMineOnly={setMineOnly} onSelect={select}
      onAdd={() => { setDrawer(false); setForm("add"); }} />
  );

  return (
    <>
      <Navbar bg="body-tertiary" className="border-bottom sticky-top">
        <Container fluid="xxl">
          <Button variant="outline-secondary" className="d-lg-none me-2" aria-label="Show patients" onClick={() => setDrawer(true)}>
            <i className="bi bi-people" /><span className="d-none d-sm-inline ms-1">Patients</span>
          </Button>
          <Navbar.Brand href="/" aria-label="Clinic AI home" className="d-flex align-items-center me-auto"
            onClick={(e) => { e.preventDefault(); goHome(); }}>
            <img src={logo} alt="" height={28} className="me-2" />
            <span className="fw-semibold">Clinic AI</span>
            <span className="text-body-secondary small ms-3 d-none d-md-inline">AI drafts, the doctor decides</span>
          </Navbar.Brand>
          <Dropdown align="end">
            <Dropdown.Toggle variant="outline-secondary" className="d-flex align-items-center gap-2">
              {me.picture
                ? <img src={me.picture} alt="" width={26} height={26} className="rounded-circle" referrerPolicy="no-referrer" />
                : <i className="bi bi-person-circle" />}
              <span className="d-none d-sm-inline">{me.name}</span>
            </Dropdown.Toggle>
            <Dropdown.Menu>
              <Dropdown.Header className="text-break">{me.email}</Dropdown.Header>
              <Dropdown.Item onClick={() => setForm("profile")}><i className="bi bi-person me-2" />Profile</Dropdown.Item>
              <Dropdown.Item onClick={() => setForm("medicines")}><i className="bi bi-capsule me-2" />Medicines</Dropdown.Item>
              {me.is_admin && <Dropdown.Item onClick={() => setForm("doctors")}><i className="bi bi-people me-2" />Doctors</Dropdown.Item>}
              <Dropdown.Divider />
              <Dropdown.Item onClick={onLogout}><i className="bi bi-box-arrow-right me-2" />Sign out</Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown>
        </Container>
      </Navbar>

      <Offcanvas show={drawer} onHide={() => setDrawer(false)} placement="start">
        <Offcanvas.Header closeButton><Offcanvas.Title>Patients</Offcanvas.Title></Offcanvas.Header>
        <Offcanvas.Body>{list}</Offcanvas.Body>
      </Offcanvas>

      <Container fluid="xxl" className="py-3 py-lg-4">
        <Row className="g-4">
          <Col lg={4} xl={3} className="d-none d-lg-block">
            <h2 className="h5 mb-3">Patients</h2>
            {list}
          </Col>

          <Col lg={8} xl={9}>
            {!patient ? (
              <Card body className="text-center text-body-secondary py-5">
                <i className="bi bi-person-lines-fill fs-1" />
                <p className="mb-0 mt-2">Select a patient, or add a new one.</p>
              </Card>
            ) : (
              <>
                <Card className="mb-3">
                  <Card.Body>
                    <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
                      <div>
                        <h2 className="h4 mb-0">{patient.name}</h2>
                        <span className="text-body-secondary">{patient.age}y · {patient.sex} · {patient.weight_kg} kg{patient.pregnant ? " · pregnant" : ""}</span>
                      </div>
                      <div className="d-flex gap-2">
                        <Button variant="outline-secondary" size="sm" onClick={() => setForm("edit")}>
                          <i className="bi bi-pencil me-1" />Edit
                        </Button>
                        <Button variant="outline-danger" size="sm" onClick={removePatient}>
                          <i className="bi bi-trash me-1" />Delete
                        </Button>
                      </div>
                    </div>
                    <div className="d-flex flex-wrap gap-2 mt-3">
                      <Badge bg="danger-subtle" text="danger-emphasis" className="fw-normal fs-6">
                        Allergies: {patient.allergies.join(", ") || "none"}
                      </Badge>
                      <Badge bg="secondary-subtle" text="secondary-emphasis" className="fw-normal fs-6">
                        Conditions: {patient.conditions.join(", ") || "none"}
                      </Badge>
                      <Badge bg="secondary-subtle" text="secondary-emphasis" className="fw-normal fs-6">
                        Current meds: {patient.current_meds.join(", ") || "none"}
                      </Badge>
                    </div>
                    <div className="d-flex flex-wrap align-items-center gap-2 mt-3 pt-3 border-top">
                      <span><i className="bi bi-person-badge me-1" /><b>Doctors:</b>{" "}
                        {patient.doctors?.length ? patient.doctors.map((d) => d.name).join(", ") : "nobody yet"}</span>
                      <Button variant="outline-primary" size="sm" onClick={toggleMe}>
                        {assignedToMe ? "Remove me" : "Assign to me"}
                      </Button>
                      {me.is_admin && <Button variant="outline-secondary" size="sm" onClick={() => setForm("assign")}>Manage</Button>}
                    </div>
                  </Card.Body>
                </Card>

                <Accordion className="mb-3">
                  <Accordion.Item eventKey="visits">
                    <Accordion.Header>
                      <b>Visit history</b>
                      <Badge bg="secondary" pill className="ms-2">{visits ? visits.length : "…"}</Badge>
                    </Accordion.Header>
                    <Accordion.Body className="p-0">
                      {!visits && <div className="p-3"><Spinner animation="border" size="sm" role="status" aria-label="Loading" /></div>}
                      {visits && visits.length === 0 && <p className="text-body-secondary p-3 mb-0">No previous visits.</p>}
                      <ListGroup variant="flush">
                        {(visits ?? []).map((v) => (
                          <ListGroup.Item key={v.id}>
                            <div className="d-flex flex-wrap justify-content-between gap-2">
                              <span><b>{v.issued_at}</b> <small className="text-body-secondary">{v.doctor}</small></span>
                              <a href={v.pdf_url} target="_blank" rel="noreferrer"><i className="bi bi-file-earmark-pdf me-1" />PDF</a>
                            </div>
                            <div>{v.complaint}</div>
                            {v.assessments[0] && <small className="text-body-secondary">Dx: {v.assessments.map((a) => a.condition).join(", ")}</small>}
                            <div className="d-flex flex-wrap gap-1 mt-2">
                              {v.items.map((m, i) => (
                                <Badge key={i} bg="secondary-subtle" text="secondary-emphasis" className="fw-normal text-wrap text-start">
                                  {m.name} {m.dose}
                                </Badge>
                              ))}
                            </div>
                          </ListGroup.Item>
                        ))}
                      </ListGroup>
                    </Accordion.Body>
                  </Accordion.Item>
                </Accordion>

                <CareHistory patientId={patient.id} meId={me.id} onAuthLost={onAuthLost}
                  refreshKey={`${visits?.length ?? 0}:${patient.doctors?.map((d) => d.id).join(",")}`} />

                <AskPanel key={patient.id} patientId={patient.id} onAuthLost={onAuthLost} />

                <Card className="mb-3">
                  <Card.Body>
                    <Form.Group controlId="complaint">
                      <Form.Label className="fw-semibold">Complaint &amp; examination findings</Form.Label>
                      <Form.Control as="textarea" rows={4} value={complaint} onChange={(e) => setComplaint(e.target.value)}
                        placeholder="e.g. 3 days of sore throat, fever 38.5, white patches on tonsils, no cough" />
                    </Form.Group>
                    <div className="d-grid d-sm-flex gap-2 mt-3">
                      <Button variant="primary" disabled={busy || !complaint.trim()} onClick={startAnalyze}>
                        {busy ? <><Spinner size="sm" className="me-2" />Thinking…</> : <><i className="bi bi-stars me-2" />Analyze with AI</>}
                      </Button>
                      <Button variant="outline-primary" disabled={busy || !complaint.trim()} onClick={startManual}>
                        <i className="bi bi-pencil-square me-2" />Write prescription myself
                      </Button>
                    </div>
                    <Form.Text className="d-block mt-2">
                      The AI is optional. If you already know what to prescribe, write it yourself: the same safety checks
                      apply and nothing is signed until you approve.
                    </Form.Text>
                  </Card.Body>
                </Card>

                {result?.status === "needs_info" && (
                  <Card border="warning" className="mb-3">
                    <Card.Header className="bg-warning-subtle fw-semibold">The AI needs more information</Card.Header>
                    <Card.Body>
                      {result.questions.map((q, i) => (
                        <Form.Group key={i} className="mb-3" controlId={`answer-${i}`}>
                          <Form.Label>{q}</Form.Label>
                          <Form.Control value={answers[i] ?? ""}
                            onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} />
                        </Form.Group>
                      ))}
                      <Button variant="primary" disabled={busy} onClick={submitAnswers}>Submit answers</Button>
                    </Card.Body>
                  </Card>
                )}

                {result?.status === "ready" && (
                  <>
                    {result.red_flags.length > 0 && (
                      <Alert variant="danger"><i className="bi bi-exclamation-triangle-fill me-2" />{result.red_flags.join(" · ")}</Alert>
                    )}
                    {result.assessments.length > 0 && (
                      <Card className="mb-3">
                        <Card.Header className="fw-semibold">Possible conditions</Card.Header>
                        <ListGroup variant="flush">
                          {result.assessments.map((a, i) => {
                            const l = LIKELIHOOD[a.likelihood];
                            return (
                              <ListGroup.Item key={i}>
                                <b>{a.condition}</b>{" "}
                                <Badge bg={l?.bg ?? "secondary-subtle"} text={l?.text ?? "secondary-emphasis"} className="fw-normal">
                                  {l?.label ?? a.likelihood}
                                </Badge>
                                <p className="mb-0 mt-1">{a.reasoning}</p>
                              </ListGroup.Item>
                            );
                          })}
                        </ListGroup>
                      </Card>
                    )}

                    <Card className="mb-3">
                      <Card.Header className="fw-semibold">
                        {manual ? "Your prescription" : "Suggested prescription"}{" "}
                        <small className="fw-normal text-body-secondary">{manual ? "(written by you, no AI)" : "(edit freely)"}</small>
                      </Card.Header>
                      <ListGroup variant="flush">
                        {items.map((m, i) => (
                          <ListGroup.Item key={i}>
                            <div className="d-flex justify-content-between align-items-start gap-2">
                              <div>
                                <b>{m.name}</b>
                                <div className="small text-body-secondary">
                                  {m.for_condition ? `for ${m.for_condition}` : `Typical: ${formulary.find((f) => f.name === m.name)?.typical_dose ?? ""}`}
                                </div>
                              </div>
                              <Button variant="outline-danger" size="sm" disabled={!!pdfUrl}
                                onClick={() => setItems(items.filter((_, j) => j !== i))}>
                                <i className="bi bi-x-lg me-1" />Remove
                              </Button>
                            </div>
                            {m.warnings?.map((w, k) => (
                              <Alert key={k} variant="warning" className="py-1 px-2 small mt-2 mb-0">
                                <i className="bi bi-exclamation-triangle me-1" />{w.message}
                              </Alert>
                            ))}
                            <Row className="g-2 mt-1">
                              <Col md={4}><Form.Label className="small mb-0" htmlFor={`dose-${i}`}>Dose</Form.Label>
                                <Form.Control as="textarea" rows={2} id={`dose-${i}`} value={m.dose} disabled={!!pdfUrl}
                                  onChange={(e) => editItem(i, "dose", e.target.value)} /></Col>
                              <Col md={4}><Form.Label className="small mb-0" htmlFor={`freq-${i}`}>Frequency</Form.Label>
                                <Form.Control as="textarea" rows={2} id={`freq-${i}`} value={m.frequency} disabled={!!pdfUrl}
                                  onChange={(e) => editItem(i, "frequency", e.target.value)} /></Col>
                              <Col md={4}><Form.Label className="small mb-0" htmlFor={`dur-${i}`}>Duration</Form.Label>
                                <Form.Control as="textarea" rows={2} id={`dur-${i}`} value={m.duration} disabled={!!pdfUrl}
                                  onChange={(e) => editItem(i, "duration", e.target.value)} /></Col>
                              <Col xs={12}><Form.Label className="small mb-0" htmlFor={`ins-${i}`}>Instructions</Form.Label>
                                <Form.Control as="textarea" rows={2} id={`ins-${i}`} value={m.instructions ?? ""} disabled={!!pdfUrl}
                                  onChange={(e) => editItem(i, "instructions", e.target.value)} /></Col>
                            </Row>
                          </ListGroup.Item>
                        ))}
                        {items.length === 0 && (
                          <ListGroup.Item className="text-body-secondary">No medicines yet. Add one from the formulary below.</ListGroup.Item>
                        )}
                      </ListGroup>
                      <Card.Body>
                        {result.removed.map((r, i) => (
                          <Alert key={i} variant="danger" className="py-2 small">
                            <b>Blocked: {r.name}.</b> {r.reason}
                          </Alert>
                        ))}
                        <Form.Select aria-label="Add medicine" value="" disabled={!!pdfUrl} onChange={(e) => addItem(e.target.value)}>
                          <option value="">+ Add medicine from the clinic formulary…</option>
                          {formulary.filter((f) => !items.some((m) => m.name === f.name)).map((f) => (
                            <option key={f.name} value={f.name} disabled={f.blocked}>
                              {f.name}
                              {f.blocked ? ` (blocked: ${f.warnings.filter((w) => w.severity === "block").map((w) => w.message).join("; ")})`
                                : f.warnings.length ? " (⚠ has a warning)" : ""}
                            </option>
                          ))}
                        </Form.Select>
                        {incomplete && (
                          <Alert variant="warning" className="py-2 small mt-3 mb-0">
                            Fill in dose, frequency and duration for every medicine before signing.
                          </Alert>
                        )}
                        <div className="d-grid d-sm-flex justify-content-sm-end mt-3">
                          <Button variant="primary" size="lg" disabled={busy || items.length === 0 || incomplete || !!pdfUrl} onClick={approve}>
                            {pdfUrl ? <><i className="bi bi-check-circle me-2" />Signed</> : "Approve & sign"}
                          </Button>
                        </div>
                        {pdfUrl && (
                          <Alert variant="success" className="mt-3 mb-0">
                            Prescription signed.{" "}
                            <Alert.Link href={pdfUrl} target="_blank" rel="noreferrer">Open PDF</Alert.Link>
                          </Alert>
                        )}
                      </Card.Body>
                    </Card>
                  </>
                )}
                {result && !manual && <small className="text-body-secondary">Model provider: {result.provider}</small>}
              </>
            )}
          </Col>
        </Row>
      </Container>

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
    </>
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
      {import.meta.env.VITE_DEMO && (
        <div className="bg-warning border-bottom border-dark text-center py-2 px-3 small">
          Live demo: fictional patients, scripted AI answers, no real data. Try Aisha (penicillin allergy) or John (on warfarin).
        </div>
      )}
      <Workspace me={me} onMe={setMe} onLogout={logout} onAuthLost={() => setMe(null)} />
    </>
  );
}
