import { useState } from 'react'
import type { SearchableSelect } from './App'

const quarters = ['1', '2', '3', '4']

export function Nys45Form({ Select }: { Select: typeof SearchableSelect }) {
  const [quarter, setQuarter] = useState('')
  const [taxRate, setTaxRate] = useState('')

  return <section className="wizard-card utility-card" aria-labelledby="nys-45-title">
    <div className="card-heading"><h2 id="nys-45-title">Generate PDFs</h2></div>
    <div className="general-form-content nys-45-fields">
      <div className="general-field">
        <span>Client <span className="utility-required" aria-hidden="true">*</span></span>
        <Select ariaLabel="Client (required)" placeholder="Select Client" options={[]}
          optionsLoading={false} optionsError="Client options are unavailable." />
      </div>
      <div className="general-field">
        <span>Year <span className="utility-required" aria-hidden="true">*</span></span>
        <Select ariaLabel="Year (required)" placeholder="Select Year" options={[]}
          optionsLoading={false} optionsError="Year options are unavailable." />
      </div>
      <div className="general-field">
        <span>Quarter <span className="utility-required" aria-hidden="true">*</span></span>
        <Select ariaLabel="Quarter (required)" placeholder="Select Quarter" options={quarters} optionsLoading={false}
          optionLabels={{ '1': 'Quarter 1', '2': 'Quarter 2', '3': 'Quarter 3', '4': 'Quarter 4' }}
          value={quarter} onValueChange={setQuarter} />
      </div>
      <label className="general-field">SUTA Tax Rate
        <input name="sutaTaxRate" inputMode="decimal" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} />
      </label>
    </div>
    <div className="step-footer utility-actions nys-45-actions">
      <button type="button" className="button button-primary" disabled>Generate New</button>
      <button type="button" className="button button-light" onClick={() => { setQuarter(''); setTaxRate('') }}>Clear</button>
      <button type="button" className="button button-primary nys-45-old" disabled>Generate Old</button>
    </div>
  </section>
}
