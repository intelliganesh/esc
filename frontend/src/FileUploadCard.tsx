import { type ReactNode, useRef, useState } from 'react'
import { File } from 'lucide-react'

type FileUploadCardProps = {
  fileLabel?: string
  extraField?: ReactNode
  afterActions?: ReactNode
}

export function FileUploadCard({ fileLabel = 'File', extraField, afterActions }: FileUploadCardProps) {
  const [fileName, setFileName] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  function cancelSelection() {
    if (fileInput.current) fileInput.current.value = ''
    setFileName('')
  }

  return <section className="wizard-card utility-card" aria-labelledby="file-upload-title">
    <div className="card-heading"><h2 id="file-upload-title">Upload Files</h2></div>
    <div className="general-form-content utility-upload-fields">
      {extraField}
      <div className="general-field utility-upload-field" role="group" aria-labelledby="upload-file-label">
        <span id="upload-file-label">{fileLabel}</span>
        <div className="general-upload-zone">
          <span className="upload-icon"><File aria-hidden="true" /></span>
          <div className="upload-copy">
            <strong id="upload-file-name" title={fileName || undefined} role="status">{fileName || 'Choose File'}</strong>
          </div>
          <input ref={fileInput} type="file" aria-labelledby="upload-file-label"
            onChange={(event) => setFileName(event.target.files?.[0]?.name ?? '')} />
          <button type="button" className="button button-light" aria-label={`Browse for ${fileLabel.toLowerCase()}`}
            aria-describedby="upload-file-name" onClick={() => fileInput.current?.click()}>Browse</button>
        </div>
      </div>
    </div>
    <div className="step-footer utility-actions">
      <button type="button" className="button button-primary" disabled>Upload</button>
      <button type="button" className="button button-light" onClick={cancelSelection}>Cancel</button>
    </div>
    {afterActions}
  </section>
}
