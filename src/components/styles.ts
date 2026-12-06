export const BASE_STYLES = `
  :host {
    --firma-primary: #1d4ed8;
    --firma-primary-hover: #1e40af;
    --firma-bg: #ffffff;
    --firma-surface: #f8fafc;
    --firma-border: #cbd5e1;
    --firma-text: #0f172a;
    --firma-muted: #475569;
    --firma-success: #15803d;
    --firma-success-bg: #dcfce7;
    --firma-error: #b91c1c;
    --firma-error-bg: #fee2e2;
    --firma-warn: #a16207;
    --firma-warn-bg: #fef9c3;
    --firma-radius: 10px;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    color: var(--firma-text);
    box-sizing: border-box;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  .card {
    background: var(--firma-bg);
    border: 1px solid var(--firma-border);
    border-radius: var(--firma-radius);
    padding: 18px;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
  }

  .title {
    margin: 0 0 6px 0;
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--firma-text);
  }

  .subtitle {
    margin: 0 0 16px 0;
    font-size: 0.875rem;
    color: var(--firma-muted);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 12px;
  }

  .field label {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--firma-text);
  }

  input[type="text"],
  input[type="password"],
  input[type="file"] {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--firma-border);
    border-radius: 7px;
    font-size: 0.875rem;
    background: #fff;
    color: var(--firma-text);
  }

  input:focus {
    outline: 2px solid rgba(29, 78, 216, 0.25);
    border-color: var(--firma-primary);
  }

  .row {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    align-items: center;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 14px;
    border-radius: 7px;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
    transition: background 0.15s, opacity 0.15s;
  }

  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .btn-primary {
    background: var(--firma-primary);
    color: #fff;
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--firma-primary-hover);
  }

  .btn-secondary {
    background: var(--firma-surface);
    color: var(--firma-text);
    border-color: var(--firma-border);
  }

  .btn-secondary:hover:not(:disabled) {
    background: #e2e8f0;
  }

  .alert {
    padding: 10px 12px;
    border-radius: 7px;
    font-size: 0.85rem;
    margin-top: 10px;
  }

  .alert-success {
    background: var(--firma-success-bg);
    color: var(--firma-success);
    border: 1px solid #86efac;
  }

  .alert-error {
    background: var(--firma-error-bg);
    color: var(--firma-error);
    border: 1px solid #fca5a5;
  }

  .alert-warn {
    background: var(--firma-warn-bg);
    color: var(--firma-warn);
    border: 1px solid #fde047;
  }

  .kv-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 8px 14px;
    margin-top: 10px;
    padding: 10px;
    background: var(--firma-surface);
    border-radius: 7px;
    border: 1px solid #e2e8f0;
    font-size: 0.82rem;
  }

  .kv-item span {
    display: block;
    font-size: 0.72rem;
    color: var(--firma-muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .kv-item strong {
    word-break: break-word;
  }

  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 700;
  }

  .badge-ok {
    background: var(--firma-success-bg);
    color: var(--firma-success);
  }

  .badge-bad {
    background: var(--firma-error-bg);
    color: var(--firma-error);
  }
`;
