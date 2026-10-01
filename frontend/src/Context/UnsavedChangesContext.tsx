import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Warning } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

interface UnsavedChangesContextValue {
  isDirty: boolean;
  setDirty: (dirty: boolean) => void;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue | undefined>(undefined);

export function useUnsavedChanges() {
  const ctx = useContext(UnsavedChangesContext);
  if (!ctx) throw new Error("useUnsavedChanges deve ser usado dentro de UnsavedChangesProvider");
  return ctx;
}

function encontrarLinkInterno(alvo: EventTarget | null): HTMLAnchorElement | null {
  if (!(alvo instanceof Element)) return null;
  const link = alvo.closest("a");
  if (!link || !link.href) return null;
  if (link.target && link.target !== "_self") return null;
  if (link.hasAttribute("download")) return null;
  if (link.origin !== window.location.origin) return null;
  return link;
}

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [isDirty, setIsDirty] = useState(false);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const navigate = useNavigate();

  const setDirty = useCallback((dirty: boolean) => setIsDirty(dirty), []);

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!isDirtyRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!isDirtyRef.current) return;
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

      const link = encontrarLinkInterno(e.target);
      if (!link) return;

      const destino = link.pathname + link.search + link.hash;
      if (destino === window.location.pathname + window.location.search + window.location.hash) return;

      e.preventDefault();
      setPendingPath(destino);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  function confirmarSaida() {
    const destino = pendingPath;
    setPendingPath(null);
    setIsDirty(false);
    if (destino) navigate(destino);
  }

  return (
    <UnsavedChangesContext.Provider value={{ isDirty, setDirty }}>
      {children}

      <Dialog open={!!pendingPath} onOpenChange={(v) => { if (!v) setPendingPath(null); }}>
        <DialogContent className="max-w-md rounded-2xl p-0 overflow-hidden gap-0">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
            <DialogTitle className="text-base font-semibold text-foreground flex items-center gap-2">
              <Warning size={16} className="text-warning-foreground" />
              Sair sem salvar?
            </DialogTitle>
          </DialogHeader>

          <div className="px-6 py-5 text-sm text-muted-foreground">
            Há alterações que ainda não foram salvas. Se você sair agora, essas alterações serão perdidas.
          </div>

          <DialogFooter className="px-6 py-4 border-t border-border bg-muted flex justify-end gap-2">
            <Button variant="destructive" onClick={confirmarSaida}>
              Sair sem salvar
            </Button>
            <Button variant="outline" onClick={() => setPendingPath(null)}>
              Continuar editando
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </UnsavedChangesContext.Provider>
  );
}
