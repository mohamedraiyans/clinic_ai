import { useEffect, useState } from "react";
import { Alert, Button, Form, ListGroup, Modal } from "react-bootstrap";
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
    <Modal show onHide={onCancel} centered scrollable>
      <Modal.Header closeButton>
        <Modal.Title as="h5">Doctors for {patient.name}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        <p className="text-body-secondary">Tick as many doctors as needed.</p>
        <ListGroup className="mb-3">
          {doctors.map((d) => (
            <ListGroup.Item key={d.id}>
              <Form.Check type="checkbox" id={`assign-${d.id}`} checked={chosen.includes(d.id)} onChange={() => toggle(d.id)}
                label={<>{d.name}{d.clinic && <span className="text-body-secondary"> · {d.clinic}</span>}</>} />
            </ListGroup.Item>
          ))}
        </ListGroup>
        <Alert variant="info" className="small mb-0">
          All doctors can still open this record, and any doctor can add themselves. Every change is recorded in the audit log.
        </Alert>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={save}>Save</Button>
      </Modal.Footer>
    </Modal>
  );
}
