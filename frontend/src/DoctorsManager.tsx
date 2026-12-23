import { useEffect, useState } from "react";
import { Alert, Badge, Button, Col, Form, ListGroup, Modal, Row } from "react-bootstrap";
import * as api from "./api";
import type { Doctor, ManagedDoctor } from "./api";
import { useConfirm } from "./Confirm";
import { useToast } from "./Toasts";

interface Props {
  me: Doctor;
  onClose: () => void;
  onAuthLost: () => void;
}

/** Admin only: choose who may sign in. Removing a doctor archives them, their prescriptions stay valid. */
export default function DoctorsManager({ me, onClose, onAuthLost }: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const [doctors, setDoctors] = useState<ManagedDoctor[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"doctor" | "admin">("doctor");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));
  const load = () => api.getDoctors().then(setDoctors).catch(fail);
  useEffect(() => { load(); }, []);

  const add = async (d: { email: string; name: string; role: "doctor" | "admin" }) => {
    setBusy(true); setError("");
    try {
      await api.addDoctor(d);
      toast.success(`${d.email} can now sign in with that Google account.`);
      setEmail(""); setName(""); setRole("doctor");
      await load();
    } catch (e) { fail(e); }
    setBusy(false);
  };

  const remove = async (d: ManagedDoctor) => {
    const ok = await confirm({
      title: `Remove ${d.name}?`,
      body: <>
        <p className="mb-2"><b>{d.name}</b> ({d.email}) is signed out and cannot sign in again until an admin restores them.</p>
        <p className="mb-0 text-body-secondary">Their signed prescriptions stay valid.</p>
      </>,
      confirmLabel: "Remove doctor", danger: true,
    });
    if (!ok) return;
    setError("");
    try { await api.removeDoctor(d.id); toast.success(`${d.name} was removed.`); await load(); } catch (e) { fail(e); }
  };

  const active = doctors.filter((d) => !d.archived);
  const removed = doctors.filter((d) => d.archived);

  return (
    <Modal show onHide={onClose} centered scrollable size="lg" fullscreen="sm-down">
      <Modal.Header closeButton>
        <Modal.Title as="h5">Doctors <small className="text-body-secondary fs-6">who can sign in · {active.length}</small></Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}

        <Form className="mb-4" onSubmit={(e) => { e.preventDefault(); if (email.trim() && !busy) add({ email, name, role }); }}>
          <Form.Label className="fw-semibold">Add a doctor <Form.Text>(they sign in with this Google account)</Form.Text></Form.Label>
          <Row className="g-2">
            <Col md={5}><Form.Control type="email" placeholder="doctor@gmail.com" aria-label="Doctor email"
              value={email} onChange={(e) => setEmail(e.target.value)} /></Col>
            <Col md={4}><Form.Control placeholder="Name (optional)" aria-label="Name"
              value={name} onChange={(e) => setName(e.target.value)} /></Col>
            <Col md={3}>
              <Form.Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as "doctor" | "admin")}>
                <option value="doctor">Doctor</option>
                <option value="admin">Admin</option>
              </Form.Select>
            </Col>
          </Row>
          <Form.Text className="d-block mt-1">Admins can add and remove doctors and assign patients.</Form.Text>
          <div className="d-grid d-sm-flex justify-content-sm-end mt-2">
            <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
              <i className="bi bi-person-plus me-1" />Add doctor
            </Button>
          </div>
        </Form>

        <ListGroup>
          {active.map((d) => (
            <ListGroup.Item key={d.id} className="d-flex justify-content-between align-items-start gap-3">
              <div>
                <div className="fw-semibold">{d.name}{d.id === me.id && " (you)"}</div>
                <div className="small text-body-secondary text-break">{d.email}</div>
                <div className="d-flex flex-wrap gap-1 mt-1">
                  <Badge bg={d.role === "admin" ? "primary" : "secondary"}>{d.role === "admin" ? "Admin" : "Doctor"}</Badge>
                  {d.permanent && <Badge bg="light" text="dark" className="border">Set in server settings</Badge>}
                  {!d.profile_complete && <Badge bg="danger-subtle" text="danger-emphasis">Has not completed profile</Badge>}
                </div>
              </div>
              {d.id !== me.id && !d.permanent && (
                <Button variant="outline-danger" size="sm" onClick={() => remove(d)}>Remove</Button>
              )}
            </ListGroup.Item>
          ))}
        </ListGroup>

        {removed.length > 0 && (
          <>
            <h6 className="mt-4 text-body-secondary">Removed</h6>
            <ListGroup>
              {removed.map((d) => (
                <ListGroup.Item key={d.id} className="d-flex justify-content-between align-items-center gap-3">
                  <div>
                    <div className="fw-semibold">{d.name}</div>
                    <div className="small text-body-secondary text-break">{d.email}</div>
                  </div>
                  <Button variant="outline-primary" size="sm" disabled={busy}
                    onClick={() => add({ email: d.email, name: d.name, role: d.role })}>Restore</Button>
                </ListGroup.Item>
              ))}
            </ListGroup>
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onClose}>Close</Button>
      </Modal.Footer>
    </Modal>
  );
}
