import { useEffect, useState } from "react";
import { Alert, Button, Card, Col, Container, Form, Row } from "react-bootstrap";
import logo from "./assets/logo-symbol.svg";
import * as api from "./api";
import type { Doctor } from "./api";

const ERRORS: Record<string, string> = {
  not_allowed: "This Google account is not authorised as a doctor for this clinic.",
  cancelled: "Sign-in was cancelled.",
  bad_state: "Sign-in session expired. Please try again.",
  google_failed: "Google sign-in failed. Please try again.",
  unverified: "Your Google email is not verified.",
};

export default function Login({ onLogin }: { onLogin: (d: Doctor) => void }) {
  const [cfg, setCfg] = useState<api.AuthConfig | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    return code ? ERRORS[code] ?? "Sign-in failed." : "";
  });

  useEffect(() => {
    api.getConfig().then(setCfg).catch((e) => setError(e.message));
    if (window.location.search) window.history.replaceState({}, "", "/");
  }, []);

  const dev = async () => {
    setError("");
    try { onLogin(await api.devLogin(email)); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="min-vh-100 d-flex align-items-center bg-mint py-4">
      <Container>
        <Row className="justify-content-center">
          <Col xs={12} sm={9} md={7} lg={5} xl={4}>
            <Card className="shadow-sm border-0">
              <Card.Body className="p-4 p-sm-5 text-center">
                <img src={logo} alt="" height={56} className="mb-3" />
                <h1 className="h3 mb-1">Clinic AI</h1>
                <p className="text-body-secondary mb-4">Doctor sign-in. AI drafts, the doctor decides.</p>
                {error && <Alert variant="danger" className="text-start">{error}</Alert>}
                {cfg?.google && (
                  <Button as="a" href="/api/auth/google/login" variant="primary" size="lg" className="w-100">
                    <i className="bi bi-google me-2" />Sign in with Google
                  </Button>
                )}
                {cfg && !cfg.google && !cfg.dev_login && (
                  <Alert variant="danger" className="text-start">
                    Google login is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
                  </Alert>
                )}
                {cfg?.dev_login && (
                  <Form className="text-start border-top mt-4 pt-3"
                    onSubmit={(e) => { e.preventDefault(); if (email) dev(); }}>
                    <Form.Text className="d-block mb-2">Local testing login (DEV_LOGIN=1). Disabled in production.</Form.Text>
                    <Form.Control type="email" placeholder="doctor email" aria-label="Doctor email" className="mb-2"
                      value={email} onChange={(e) => setEmail(e.target.value)} />
                    <Button type="submit" variant="outline-primary" className="w-100" disabled={!email}>Continue</Button>
                  </Form>
                )}
              </Card.Body>
            </Card>
          </Col>
        </Row>
      </Container>
    </div>
  );
}
