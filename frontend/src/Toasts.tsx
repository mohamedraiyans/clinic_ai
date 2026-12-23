import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Toast, ToastContainer } from "react-bootstrap";

interface Item { id: number; text: string; kind: "success" | "danger" }
interface Notify { success: (text: string) => void; error: (text: string) => void }

const ToastContext = createContext<Notify>({ success: () => undefined, error: () => undefined });

/** `const toast = useToast(); toast.success("Saved")`. Errors stay until closed, so they are never missed. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const add = useCallback((kind: Item["kind"], text: string) => {
    setItems((prev) => [...prev, { id: Date.now() + Math.random(), text, kind }]);
  }, []);
  const notify = useMemo<Notify>(() => ({
    success: (text) => add("success", text),
    error: (text) => add("danger", text),
  }), [add]);
  const drop = (id: number) => setItems((prev) => prev.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <ToastContainer position="bottom-end" className="position-fixed p-3">
        {items.map((t) => (
          <Toast key={t.id} bg={t.kind} onClose={() => drop(t.id)} autohide={t.kind === "success"} delay={4000}>
            <Toast.Body className="text-white d-flex justify-content-between align-items-start gap-3">
              <span>{t.text}</span>
              <button type="button" className="btn-close btn-close-white" aria-label="Close" onClick={() => drop(t.id)} />
            </Toast.Body>
          </Toast>
        ))}
      </ToastContainer>
    </ToastContext.Provider>
  );
}
