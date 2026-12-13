/** The server saves each valid export immediately, even if another file in the batch fails. */
export async function importExports(files: File[]) {
  const saved: string[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (!/\.csv$/i.test(file.name)) {
      errors.push(`${file.name} — Choose the original .csv export.`);
      continue;
    }
    if (file.size > 20 * 1024 * 1024) {
      errors.push(`${file.name} — Export a shorter period to keep each file under 20 MB.`);
      continue;
    }
    try {
      const response = await fetch(`/api/import?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file });
      const body = await response.json();
      if (response.ok) {
        saved.push(body.saved);
      } else {
        const message = body.error || response.statusText;
        errors.push(message.startsWith(file.name) ? message : `${file.name} — ${message}`);
      }
    } catch {
      errors.push(`${file.name} — No response from the dashboard. Check that the local server is running and try again.`);
    }
  }
  return { saved, errors };
}
