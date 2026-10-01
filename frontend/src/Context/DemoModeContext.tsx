import { createContext, useContext, useState } from "react";

type DemoModeContextType = {
  demoMode: boolean;
  toggleDemoMode: () => void;
};

const DemoModeContext = createContext<DemoModeContextType>({
  demoMode: false,
  toggleDemoMode: () => {},
});

export const DemoModeProvider = ({ children }: { children: React.ReactNode }) => {
  const [demoMode, setDemoMode] = useState(false);
  const toggleDemoMode = () => setDemoMode((v) => !v);
  return (
    <DemoModeContext.Provider value={{ demoMode, toggleDemoMode }}>
      {children}
    </DemoModeContext.Provider>
  );
};

export const useDemoMode = () => useContext(DemoModeContext);

export const Redacted = ({ children }: { children: React.ReactNode }) => {
  const { demoMode } = useDemoMode();
  if (!demoMode) return <>{children}</>;
  return (
    <span className="blur-sm select-none pointer-events-none">
      {children}
    </span>
  );
};
