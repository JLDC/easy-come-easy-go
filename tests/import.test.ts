import { afterEach, expect, it, vi } from 'vitest';
import { importExports } from '../src/lib/import.ts';

afterEach(() => vi.unstubAllGlobals());

it('reports a failed export without losing the valid files on either side of it', async () => {
  const upload = vi.fn()
    .mockResolvedValueOnce(Response.json({ saved: 'jan (2).csv', rows: 2 }))
    .mockResolvedValueOnce(Response.json({ error: 'bad.csv: missing column "IBAN"' }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ saved: 'feb.csv', rows: 4 }));
  vi.stubGlobal('fetch', upload);
  const files = ['jan.csv', 'bad.csv', 'feb.csv'].map((name) => new File(['content'], name));
  expect(await importExports(files)).toEqual({
    saved: ['jan (2).csv', 'feb.csv'],
    errors: ['bad.csv: missing column "IBAN"'],
  });
  expect(upload).toHaveBeenCalledWith('/api/import?name=feb.csv', { method: 'PUT', body: files[2] });
});

it('explains unsupported files and connection failures, including on the first import', async () => {
  const upload = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', upload);
  const { saved, errors } = await importExports([new File([], 'statement.xlsx'), new File([], 'my bank.CSV')]);
  expect(saved).toEqual([]);
  expect(errors[0]).toContain('statement.xlsx');
  expect(errors[1]).toContain('local server');
  expect(upload).toHaveBeenCalledTimes(1);
  expect(upload.mock.calls[0][0]).toBe('/api/import?name=my%20bank.CSV');
});
