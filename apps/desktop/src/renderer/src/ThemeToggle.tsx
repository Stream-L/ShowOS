import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

type Theme = "light" | "dark";

const THEME_STORAGE_KEY = "showos-theme";

function readTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Theme persistence is optional; the current window can still switch.
    }
  }, [theme]);
  useEffect(() => {
    const synchronizeTheme = (event: StorageEvent): void => {
      if (event.key === THEME_STORAGE_KEY && (event.newValue === "light" || event.newValue === "dark")) setTheme(event.newValue);
    };
    window.addEventListener("storage", synchronizeTheme);
    return () => window.removeEventListener("storage", synchronizeTheme);
  }, []);
  return { theme, onToggleTheme: () => setTheme((current) => current === "dark" ? "light" : "dark") };
}

export function ThemeToggle({ visible }: { visible: boolean }): React.JSX.Element | null {
  const { theme, onToggleTheme } = useTheme();
  if (!visible) return null;
  return <button className="theme-toggle" onClick={onToggleTheme} aria-label={theme === "dark" ? "切换到白昼模式" : "切换到夜间模式"}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}<span>{theme === "dark" ? "白昼模式" : "夜间模式"}</span></button>;
}
