import { useState } from "react";
import { Alert, Button, Col, Form, Modal, Row } from "react-bootstrap";
import * as api from "./api";
import type { Patient } from "./api";

interface Props {
  patient?: Patient; // present = edit, absent = add
  onSaved: (p: Patient) => void;
  onCancel: () => void;
  onAuthLost: () => void;
}

const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export default function PatientForm({ patient, onSaved, onCancel, onAuthLost }: Props) {
  const [name, setName] = useState(patient?.name ?? "");
  const [age, setAge] = useState(patient ? String(patient.age) : "");
  const [sex, setSex] = useState(patient?.sex ?? "female");
  const [weight, setWeight] = useState(patient ? String(patient.weight_kg) : "");
  const [pregnant, setPregnant] = useState(patient?.pregnant ?? false);
  const [allergies, setAllergies] = useState(patient?.allergies.join(", ") ?? "");
  const [conditions, setConditions] = useState(patient?.conditions.join(", ") ?? "");
  const [meds, setMeds] = useState(patient?.current_meds.join(", ") ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const valid = !!(name.trim() && age !== "" && Number(weight) > 0);

  const save = async () => {
    setBusy(true); setError("");
    const data = {
      name, age: Number(age), sex, weight_kg: Number(weight), pregnant: sex === "female" && pregnant,
      allergies: split(allergies), conditions: split(conditions), current_meds: split(meds),
    };
    try {
      onSaved(patient ? await api.updatePatient(patient.id, data) : await api.createPatient(data));
    } catch (e) {
      if (e instanceof api.AuthError) onAuthLost(); else setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <Modal show onHide={onCancel} centered scrollable fullscreen="sm-down">
      <Modal.Header closeButton>
        <Modal.Title as="h5">{patient ? "Edit patient" : "Add patient"}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        <Form id="patient-form" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) save(); }}>
          <Form.Group className="mb-3" controlId="pf-name">
            <Form.Label>Full name</Form.Label>
            <Form.Control value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Form.Group>
          <Row className="g-3 mb-3">
            <Col xs={4}>
              <Form.Group controlId="pf-age">
                <Form.Label>Age</Form.Label>
                <Form.Control type="number" min={0} max={130} value={age} onChange={(e) => setAge(e.target.value)} />
              </Form.Group>
            </Col>
            <Col xs={8} sm={4}>
              <Form.Group controlId="pf-sex">
                <Form.Label>Sex</Form.Label>
                <Form.Select value={sex} onChange={(e) => setSex(e.target.value)}>
                  <option value="female">Female</option><option value="male">Male</option><option value="other">Other</option>
                </Form.Select>
              </Form.Group>
            </Col>
            <Col xs={12} sm={4}>
              <Form.Group controlId="pf-weight">
                <Form.Label>Weight (kg)</Form.Label>
                <Form.Control type="number" min={0} step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} />
              </Form.Group>
            </Col>
          </Row>
          {sex === "female" && (
            <Form.Check className="mb-3" type="checkbox" id="pf-pregnant" label="Pregnant"
              checked={pregnant} onChange={(e) => setPregnant(e.target.checked)} />
          )}
          <Form.Group className="mb-3" controlId="pf-allergies">
            <Form.Label>Allergies</Form.Label>
            <Form.Control value={allergies} onChange={(e) => setAllergies(e.target.value)} />
            <Form.Text>Comma separated, drug names or classes, e.g. penicillin, nsaid</Form.Text>
          </Form.Group>
          <Form.Group className="mb-3" controlId="pf-conditions">
            <Form.Label>Conditions</Form.Label>
            <Form.Control value={conditions} onChange={(e) => setConditions(e.target.value)} />
            <Form.Text>Comma separated</Form.Text>
          </Form.Group>
          <Form.Group className="mb-3" controlId="pf-meds">
            <Form.Label>Current medicines</Form.Label>
            <Form.Control value={meds} onChange={(e) => setMeds(e.target.value)} />
            <Form.Text>Comma separated</Form.Text>
          </Form.Group>
          <Alert variant="info" className="small mb-0">
            Allergies and current medicines drive the safety checks. Every change is recorded in the audit log.
          </Alert>
        </Form>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" form="patient-form" variant="primary" disabled={busy || !valid}>
          {patient ? "Save changes" : "Add patient"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
