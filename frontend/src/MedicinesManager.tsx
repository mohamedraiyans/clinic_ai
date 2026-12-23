import { useEffect, useState } from "react";
import { Alert, Badge, Button, Col, Form, InputGroup, ListGroup, Modal, Row } from "react-bootstrap";
import * as api from "./api";
import type { Drug, DrugInput } from "./api";
import { useConfirm } from "./Confirm";
import { useToast } from "./Toasts";

interface Props {
  onClose: (changed: boolean) => void;
  onAuthLost: () => void;
}

const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** View, add, edit and delete the clinic formulary. */
export default function MedicinesManager({ onClose, onAuthLost }: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const [drugs, setDrugs] = useState<Drug[]>([]);
  const [editing, setEditing] = useState<Drug | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");

  const fail = (e: unknown) => (e instanceof api.AuthError ? onAuthLost() : setError((e as Error).message));
  const load = () => api.getMedicines().then(setDrugs).catch(fail);
  useEffect(() => { load(); }, []);

  const remove = async (d: Drug) => {
    const ok = await confirm({
      title: `Delete ${d.name}?`,
      body: <>
        <p className="mb-2"><b>{d.name}</b> is removed from the clinic formulary, so it can no longer be prescribed.</p>
        <p className="mb-0 text-body-secondary">Signed prescriptions are not affected.</p>
      </>,
      confirmLabel: "Delete medicine", danger: true,
    });
    if (!ok) return;
    setError("");
    try { await api.deleteMedicine(d.id); setChanged(true); toast.success(`${d.name} was deleted.`); await load(); } catch (e) { fail(e); }
  };

  const shown = drugs.filter((d) => `${d.name} ${d.drug_class}`.toLowerCase().includes(search.toLowerCase()));
  const title = editing === "new" ? "Add medicine" : editing ? `Edit ${editing.name}` : null;

  return (
    <Modal show onHide={() => onClose(changed)} centered scrollable size="lg" fullscreen="sm-down">
      <Modal.Header closeButton>
        <Modal.Title as="h5">
          {title ?? <>Medicines <small className="text-body-secondary fs-6">clinic formulary · {drugs.length}</small></>}
        </Modal.Title>
      </Modal.Header>
      {editing ? (
        <MedicineForm drug={editing === "new" ? undefined : editing} onCancel={() => setEditing(null)}
          onAuthLost={onAuthLost}
          onSaved={(name) => { setEditing(null); setChanged(true); toast.success(`${name} was saved.`); load(); }} />
      ) : (
        <>
          <Modal.Body>
            {error && <Alert variant="danger">{error}</Alert>}
            <InputGroup className="mb-3">
              <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
              <Form.Control type="search" placeholder="Search name or class…" aria-label="Search medicines"
                value={search} onChange={(e) => setSearch(e.target.value)} />
              <Button variant="primary" onClick={() => setEditing("new")}><i className="bi bi-plus-lg me-1" />Add</Button>
            </InputGroup>
            <ListGroup>
              {shown.map((d) => (
                <ListGroup.Item key={d.id}>
                  <div className="d-flex justify-content-between align-items-start gap-2">
                    <div>
                      <div className="fw-semibold">{d.name}</div>
                      <div className="small text-body-secondary">{d.drug_class} · {d.typical_dose}</div>
                    </div>
                    <div className="d-flex gap-1 flex-shrink-0">
                      <Button variant="outline-secondary" size="sm" onClick={() => setEditing(d)}>Edit</Button>
                      <Button variant="outline-danger" size="sm" onClick={() => remove(d)}>Delete</Button>
                    </div>
                  </div>
                  <div className="d-flex flex-wrap gap-1 mt-2">
                    <Badge bg="light" text="dark" className="border fw-normal">{d.min_age ? `Age ${d.min_age}+` : "Any age"}</Badge>
                    <Badge bg={d.pregnancy_safe ? "success-subtle" : "danger-subtle"}
                      text={d.pregnancy_safe ? "success-emphasis" : "danger-emphasis"} className="fw-normal">
                      {d.pregnancy_safe ? "Allowed in pregnancy" : "Blocked in pregnancy"}
                    </Badge>
                    {d.allergy_class && <Badge bg="light" text="dark" className="border fw-normal">Allergy class: {d.allergy_class}</Badge>}
                    {d.interacts_with.length > 0 && (
                      <Badge bg="warning-subtle" text="warning-emphasis" className="fw-normal">Interacts: {d.interacts_with.join(", ")}</Badge>
                    )}
                  </div>
                </ListGroup.Item>
              ))}
            </ListGroup>
            {shown.length === 0 && <p className="text-body-secondary mt-2">No medicines found.</p>}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" onClick={() => onClose(changed)}>Close</Button>
          </Modal.Footer>
        </>
      )}
    </Modal>
  );
}

function MedicineForm({ drug, onSaved, onCancel, onAuthLost }:
  { drug?: Drug; onSaved: (name: string) => void; onCancel: () => void; onAuthLost: () => void }) {
  const [name, setName] = useState(drug?.name ?? "");
  const [cls, setCls] = useState(drug?.drug_class ?? "");
  const [dose, setDose] = useState(drug?.typical_dose ?? "");
  const [allergy, setAllergy] = useState(drug?.allergy_class ?? "");
  const [interacts, setInteracts] = useState(drug?.interacts_with.join(", ") ?? "");
  const [pregnancy, setPregnancy] = useState(drug ? (drug.pregnancy_safe ? "yes" : "no") : ""); // must be chosen
  const [minAge, setMinAge] = useState(drug ? String(drug.min_age) : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const valid = !!(name.trim() && cls.trim() && dose.trim() && pregnancy !== "" && minAge !== "");

  const save = async () => {
    setBusy(true); setError("");
    const data: DrugInput = {
      name, drug_class: cls, typical_dose: dose, allergy_class: allergy, interacts_with: split(interacts),
      pregnancy_safe: pregnancy === "yes", min_age: Number(minAge),
    };
    try {
      if (drug) await api.updateMedicine(drug.id, data); else await api.createMedicine(data);
      onSaved(name);
    } catch (e) {
      if (e instanceof api.AuthError) onAuthLost(); else setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        <Form id="medicine-form" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) save(); }}>
          <Form.Group className="mb-3" controlId="mf-name">
            <Form.Label>Name {drug && <Form.Text>(cannot be changed)</Form.Text>}</Form.Label>
            <Form.Control value={name} onChange={(e) => setName(e.target.value)} disabled={!!drug} autoFocus />
          </Form.Group>
          <Form.Group className="mb-3" controlId="mf-class">
            <Form.Label>Drug class</Form.Label>
            <Form.Control value={cls} onChange={(e) => setCls(e.target.value)} placeholder="e.g. nsaid, penicillin" />
          </Form.Group>
          <Form.Group className="mb-3" controlId="mf-dose">
            <Form.Label>Typical dose</Form.Label>
            <Form.Control value={dose} onChange={(e) => setDose(e.target.value)} placeholder="e.g. Adult 500 mg every 8h" />
          </Form.Group>
          <Row className="g-3 mb-3">
            <Col sm={4}>
              <Form.Group controlId="mf-age">
                <Form.Label>Minimum age</Form.Label>
                <Form.Control type="number" min={0} max={130} value={minAge} onChange={(e) => setMinAge(e.target.value)} />
              </Form.Group>
            </Col>
            <Col sm={4}>
              <Form.Group controlId="mf-preg">
                <Form.Label>In pregnancy</Form.Label>
                <Form.Select value={pregnancy} onChange={(e) => setPregnancy(e.target.value)}>
                  <option value="">Choose…</option><option value="yes">Allowed</option><option value="no">Blocked</option>
                </Form.Select>
              </Form.Group>
            </Col>
            <Col sm={4}>
              <Form.Group controlId="mf-allergy">
                <Form.Label>Allergy class</Form.Label>
                <Form.Control value={allergy} onChange={(e) => setAllergy(e.target.value)} placeholder="e.g. penicillin" />
              </Form.Group>
            </Col>
          </Row>
          <Form.Group className="mb-3" controlId="mf-interacts">
            <Form.Label>Interacts with</Form.Label>
            <Form.Control value={interacts} onChange={(e) => setInteracts(e.target.value)} />
            <Form.Text>Comma separated medicine names, e.g. warfarin, aspirin</Form.Text>
          </Form.Group>
          <Alert variant="info" className="small mb-0">
            These fields drive the safety checks. Every change is recorded in the audit log.
          </Alert>
        </Form>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" form="medicine-form" variant="primary" disabled={busy || !valid}>
          {drug ? "Save changes" : "Add medicine"}
        </Button>
      </Modal.Footer>
    </>
  );
}
