import { validatePdfSignatures } from '../core/pdf-validator.ts';
import type { PdfSignatureValidationResult } from '../types/index.ts';
import { renderCertSummaryHtml } from './firma-cert-validator.ts';
import { BASE_STYLES } from './styles.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const BaseElement = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as typeof HTMLElement;

export class FirmaPdfValidatorElement extends BaseElement {
  private results: PdfSignatureValidationResult[] | null = null;
  private fileName = '';
  private errorMsg = '';

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    this.render();
  }

  async inspectPdf(bytes: Uint8Array, fileName = 'documento.pdf'): Promise<PdfSignatureValidationResult[]> {
    this.fileName = fileName;
    this.errorMsg = '';
    try {
      this.results = await validatePdfSignatures(bytes);
      this.dispatchEvent(
        new CustomEvent('firma-pdf-validated', {
          detail: { fileName, signatures: this.results },
          bubbles: true,
          composed: true
        })
      );
    } catch (err) {
      this.results = [];
      this.errorMsg = err instanceof Error ? err.message : String(err);
    }
    this.renderResults();
    return this.results ?? [];
  }

  private renderResults(): void {
    const container = this.shadowRoot?.querySelector('#results');
    if (!container) return;

    if (this.errorMsg) {
      container.innerHTML = `<div class="alert alert-error">${escapeHtml(this.errorMsg)}</div>`;
      return;
    }

    if (!this.results) {
      container.innerHTML = '';
      return;
    }

    if (this.results.length === 0) {
      container.innerHTML = `<div class="alert alert-warn">No se encontraron firmas electrónicas en <strong>${escapeHtml(
        this.fileName
      )}</strong>.</div>`;
      return;
    }

    const cards = this.results.map((sig) => {
      const statusBadge = sig.valid
        ? `<span class="badge badge-ok">FIRMA VÁLIDA</span>`
        : `<span class="badge badge-bad">FIRMA INVÁLIDA</span>`;

      const integrityText = sig.integrityValid
        ? 'Íntegro (sin alteraciones)'
        : 'Alterado o no verificable';

      return `
        <div class="card" style="margin-top:12px;background:var(--firma-surface);">
          <div class="row" style="justify-content:space-between;">
            <strong>Firma #${sig.signatureIndex + 1} ${
              sig.certificate ? `— ${escapeHtml(sig.certificate.subject.commonName)}` : ''
            }</strong>
            ${statusBadge}
          </div>
          <div class="kv-grid" style="background:#fff;">
            <div class="kv-item"><span>Integridad del documento</span><strong>${integrityText}</strong></div>
            <div class="kv-item"><span>Fecha de firma</span><strong>${
              sig.signingTime ? sig.signingTime.toLocaleString() : 'No registrada'
            }</strong></div>
            <div class="kv-item"><span>Razón</span><strong>${escapeHtml(sig.reason ?? '-')}</strong></div>
            <div class="kv-item"><span>Ubicación</span><strong>${escapeHtml(sig.location ?? '-')}</strong></div>
          </div>
          ${sig.certificate ? renderCertSummaryHtml(sig.certificate) : ''}
          ${
            sig.errors.length > 0
              ? `<div class="alert alert-error">${sig.errors.map(escapeHtml).join('<br/>')}</div>`
              : ''
          }
          ${
            sig.warnings.length > 0
              ? `<div class="alert alert-warn">${sig.warnings.map(escapeHtml).join('<br/>')}</div>`
              : ''
          }
        </div>
      `;
    });

    container.innerHTML = `
      <div class="alert alert-success">
        Se encontraron <strong>${this.results.length}</strong> firma(s) en <strong>${escapeHtml(
      this.fileName
    )}</strong>.
      </div>
      ${cards.join('')}
    `;
  }

  private render(): void {
    if (!this.shadowRoot) return;
    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES}</style>
      <div class="card">
        <h3 class="title">Validar Firmas en Documento PDF</h3>
        <p class="subtitle">Inspecciona todas las firmas electrónicas incrustadas en un PDF y verifica que no haya sido alterado.</p>

        <div class="field">
          <label for="pdf-file">Seleccionar documento PDF firmado</label>
          <input id="pdf-file" type="file" accept=".pdf,application/pdf" />
        </div>

        <div id="results"></div>
      </div>
    `;

    const input = this.shadowRoot.querySelector<HTMLInputElement>('#pdf-file');
    input?.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await this.inspectPdf(bytes, file.name);
    });
  }
}

export function registerPdfValidator(): void {
  if (!customElements.get('firma-pdf-validator')) {
    customElements.define('firma-pdf-validator', FirmaPdfValidatorElement);
  }
}
