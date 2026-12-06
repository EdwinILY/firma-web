import { registerCertValidator } from './firma-cert-validator.ts';
import { registerPdfValidator } from './firma-pdf-validator.ts';
import { registerSignModal } from './firma-sign-modal.ts';
import { BASE_STYLES } from './styles.ts';

type StudioTab = 'sign' | 'cert' | 'pdf';

const BaseElement = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as typeof HTMLElement;

export class FirmaStudioElement extends BaseElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    registerSignModal();
    registerCertValidator();
    registerPdfValidator();
    this.render();
  }

  private switchTab(tab: StudioTab): void {
    const s = this.shadowRoot;
    if (!s) return;

    s.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    s.querySelectorAll<HTMLElement>('.tab-panel').forEach((panel) => {
      panel.style.display = panel.dataset.tab === tab ? 'block' : 'none';
    });
  }

  private render(): void {
    if (!this.shadowRoot) return;
    const workerSrc = this.getAttribute('worker-src') ?? '';

    this.shadowRoot.innerHTML = `
      <style>
        ${BASE_STYLES}
        .tabs {
          display: flex;
          gap: 8px;
          margin-bottom: 14px;
          border-bottom: 1px solid var(--firma-border);
          padding-bottom: 10px;
          flex-wrap: wrap;
        }
        .tab-btn {
          padding: 8px 14px;
          border-radius: 7px;
          border: 1px solid var(--firma-border);
          background: var(--firma-surface);
          color: var(--firma-text);
          font-weight: 600;
          font-size: 0.875rem;
          cursor: pointer;
        }
        .tab-btn.active {
          background: var(--firma-primary);
          color: #fff;
          border-color: var(--firma-primary);
        }
      </style>
      <div>
        <div class="tabs">
          <button class="tab-btn active" data-tab="sign" type="button">Firmar Documento</button>
          <button class="tab-btn" data-tab="cert" type="button">Validar Certificado</button>
          <button class="tab-btn" data-tab="pdf" type="button">Validar Firmas en PDF</button>
        </div>

        <div class="tab-panel" data-tab="sign">
          <firma-sign-modal inline ${workerSrc ? `worker-src="${workerSrc}"` : ''}></firma-sign-modal>
        </div>
        <div class="tab-panel" data-tab="cert" style="display:none;">
          <firma-cert-validator></firma-cert-validator>
        </div>
        <div class="tab-panel" data-tab="pdf" style="display:none;">
          <firma-pdf-validator></firma-pdf-validator>
        </div>
      </div>
    `;

    this.shadowRoot.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchTab((btn.dataset.tab as StudioTab) ?? 'sign');
      });
    });
  }
}

export function registerFirmaStudio(): void {
  if (!customElements.get('firma-studio')) {
    customElements.define('firma-studio', FirmaStudioElement);
  }
}
