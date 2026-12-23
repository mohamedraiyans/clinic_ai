import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Accordion, Alert, Badge, Button, Form, InputGroup } from "react-bootstrap";
import * as api from "./api";
import type { AgentStep } from "./api";

interface Msg { role: "user" | "assistant"; text: string; steps?: AgentStep[]; provider?: string; stopped?: boolean }

const IDEAS = [
  "What is this patient taking now?",
  "Which medicines does the clinic not block for this patient?",
  "What did we prescribe last time?",
];

/** Show **bold** from the model as bold, and drop backticks. No HTML is ever injected. */
function plain(text: string): ReactNode[] {
  return text.replace(/`/g, "").split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));
}

type Kind = "ok" | "warn" | "bad";
const BADGE_BG: Record<Kind, string> = { ok: "success", warn: "warning", bad: "danger" };

function describe(step: AgentStep): { label: string; badge?: { text: string; kind: Kind } } {
  const r = step.result as { error?: string; blocked?: boolean; found?: boolean; warnings?: unknown[] };
  if (r.error) return { label: `${step.tool}: could not run`, badge: { text: "Error", kind: "bad" } };
  switch (step.tool) {
    case "get_patient_summary": return { label: "Read the patient summary" };
    case "list_recent_visits": return { label: "Read recent visits" };
    case "list_safe_medicines": return { label: "Listed the medicines the rules do not block" };
    case "check_medicine_safety": {
      const name = String(step.args.medicine_name ?? "");
      if (r.found === false) return { label: `Checked ${name}`, badge: { text: "Not in formulary", kind: "warn" } };
      if (r.blocked) return { label: `Checked ${name}`, badge: { text: "Blocked", kind: "bad" } };
      if (r.warnings && r.warnings.length) return { label: `Checked ${name}`, badge: { text: "Warning", kind: "warn" } };
      return { label: `Checked ${name}`, badge: { text: "Not blocked", kind: "ok" } };
    }
    default: return { label: step.tool };
  }
}

interface Props { patientId: number; onAuthLost: () => void }

/** Chat box where the doctor asks the read-only assistant about the selected patient.
 *  Mount it with key={patientId} so a new patient starts a new conversation. */
export default function AskPanel({ patientId, onAuthLost }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs, busy]);

  const send = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    const history = msgs.map((m) => ({ role: m.role, content: m.text }));
    setMsgs([...msgs, { role: "user", text: question }]);
    setText(""); setBusy(true); setError("");
    try {
      const r = await api.askAgent(patientId, question, history);
      setMsgs((m) => [...m, { role: "assistant", text: r.answer, steps: r.steps, provider: r.provider, stopped: r.stopped }]);
    } catch (e) {
      if (e instanceof api.AuthError) onAuthLost(); else setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <Accordion className="mb-3">
      <Accordion.Item eventKey="ask">
        <Accordion.Header>
          <i className="bi bi-chat-dots me-2" /><b>Ask the assistant</b>
          <span className="text-body-secondary small ms-2 d-none d-sm-inline">about this patient</span>
        </Accordion.Header>
        <Accordion.Body>
          <div className="d-flex flex-column gap-2 overflow-auto mb-3" style={{ maxHeight: "50vh" }} aria-live="polite">
            {msgs.length === 0 && (
              <div className="d-flex flex-wrap gap-2">
                {IDEAS.map((q) => (
                  <Button key={q} variant="outline-secondary" size="sm" className="rounded-pill" disabled={busy}
                    onClick={() => send(q)}>{q}</Button>
                ))}
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={"rounded-4 px-3 py-2 mw-100 " + (m.role === "user"
                ? "align-self-end bg-primary text-white" : "align-self-start bg-body-secondary")}>
                <div className="text-break" style={{ whiteSpace: "pre-wrap" }}>{plain(m.text)}</div>
                {m.steps && m.steps.length > 0 && (
                  <div className="mt-2 small">
                    {m.steps.map((s, k) => {
                      const d = describe(s);
                      return (
                        <details key={k} className="mb-1">
                          <summary>
                            {d.label}
                            {d.badge && <Badge bg={BADGE_BG[d.badge.kind]} text={d.badge.kind === "warn" ? "dark" : undefined}
                              className="ms-2">{d.badge.text}</Badge>}
                          </summary>
                          <pre className="bg-body border rounded p-2 mt-1 mb-0 small overflow-auto">{JSON.stringify(s.result, null, 2)}</pre>
                        </details>
                      );
                    })}
                  </div>
                )}
                {m.stopped && <small className="text-body-secondary">The assistant stopped early. Try a narrower question.</small>}
              </div>
            ))}
            {busy && (
              <div className="align-self-start bg-body-secondary rounded-4 px-3 py-2 text-body-secondary">Looking it up…</div>
            )}
            <div ref={end} />
          </div>
          {error && <Alert variant="danger">{error}</Alert>}
          <Form onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <InputGroup>
              <Form.Control value={text} maxLength={1000} disabled={busy} aria-label="Question for the assistant"
                placeholder="e.g. Is amoxicillin safe for this patient?" onChange={(e) => setText(e.target.value)} />
              <Button type="submit" variant="primary" disabled={busy || !text.trim()}>Ask</Button>
            </InputGroup>
          </Form>
          <Form.Text className="d-block mt-2">
            Read-only. It looks things up in this patient's record and the clinic's rules. It does not diagnose or
            prescribe, the rules are simple (allergy, pregnancy, age, a few interactions), and the doctor decides.
            Do not type the patient's name.
          </Form.Text>
        </Accordion.Body>
      </Accordion.Item>
    </Accordion>
  );
}
