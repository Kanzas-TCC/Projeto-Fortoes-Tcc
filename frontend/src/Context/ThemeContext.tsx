import { createContext, useContext, useEffect, useState } from "react";

type Preferencia = "light" | "dark" | "system";
type Theme = "light" | "dark";

interface ThemeContextType {
  preferencia: Preferencia;
  theme: Theme;
  setPreferencia: (preferencia: Preferencia) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  preferencia: "system",
  theme: "light",
  setPreferencia: () => {},
});

const getSystemTheme = (): Theme =>
  window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

export const ThemeProvider = ({ children }: { children: React.ReactNode }) => {
  const [preferencia, setPreferencia] = useState<Preferencia>(() => {
    const stored = localStorage.getItem("theme");
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
  });

  const [systemTheme, setSystemTheme] = useState<Theme>(getSystemTheme);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => setSystemTheme(e.matches ? "dark" : "light");
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  const theme: Theme = preferencia === "system" ? systemTheme : preferencia;

  useEffect(() => {
    localStorage.setItem("theme", preferencia);
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [preferencia, theme]);

  return (
    <ThemeContext.Provider value={{ preferencia, theme, setPreferencia }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
