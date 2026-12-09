import { TableViewport } from './TableViewport'
import { useRef, useState } from 'react'
import { Plus, Save, Trash2 } from 'lucide-react'

type CrosswalkRow = { id: number; prismClientId: string; swipeClockClientId: string }

export function SwipeClockCrosswalk() {
  const nextId = useRef(0)
  const [rows, setRows] = useState<CrosswalkRow[]>([])

  function addRow() {
    const id = ++nextId.current
    setRows((current) => [...current, { id, prismClientId: '', swipeClockClientId: '' }])
  }

  function updateRow(id: number, field: 'prismClientId' | 'swipeClockClientId', value: string) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, [field]: value } : row))
  }

  return <section className="wizard-card utility-card" aria-labelledby="swipe-crosswalk-title">
    <div className="card-heading"><h2 id="swipe-crosswalk-title">Update Client Crosswalk</h2></div>
    <TableViewport className="jobs-table-wrap crosswalk-table-wrap" role="region" aria-label="Client crosswalk" tabIndex={0}>
      <table className="jobs-table crosswalk-table">
        <thead><tr>
          <th scope="col" className="table-quantity">#</th>
          <th scope="col">Prism Client ID</th>
          <th scope="col">SwipeClock Client ID</th>
          <th scope="col">Delete</th>
        </tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td className="empty-table" colSpan={4}>No crosswalk rows. Select Add New Row to begin.</td></tr>}
          {rows.map((row, index) => <tr key={row.id}>
            <td className="table-quantity">{index + 1}</td>
            <td><input aria-label={`Prism Client ID for row ${index + 1}`} value={row.prismClientId}
              onChange={(event) => updateRow(row.id, 'prismClientId', event.target.value)} /></td>
            <td><input aria-label={`SwipeClock Client ID for row ${index + 1}`} value={row.swipeClockClientId}
              onChange={(event) => updateRow(row.id, 'swipeClockClientId', event.target.value)} /></td>
            <td><button type="button" className="icon-button trash" aria-label={`Delete crosswalk row ${index + 1}`}
              onClick={() => setRows((current) => current.filter(({ id }) => id !== row.id))}>
              <Trash2 aria-hidden="true" />
            </button></td>
          </tr>)}
        </tbody>
      </table>
    </TableViewport>
    <div className="step-footer utility-actions">
      <button type="button" className="button button-primary" onClick={addRow}>
        <span className="button-icon"><Plus aria-hidden="true" /></span>Add New Row
      </button>
      <button type="button" className="button button-primary" disabled>
        <span className="button-icon"><Save aria-hidden="true" /></span>Save Changes
      </button>
    </div>
  </section>
}
