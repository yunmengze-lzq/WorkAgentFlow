try {
  const theme = localStorage.getItem('workbench.theme') || 'system'
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
} catch {
  // The system stylesheet remains usable when local storage is unavailable.
}
