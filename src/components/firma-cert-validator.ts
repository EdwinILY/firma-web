import { validateP12 } from '../core/p12-signer.ts';
import type { CertificateInfo, ValidationResult } from '../types/index.ts';
import { BASE_STYLES } from './styles.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderCertSummaryHtml(cert: CertificateInfo): string {
  return `
    <div class="kv-grid">
      <div class="kv-item"><span>Titular (CN)</span><strong>${escapeHtml(cert.subject.commonName)}</strong></div>
      <div class="kv-item"><span>Identificación / RUC</span><strong>${escapeHtml(cert.subject.identification ?? cert.subject.serialNumber ?? 'No especificado')}</strong></div>
      <div class="kv-item"><span>Emisor</span><strong>${escapeHtml(cert.issuer.commonName)}</strong></div>
      <div class="kv-item"><span>Organización</span><strong>${escapeHtml(cert.subject.organization ?? cert.issuer.organization ?? '-')}</strong></div>
      <div class="kv-item"><span>Válido desde</span><strong>${cert.validFrom.toLocaleString()}</strong></div>
      <div class="kv-item"><span>Válido hasta</span><strong>${cert.validTo.toLocaleString()} (${cert.daysRemaining} días)</strong></div>
      <div class="kv-item"><span>Serial</span><strong>${escapeHtml(cert.serialHex)}</strong></div>
      <div class="kv-item"><span>Usos de clave</span><strong>${escapeHtml(cert.keyUsage.join(', ') || 'No especificado')}</strong></div>
    </div>
  `;
}

const BaseElement = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as typeof HTMLElement;

export class FirmaCertValidatorElement extends BaseElement {
  private fileBytes: Uint8Array | null = null;
  private fileName = '';
  private lastResult: ValidationResult | null = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    this.render();
  }

  private async handleValidate(): Promise<void> {
    const shadow = this.shadowRoot;
    if (!shadow) return;
    const passInput = shadow.querySelector<HTMLInputElement>('#p12-pass');
    const password = passInput?.value ?? '';

    if (!this.fileBytes) {
      this.lastResult = {
        valid: false,
        errors: ['Selecciona un archivo de firma electrónica (.p12 o .pfx).'],
        warnings: []
      };
      this.renderResult();
      return;
    }

    this.lastResult = validateP12(this.fileBytes, password);
    this.dispatchEvent(
      new CustomEvent('firma-cert-validated', {
        detail: this.lastResult,
        bubbles: true,
        composed: true
      })
    );
    this.renderResult();
  }

  private renderResult(): void {
    const container = this.shadowRoot?.querySelector('#result');
    if (!container || !this.lastResult) return;

    const r = this.lastResult;
    const parts: string[] = [];

    if (r.valid && r.certificate) {
      parts.push(
        `<div class="alert alert-success"><strong>Certificado válido y vigente</strong></div>`
      );
    } else {
      parts.push(
        `<div class="alert alert-error"><strong>Certificado inválido</strong><br/>${r.errors
          .map(escapeHtml)
          .join('<br/>')}</div>`
      );
    }

    if (r.warnings.length > 0) {
      parts.push(
        `<div class="alert alert-warn">${r.warnings.map(escapeHtml).join('<br/>')}</div>`
      );
    }

    if (r.certificate) {
      parts.push(renderCertSummaryHtml(r.certificate));
    }

    container.innerHTML = parts.join('');
  }

  private render(): void {
    if (!this.shadowRoot) return;
    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES}</style>
      <div class="card">
        <h3 class="title">Validar Certificado Digital (.p12 / .pfx)</h3>
        <p class="subtitle">Verifica la contraseña, vigencia, titular y entidad emisora de tu firma electrónica.</p>

        <div class="field">
          <label for="p12-file">Archivo de certificado (.p12 / .pfx)</label>
          <input id="p12-file" type="file" accept=".p12,.pfx" />
        </div>

        <div class="field">
          <label for="p12-pass">Contraseña del certificado</label>
          <input id="p12-pass" type="password" placeholder="Ingresa la contraseña" />
        </div>

        <div class="row">
          <button id="btn-validate" class="btn btn-primary" type="button">Validar Certificado</button>
          <span id="file-label" style="font-size:0.8rem;color:var(--firma-muted);">${escapeHtml(this.fileName)}</span>
        </div>

        <div id="result"></div>
      </div>
    `;

    const fileInput = this.shadowRoot.querySelector<HTMLInputElement>('#p12-file');
    const passInput = this.shadowRoot.querySelector<HTMLInputElement>('#p12-pass');
    const btn = this.shadowRoot.querySelector<HTMLButtonElement>('#btn-validate');
    const fileLabel = this.shadowRoot.querySelector<HTMLElement>('#file-label');

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      this.fileName = file.name;
      this.fileBytes = new Uint8Array(await file.arrayBuffer());
      if (fileLabel) fileLabel.textContent = file.name;
    });

    passInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        void this.handleValidate();
      }
    });

    btn?.addEventListener('click', () => {
      void this.handleValidate();
    });
  }
}

export function registerCertValidator(): void {
  if (!customElements.get('firma-cert-validator')) {
    customElements.define('firma-cert-validator', FirmaCertValidatorElement);
  }
}
