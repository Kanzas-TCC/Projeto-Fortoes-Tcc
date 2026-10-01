import { createContext, useContext, useState, type ReactNode } from "react";

interface SidebarContextModel {
  isExpanded: boolean;
  isPinned: boolean;
  handleToggle: () => void;
  expand: () => void;
  collapse: () => void;
}

const SidebarContext = createContext<SidebarContextModel | null>(null);

export const useSidebar = () => {
  const ctx = useContext(SidebarContext);
  if (!ctx) throw new Error("useSidebar deve ser usado dentro de SidebarProvider");
  return ctx;
};

export const SidebarProvider = ({ children }: { children: ReactNode }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isPinned, setIsPinned] = useState(false);

  const expand = () => setIsExpanded(true);
  const collapse = () => setIsExpanded(false);

  const handleToggle = () => {
    if (isPinned) {
      setIsPinned(false);
      setIsExpanded(false);
    } else {
      setIsPinned(true);
      setIsExpanded(true);
    }
  };

  return (
    <SidebarContext.Provider value={{ isExpanded, isPinned, handleToggle, expand, collapse }}>
      {children}
    </SidebarContext.Provider>
  );
};
