import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, type ApiError } from '../api';
import { FormError } from '../parts/fields';

interface Result {
  rows: number;
  created: { ref: string; id: string }[];
  alreadyImported: string[];
  badRows: { row: number; column: string | null; message: string }[];
}

export function ImportPage() {
  const load = useMutation<Result, ApiError, File>({
    mutationFn: async (file) => api.post('/imports', await file.text()),
  });
  const result = load.data;
  return (
    <>
      <h1>Import invoices from a CSV file</h1>
      <p>
        One row is one line. Rows with the same <code>invoice_ref</code> become one draft. Start from the{' '}
        <a href="/api/imports/template">example file</a>.
      </p>
      <label className="drop">
        <strong>{load.isPending ? 'Reading the file' : 'Choose a CSV file'}</strong>
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={load.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) load.mutate(file);
            event.target.value = '';
          }}
        />
      </label>
      <FormError error={load.error} />
      {result && (
        <>
          <p className={`notice ${result.created.length > 0 ? 'good' : 'wait'}`} role="status">
            {result.created.length} {result.created.length === 1 ? 'draft' : 'drafts'} made from {result.rows}{' '}
            rows.
            {result.alreadyImported.length > 0 &&
              ` ${result.alreadyImported.length} were already imported from this file.`}
          </p>
          {result.badRows.length > 0 && (
            <>
              <h2>Rows to fix</h2>
              <p>
                Fix them in your file and import it again. An invoice that you already have from this file is
                not made twice, unless you change the file.
              </p>
              <div className="table-frame">
                <table>
                  <thead>
                    <tr>
                      <th className="number">Row</th>
                      <th>Column</th>
                      <th>Problem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.badRows.map((bad, index) => (
                      <tr key={index}>
                        <td className="number">{bad.row}</td>
                        <td>{bad.column}</td>
                        <td>{bad.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {result.created.length > 0 && (
            <Link className="button" to="/invoices?status=draft">
              Open the drafts
            </Link>
          )}
        </>
      )}
    </>
  );
}
