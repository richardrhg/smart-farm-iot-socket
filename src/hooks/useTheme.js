import { useLayoutEffect, useState } from 'react';

const THEME_KEY = 'smart-farm-theme';

function readTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light' || saved === 'auto') return saved;
  } catch {
    // 儲存空間不可用時仍可在目前頁面切換主題。
  }
  return 'light';
}

export function useTheme() {
  const [theme, setTheme] = useState(readTheme);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function changeTheme(next) {
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // 儲存空間不可用時仍可在目前頁面切換主題。
    }
  }

  return [theme, changeTheme];
}
