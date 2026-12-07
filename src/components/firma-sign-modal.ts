import * as pdfjsLib from 'pdfjs-dist';
import { P12SignerAdapter, validateP12 } from '../core/p12-signer.ts';
import { signPdf } from '../core/pdf-signer.ts';
import type {
  CertificateInfo,
  FirmaSignedEventDetail,
  SignatureStampOptions,
  SignerAdapter
} from '../types/index.ts';
import { BASE_STYLES } from './styles.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const MODAL_STYLES = `
  ${BASE_STYLES}

  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.58);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 9999;
  }

  .backdrop.hidden {
    display: none;
  }

  .modal-shell {
    background: var(--firma-bg);
    border-radius: 12px;
    width: min(980px, 100%);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 50px rgba(15, 23, 42, 0.3);
    border: 1px solid var(--firma-border);
  }

  .modal-shell.inline {
    width: 100%;
    max-height: none;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1px solid var(--firma-border);
    background: var(--firma-surface);
  }

  .modal-header h2 {
    margin: 0;
    font-size: 1.05rem;
  }

  .modal-body {
    display: grid;
    grid-template-columns: 330px 1fr;
    gap: 16px;
    padding: 16px;
    overflow-y: auto;
  }

  @media (max-width: 820px) {
    .modal-body {
      grid-template-columns: 1fr;
    }
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .preview-box {
    background: #e2e8f0;
    border: 1px solid var(--firma-border);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-height: 420px;
    overflow: auto;
  }

  .canvas-stage {
    position: relative;
    display: inline-block;
    margin: 0 auto;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    background: #fff;
    user-select: none;
    cursor: crosshair;
  }

  .canvas-stage canvas {
    display: block;
    max-width: none;
  }

  .stamp-preview {
    position: absolute;
    border: 1.5px dashed #1d4ed8;
    background: rgba(255, 255, 255, 0.92);
    border-radius: 4px;
    padding: 4px 6px;
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: grab;
    box-shadow: 0 2px 8px rgba(29, 78, 216, 0.25);
    touch-action: none;
  }

  .stamp-preview:active {
    cursor: grabbing;
  }

  .stamp-qr-mock {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    border: 1px solid #1e3a8a;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 1.5px;
    padding: 2px;
    background: #fff;
  }

  .stamp-qr-mock span {
    background: #0f172a;
    display: block;
  }

  .stamp-qr-mock span:nth-child(even) {
    background: transparent;
  }

  .stamp-text {
    font-family: 'Times New Roman', Times, serif;
    font-size: 7.5px;
    line-height: 1.15;
    color: #000000;
    overflow: hidden;
  }

  .stamp-text strong {
    display: block;
    font-size: 7.5px;
    line-height: 1.15;
    word-break: break-word;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    margin-bottom: 10px;
    gap: 8px;
    flex-wrap: wrap;
  }
`;

const BaseElement = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as typeof HTMLElement;

export class FirmaSignModalElement extends BaseElement {
  static get observedAttributes(): string[] {
    return ['open', 'inline', 'worker-src'];
  }

  private p12Bytes: Uint8Array | null = null;
  private externalAdapter: SignerAdapter | null = null;
  private activeAdapter: SignerAdapter | null = null;
  private certInfo: CertificateInfo | null = null;

  private pdfBytes: Uint8Array | null = null;
  private pdfFileName = 'documento.pdf';
  private pdfDocProxy: pdfjsLib.PDFDocumentProxy | null = null;
  private currentPage = 1;
  private totalPages = 0;
  private zoom = 1;

  private xRatio = 0.58;
  private yRatio = 0.78;
  private stampWidth = 115;
  private stampHeight = 32;
  private pagePdfWidth = 595;
  private pagePdfHeight = 842;

  private lastSignedPdf: Uint8Array | null = null;
  private isSigning = false;
  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    const workerSrc = this.getAttribute('worker-src');
    if (workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
    }
    this.render();
  }

  attributeChangedCallback(name: string): void {
    if (name === 'worker-src') {
      const workerSrc = this.getAttribute('worker-src');
      if (workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
      }
    }
    if (this.shadowRoot && this.shadowRoot.innerHTML) {
      this.syncVisibility();
    }
  }

  get open(): boolean {
    return this.hasAttribute('open');
  }

  set open(val: boolean) {
    if (val) this.setAttribute('open', '');
    else this.removeAttribute('open');
  }

  openModal(): void {
    this.open = true;
  }

  closeModal(): void {
    this.open = false;
    this.dispatchEvent(new CustomEvent('firma-close', { bubbles: true, composed: true }));
  }

  /**
   * Permite inyectar un adaptador personalizado (por ejemplo, un Token USB PKCS#11)
   * en lugar de cargar un archivo .p12/.pfx.
   */
  async setSignerAdapter(adapter: SignerAdapter): Promise<void> {
    this.externalAdapter = adapter;
    this.activeAdapter = adapter;
    this.certInfo = await adapter.getCertificateInfo();
    this.updateCertStatus(`Conectado (${adapter.kind}): ${this.certInfo.subject.commonName}`, true);
    this.updateStampPreviewText();
    this.updateSignButtonState();
  }

  async loadPdfBytes(bytes: Uint8Array, fileName = 'documento.pdf'): Promise<void> {
    this.pdfBytes = bytes;
    this.pdfFileName = fileName;
    this.lastSignedPdf = null;
    this.currentPage = 1;
    this.updateDownloadButton();

    const loadingTask = pdfjsLib.getDocument({
      data: bytes.slice(),
      isEvalSupported: false
    });
    this.pdfDocProxy = await loadingTask.promise;
    this.totalPages = this.pdfDocProxy.numPages;
    await this.renderPdfPage();
    this.updateSignButtonState();
  }

  private syncVisibility(): void {
    const backdrop = this.shadowRoot?.querySelector<HTMLElement>('.backdrop');
    const shell = this.shadowRoot?.querySelector<HTMLElement>('.modal-shell');
    const isInline = this.hasAttribute('inline');
    if (isInline) {
      backdrop?.classList.remove('hidden', 'backdrop');
      shell?.classList.add('inline');
    } else if (backdrop) {
      backdrop.classList.toggle('hidden', !this.open);
      shell?.classList.remove('inline');
    }
  }

  private handleValidateCert(): void {
    const pass = this.shadowRoot?.querySelector<HTMLInputElement>('#p12-pass')?.value ?? '';
    if (!this.p12Bytes) {
      this.updateCertStatus('Selecciona un archivo .p12 o .pfx primero.', false);
      return;
    }
    const validation = validateP12(this.p12Bytes, pass);
    if (!validation.valid || !validation.certificate) {
      this.activeAdapter = null;
      this.certInfo = null;
      this.updateCertStatus(validation.errors.join(' '), false);
      this.updateSignButtonState();
      return;
    }

    this.activeAdapter = P12SignerAdapter.fromBytes(this.p12Bytes, pass);
    this.certInfo = validation.certificate;
    const warn = validation.warnings.length ? ` (${validation.warnings[0]})` : '';
    this.updateCertStatus(
      `Válido: ${this.certInfo.subject.commonName} — Vigente hasta ${this.certInfo.validTo.toLocaleDateString()}${warn}`,
      true
    );
    this.updateStampPreviewText();
    this.updateSignButtonState();
  }

  private updateCertStatus(message: string, ok: boolean): void {
    const el = this.shadowRoot?.querySelector<HTMLElement>('#cert-status');
    if (!el) return;
    el.className = `alert ${ok ? 'alert-success' : 'alert-error'}`;
    el.textContent = message;
    el.style.display = 'block';
  }

  private updateSignStatus(message: string, ok: boolean): void {
    const el = this.shadowRoot?.querySelector<HTMLElement>('#sign-status');
    if (!el) return;
    el.className = `alert ${ok ? 'alert-success' : 'alert-error'}`;
    el.textContent = message;
    el.style.display = 'block';
  }

  private updateSignButtonState(): void {
    const btn = this.shadowRoot?.querySelector<HTMLButtonElement>('#btn-sign');
    if (!btn) return;
    btn.disabled = this.isSigning || !this.activeAdapter || !this.pdfBytes;
  }

  private updateDownloadButton(): void {
    const btn = this.shadowRoot?.querySelector<HTMLButtonElement>('#btn-download');
    if (!btn) return;
    btn.style.display = this.lastSignedPdf ? 'inline-flex' : 'none';
  }

  private async renderPdfPage(): Promise<void> {
    if (!this.pdfDocProxy || !this.shadowRoot) return;
    const page = await this.pdfDocProxy.getPage(this.currentPage);
    const unscaled = page.getViewport({ scale: 1 });
    this.pagePdfWidth = unscaled.width;
    this.pagePdfHeight = unscaled.height;

    const targetWidth = 520 * this.zoom;
    const scale = targetWidth / unscaled.width;
    const viewport = page.getViewport({ scale });

    const canvas = this.shadowRoot.querySelector<HTMLCanvasElement>('#pdf-canvas');
    const stage = this.shadowRoot.querySelector<HTMLElement>('#canvas-stage');
    const emptyHint = this.shadowRoot.querySelector<HTMLElement>('#empty-preview');
    const pageInfo = this.shadowRoot.querySelector<HTMLElement>('#page-info');
    const prevBtn = this.shadowRoot.querySelector<HTMLButtonElement>('#btn-prev');
    const nextBtn = this.shadowRoot.querySelector<HTMLButtonElement>('#btn-next');
    const zoomOutBtn = this.shadowRoot.querySelector<HTMLButtonElement>('#btn-zoom-out');
    const zoomInBtn = this.shadowRoot.querySelector<HTMLButtonElement>('#btn-zoom-in');
    const zoomResetBtn = this.shadowRoot.querySelector<HTMLButtonElement>('#btn-zoom-reset');

    if (!canvas || !stage) return;
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    const ctx = canvas.getContext('2d');
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    if (emptyHint) emptyHint.style.display = 'none';
    stage.style.display = 'inline-block';
    if (pageInfo) pageInfo.textContent = `Página ${this.currentPage} de ${this.totalPages}`;
    if (prevBtn) prevBtn.disabled = this.currentPage <= 1;
    if (nextBtn) nextBtn.disabled = this.currentPage >= this.totalPages;
    if (zoomOutBtn) zoomOutBtn.disabled = this.zoom <= 0.5;
    if (zoomInBtn) zoomInBtn.disabled = this.zoom >= 2.5;
    if (zoomResetBtn) {
      zoomResetBtn.disabled = false;
      zoomResetBtn.textContent = `${Math.round(this.zoom * 100)}%`;
    }

    this.positionStampOverlay();
  }

  private async setZoom(nextZoom: number): Promise<void> {
    const clamped = Math.max(0.5, Math.min(2.5, Math.round(nextZoom * 100) / 100));
    if (clamped === this.zoom) return;
    this.zoom = clamped;
    await this.renderPdfPage();
  }

  private positionStampOverlay(): void {
    const canvas = this.shadowRoot?.querySelector<HTMLCanvasElement>('#pdf-canvas');
    const stampEl = this.shadowRoot?.querySelector<HTMLElement>('#stamp-preview');
    if (!canvas || !stampEl || canvas.width === 0) return;

    const scaleX = canvas.clientWidth / this.pagePdfWidth;
    const scaleY = canvas.clientHeight / this.pagePdfHeight;

    const wPx = this.stampWidth * scaleX;
    const hPx = this.stampHeight * scaleY;
    const maxLeft = Math.max(0, canvas.clientWidth - wPx);
    const maxTop = Math.max(0, canvas.clientHeight - hPx);

    const left = Math.max(0, Math.min(maxLeft, this.xRatio * canvas.clientWidth));
    const top = Math.max(0, Math.min(maxTop, this.yRatio * canvas.clientHeight));

    stampEl.style.width = `${wPx}px`;
    stampEl.style.height = `${hPx}px`;
    stampEl.style.left = `${left}px`;
    stampEl.style.top = `${top}px`;

    const qrMock = stampEl.querySelector<HTMLElement>('.stamp-qr-mock');
    const stampCn = stampEl.querySelector<HTMLElement>('#stamp-cn');
    if (qrMock) {
      const qrPx = Math.max(12, Math.round(hPx * 0.78));
      qrMock.style.width = `${qrPx}px`;
      qrMock.style.height = `${qrPx}px`;
    }
    if (stampCn) {
      stampCn.style.fontSize = `${Math.max(5.5, 6.5 * this.zoom).toFixed(1)}px`;
    }
  }

  private updateStampPreviewText(): void {
    const nameEl = this.shadowRoot?.querySelector<HTMLElement>('#stamp-cn');
    if (nameEl) {
      nameEl.textContent = this.certInfo?.subject.commonName ?? 'Vista previa de firma';
    }
  }

  private async handleSign(): Promise<void> {
    if (!this.activeAdapter || !this.pdfBytes || !this.certInfo) return;
    this.isSigning = true;
    this.updateSignButtonState();

    try {
      const reason =
        this.shadowRoot?.querySelector<HTMLInputElement>('#sign-reason')?.value.trim() ||
        undefined;
      const location =
        this.shadowRoot?.querySelector<HTMLInputElement>('#sign-location')?.value.trim() ||
        undefined;

      const stamp: SignatureStampOptions = {
        page: this.currentPage,
        xRatio: this.xRatio,
        yRatio: this.yRatio,
        width: this.stampWidth,
        height: this.stampHeight,
        reason,
        location,
        showQr: true,
        signingTime: new Date()
      };

      const signedPdf = await signPdf(this.pdfBytes, this.activeAdapter, { stamp });
      this.lastSignedPdf = signedPdf;

      const outName = this.pdfFileName.replace(/\.pdf$/i, '') + '_firmado.pdf';
      this.updateSignStatus(`Documento firmado correctamente (${outName}).`, true);
      this.updateDownloadButton();

      const detail: FirmaSignedEventDetail = {
        signedPdf,
        fileName: outName,
        certificate: this.certInfo,
        stamp
      };
      this.dispatchEvent(
        new CustomEvent('firma-signed', { detail, bubbles: true, composed: true })
      );
    } catch (err) {
      this.updateSignStatus(
        err instanceof Error ? err.message : 'Error al firmar el documento.',
        false
      );
    } finally {
      this.isSigning = false;
      this.updateSignButtonState();
    }
  }

  private downloadSignedPdf(): void {
    if (!this.lastSignedPdf) return;
    const blob = new Blob([this.lastSignedPdf.slice()], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this.pdfFileName.replace(/\.pdf$/i, '') + '_firmado.pdf';
    a.click();
    URL.revokeObjectURL(url);
  }

  private render(): void {
    if (!this.shadowRoot) return;
    const isInline = this.hasAttribute('inline');

    this.shadowRoot.innerHTML = `
      <style>${MODAL_STYLES}</style>
      <div class="${isInline ? '' : `backdrop ${this.open ? '' : 'hidden'}`}">
        <div class="modal-shell ${isInline ? 'inline' : ''}">
          <div class="modal-header">
            <h2>Firmar Documento PDF</h2>
            ${
              isInline
                ? ''
                : '<button id="btn-close" class="btn btn-secondary" type="button">Cerrar</button>'
            }
          </div>

          <div class="modal-body">
            <div class="panel">
              ${
                this.externalAdapter
                  ? ''
                  : `
                <div class="field">
                  <label for="p12-file">1. Certificado (.p12 / .pfx)</label>
                  <input id="p12-file" type="file" accept=".p12,.pfx" />
                </div>
                <div class="field">
                  <label for="p12-pass">Contraseña del certificado</label>
                  <input id="p12-pass" type="password" placeholder="Contraseña" />
                </div>
                <button id="btn-validate-cert" class="btn btn-secondary" type="button">
                  Validar Certificado
                </button>
              `
              }
              <div id="cert-status" style="display:none;"></div>

              <hr style="border:none;border-top:1px solid var(--firma-border);width:100%;margin:4px 0;" />

              <div class="field">
                <label for="pdf-file">2. Documento PDF a firmar</label>
                <input id="pdf-file" type="file" accept=".pdf,application/pdf" />
              </div>

              <div class="field">
                <label for="sign-reason">Razón (opcional)</label>
                <input id="sign-reason" type="text" placeholder="Ej. Aprobación de documento" />
              </div>

              <div class="field">
                <label for="sign-location">Ubicación (opcional)</label>
                <input id="sign-location" type="text" placeholder="Ej. Quito, Ecuador" />
              </div>

              <button id="btn-sign" class="btn btn-primary" type="button" disabled>
                Estampar y Firmar PDF
              </button>
              <button id="btn-download" class="btn btn-secondary" type="button" style="display:none;">
                Descargar PDF Firmado
              </button>
              <div id="sign-status" style="display:none;"></div>
            </div>

            <div class="preview-box">
              <div class="toolbar">
                <div class="row">
                  <button id="btn-prev" class="btn btn-secondary" type="button" disabled>Anterior</button>
                  <span id="page-info" style="font-size:0.85rem;font-weight:600;">Sin PDF</span>
                  <button id="btn-next" class="btn btn-secondary" type="button" disabled>Siguiente</button>
                </div>
                <div class="row">
                  <button id="btn-zoom-out" class="btn btn-secondary" type="button" disabled title="Alejar">-</button>
                  <button id="btn-zoom-reset" class="btn btn-secondary" type="button" disabled title="Restablecer zoom">100%</button>
                  <button id="btn-zoom-in" class="btn btn-secondary" type="button" disabled title="Acercar">+</button>
                </div>
                <span style="font-size:0.78rem;color:var(--firma-muted);">
                  Arrastra o haz clic en la página para ubicar la estampa (Ctrl+rueda para zoom)
                </span>
              </div>

              <div id="empty-preview" style="margin:auto;color:var(--firma-muted);font-size:0.9rem;">
                Selecciona un PDF para previsualizar y ubicar tu firma.
              </div>

              <div id="canvas-stage" class="canvas-stage" style="display:none;">
                <canvas id="pdf-canvas"></canvas>
                <div id="stamp-preview" class="stamp-preview">
                  <div class="stamp-qr-mock">
                    <span></span><span></span><span></span>
                    <span></span><span></span><span></span>
                    <span></span><span></span><span></span>
                  </div>
                  <div class="stamp-text">
                    <strong id="stamp-cn">${escapeHtml(
                      this.certInfo?.subject.commonName ?? 'Vista previa'
                    )}</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    const s = this.shadowRoot;
    if (!s) return;

    s.querySelector('#btn-close')?.addEventListener('click', () => this.closeModal());

    const p12Input = s.querySelector<HTMLInputElement>('#p12-file');
    p12Input?.addEventListener('change', async () => {
      const f = p12Input.files?.[0];
      if (!f) return;
      this.p12Bytes = new Uint8Array(await f.arrayBuffer());
    });

    s.querySelector('#btn-validate-cert')?.addEventListener('click', () =>
      this.handleValidateCert()
    );
    s.querySelector('#p12-pass')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') this.handleValidateCert();
    });

    const pdfInput = s.querySelector<HTMLInputElement>('#pdf-file');
    pdfInput?.addEventListener('change', async () => {
      const f = pdfInput.files?.[0];
      if (!f) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      await this.loadPdfBytes(bytes, f.name);
    });

    s.querySelector('#btn-prev')?.addEventListener('click', async () => {
      if (this.currentPage > 1) {
        this.currentPage--;
        await this.renderPdfPage();
      }
    });

    s.querySelector('#btn-next')?.addEventListener('click', async () => {
      if (this.currentPage < this.totalPages) {
        this.currentPage++;
        await this.renderPdfPage();
      }
    });

    s.querySelector('#btn-zoom-out')?.addEventListener('click', () => {
      void this.setZoom(this.zoom - 0.25);
    });
    s.querySelector('#btn-zoom-in')?.addEventListener('click', () => {
      void this.setZoom(this.zoom + 0.25);
    });
    s.querySelector('#btn-zoom-reset')?.addEventListener('click', () => {
      void this.setZoom(1);
    });
    s.querySelector<HTMLElement>('.preview-box')?.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey || !this.pdfDocProxy) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.25 : -0.25;
        void this.setZoom(this.zoom + delta);
      },
      { passive: false }
    );

    s.querySelector('#btn-sign')?.addEventListener('click', () => void this.handleSign());
    s.querySelector('#btn-download')?.addEventListener('click', () =>
      this.downloadSignedPdf()
    );

    // Drag & click para posicionar la estampa visual
    const stage = s.querySelector<HTMLElement>('#canvas-stage');
    const canvas = s.querySelector<HTMLCanvasElement>('#pdf-canvas');
    const stampEl = s.querySelector<HTMLElement>('#stamp-preview');

    stampEl?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.dragging = true;
      const rect = stampEl.getBoundingClientRect();
      this.dragOffsetX = e.clientX - rect.left;
      this.dragOffsetY = e.clientY - rect.top;
      stampEl.setPointerCapture(e.pointerId);
    });

    stampEl?.addEventListener('pointermove', (e) => {
      if (!this.dragging || !canvas) return;
      const cRect = canvas.getBoundingClientRect();
      const left = e.clientX - cRect.left - this.dragOffsetX;
      const top = e.clientY - cRect.top - this.dragOffsetY;
      this.xRatio = Math.max(0, Math.min(1, left / cRect.width));
      this.yRatio = Math.max(0, Math.min(1, top / cRect.height));
      this.positionStampOverlay();
    });

    stampEl?.addEventListener('pointerup', () => {
      this.dragging = false;
    });

    stage?.addEventListener('click', (e) => {
      if (!canvas || e.target === stampEl || stampEl?.contains(e.target as Node)) return;
      const cRect = canvas.getBoundingClientRect();
      const sRect = stampEl?.getBoundingClientRect();
      const halfW = (sRect?.width ?? 100) / 2;
      const halfH = (sRect?.height ?? 32) / 2;
      this.xRatio = Math.max(0, Math.min(1, (e.clientX - cRect.left - halfW) / cRect.width));
      this.yRatio = Math.max(0, Math.min(1, (e.clientY - cRect.top - halfH) / cRect.height));
      this.positionStampOverlay();
    });
  }
}

export function registerSignModal(): void {
  if (!customElements.get('firma-sign-modal')) {
    customElements.define('firma-sign-modal', FirmaSignModalElement);
  }
}
