import { Button, ButtonGroup, Form, InputGroup, ListGroup } from "react-bootstrap";
import type { Patient } from "./api";

interface Props {
  patients: Patient[];
  selectedId?: number;
  search: string;
  onSearch: (s: string) => void;
  mineOnly: boolean;
  onMineOnly: (v: boolean) => void;
  onSelect: (p: Patient) => void;
  onAdd: () => void;
}

/** Search, filter and pick a patient. Used in the desktop sidebar and in the phone drawer. */
export default function PatientList({ patients, selectedId, search, onSearch, mineOnly, onMineOnly, onSelect, onAdd }: Props) {
  return (
    <>
      <Button variant="primary" className="w-100 mb-3" onClick={onAdd}>
        <i className="bi bi-plus-lg me-1" />Add patient
      </Button>
      <InputGroup className="mb-2">
        <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
        <Form.Control type="search" placeholder="Search patients" aria-label="Search patients"
          value={search} onChange={(e) => onSearch(e.target.value)} />
      </InputGroup>
      <ButtonGroup size="sm" className="w-100 mb-3" aria-label="Which patients to show">
        <Button variant={mineOnly ? "outline-primary" : "primary"} onClick={() => onMineOnly(false)}>All patients</Button>
        <Button variant={mineOnly ? "primary" : "outline-primary"} onClick={() => onMineOnly(true)}>My patients</Button>
      </ButtonGroup>
      <ListGroup className="patient-list">
        {patients.map((p) => (
          <ListGroup.Item key={p.id} action active={p.id === selectedId} onClick={() => onSelect(p)}>
            <div className="fw-semibold">{p.name}</div>
            <small>{p.age}y · {p.sex}{p.pregnant ? " · pregnant" : ""}</small>
          </ListGroup.Item>
        ))}
      </ListGroup>
      {patients.length === 0 && <p className="text-body-secondary small mt-2">No patients found.</p>}
    </>
  );
}
