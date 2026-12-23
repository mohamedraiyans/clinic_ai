import { useState } from "react";
import { Alert, Button, Form, Modal } from "react-bootstrap";
import * as api from "./api";
import type { Doctor } from "./api";

interface Props {
  doctor: Doctor;
  required?: boolean; // first login: can't be dismissed until saved
  onSaved: (d: Doctor) => void;
  onCancel?: () => void;
}

export default function ProfileForm({ doctor, required, onSaved, onCancel }: Props) {
  const [name, setName] = useState(doctor.name);
  const [regNo, setRegNo] = useState(doctor.reg_no);
  const [clinic, setClinic] = useState(doctor.clinic);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const valid = !!(name && regNo && clinic);

  const save = async () => {
    setBusy(true); setError("");
    try { onSaved(await api.updateMe({ name, reg_no: regNo, clinic })); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  return (
    <Modal show onHide={() => onCancel?.()} centered backdrop={required ? "static" : true} keyboard={!required}>
      <Modal.Header closeButton={!required}>
        <Modal.Title as="h5">{required ? "Complete your doctor profile" : "Doctor profile"}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <p className="text-body-secondary">These details are printed on every prescription you sign.</p>
        {error && <Alert variant="danger">{error}</Alert>}
        <Form id="profile-form" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) save(); }}>
          <Form.Group className="mb-3" controlId="profile-name">
            <Form.Label>Name <Form.Text>(as printed, e.g. Dr. Jane Silva)</Form.Text></Form.Label>
            <Form.Control value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Form.Group>
          <Form.Group className="mb-3" controlId="profile-reg">
            <Form.Label>Medical registration number</Form.Label>
            <Form.Control value={regNo} onChange={(e) => setRegNo(e.target.value)} />
          </Form.Group>
          <Form.Group controlId="profile-clinic">
            <Form.Label>Clinic name</Form.Label>
            <Form.Control value={clinic} onChange={(e) => setClinic(e.target.value)} />
          </Form.Group>
        </Form>
      </Modal.Body>
      <Modal.Footer>
        {!required && <Button variant="outline-secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" form="profile-form" variant="primary" disabled={busy || !valid}>Save</Button>
      </Modal.Footer>
    </Modal>
  );
}
