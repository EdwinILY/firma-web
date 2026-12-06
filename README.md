# firma-web

Librería agnóstica (**Angular**, **React**, **HTML/JS**) para firma electrónica de archivos PDF en navegador mediante certificados `.p12` / `.pfx`, estampa visual con código QR, validación de certificados y verificación de firmas incrustadas en documentos PDF.

## Características

- **100% client-side en navegador**: lectura de `.p12`/`.pfx`, validación de contraseña, firma criptográfica `PKCS#7` detached (SHA-256 + RSA) y verificación de integridad (`/ByteRange` + `/Contents`).
- **Estampa visual interactiva**: modal (o modo `inline`) con vista previa de páginas PDF y recuadro arrastrable para ubicar la estampa con código QR.
- **Web Components nativos**: funciona en Angular, React y cualquier proyecto web sin dependencias de framework.
- **Interfaz extensible (`SignerAdapter`)**: permite conectar adaptadores externos (por ejemplo, un agente local para tokens USB PKCS#11) sin cambiar la UI ni el flujo de firmado.

## Instalación

```bash
npm install firma-web
```

> **Nota sobre `pdfjs-dist`**: `pdfjs-dist` se declara como dependencia externa en el bundle. Si usas el visor de PDF en `<firma-sign-modal>` o `<firma-studio>` dentro de un bundler moderno (Angular/Vite/Webpack), puedes indicar la ruta del worker mediante el atributo `worker-src`:
>
> ```html
> <firma-studio worker-src="/assets/pdf.worker.min.mjs"></firma-studio>
> ```

## Uso en Angular

1. Registra los Web Components una vez (por ejemplo en `main.ts` o en el componente):

```ts
import { registerFirmaComponents } from 'firma-web';

registerFirmaComponents();
```

2. Habilita `CUSTOM_ELEMENTS_SCHEMA` en tu componente o módulo:

```ts
import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import type { FirmaSignedEventDetail } from 'firma-web';

@Component({
  selector: 'app-firma',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <!-- Interfaz completa con pestañas -->
    <firma-studio></firma-studio>

    <!-- O usar únicamente el modal de firma -->
    <button (click)="modalOpen = true">Firmar PDF</button>
    <firma-sign-modal
      [attr.open]="modalOpen ? '' : null"
      (firma-signed)="onSigned($event)"
      (firma-close)="modalOpen = false">
    </firma-sign-modal>
  `
})
export class FirmaComponent {
  modalOpen = false;

  onSigned(event: Event): void {
    const { signedPdf, fileName, certificate } =
      (event as CustomEvent<FirmaSignedEventDetail>).detail;
    console.log('PDF firmado:', fileName, 'Titular:', certificate.subject.commonName);
    // signedPdf es un Uint8Array listo para descargar o enviar al servidor
  }
}
```

## Uso en React

```tsx
import { useEffect, useRef, useState } from 'react';
import {
  registerFirmaComponents,
  type FirmaSignedEventDetail,
  type FirmaSignModalElement
} from 'firma-web';

registerFirmaComponents();

export function FirmaPage() {
  const [open, setOpen] = useState(false);
  const modalRef = useRef<FirmaSignModalElement | null>(null);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;

    const handleSigned = (e: Event) => {
      const { signedPdf, fileName, certificate } =
        (e as CustomEvent<FirmaSignedEventDetail>).detail;
      console.log('Firmado:', fileName, certificate.subject.commonName, signedPdf);
    };

    const handleClose = () => setOpen(false);

    el.addEventListener('firma-signed', handleSigned);
    el.addEventListener('firma-close', handleClose);
    return () => {
      el.removeEventListener('firma-signed', handleSigned);
      el.removeEventListener('firma-close', handleClose);
    };
  }, []);

  return (
    <div>
      <button onClick={() => setOpen(true)}>Abrir modal de firma</button>
      <firma-sign-modal ref={modalRef} open={open ? '' : undefined} />

      {/* O el panel unificado con pestañas */}
      <firma-studio />
    </div>
  );
}
```

## Web Components disponibles

| Etiqueta | Descripción | Eventos |
| --- | --- | --- |
| `<firma-studio>` | Panel con pestañas: Firmar Documento, Validar Certificado y Validar Firmas en PDF | Propaga los eventos de cada módulo |
| `<firma-sign-modal>` | Modal (o `inline`) para validar `.p12`/`.pfx`, previsualizar PDF, ubicar estampa y firmar | `firma-signed` (`FirmaSignedEventDetail`), `firma-close` |
| `<firma-cert-validator>` | Valida `.p12`/`.pfx` + contraseña y muestra titular, emisor, serial y vigencia | `firma-cert-validated` (`ValidationResult`) |
| `<firma-pdf-validator>` | Inspecciona un PDF y valida todas las firmas encontradas e integridad | `firma-pdf-validated` (`{ fileName, signatures }`) |

## Uso programático (sin UI)

```ts
import {
  P12SignerAdapter,
  signPdf,
  validateP12,
  validatePdfSignatures
} from 'firma-web';

// 1. Validar certificado .p12/.pfx
const certValidation = validateP12(p12Bytes, 'mi-password');

// 2. Firmar y estampar un PDF
const signer = P12SignerAdapter.fromBytes(p12Bytes, 'mi-password');
const signedPdf = await signPdf(pdfBytes, signer, {
  stamp: {
    page: 1,
    xRatio: 0.58,
    yRatio: 0.78,
    reason: 'Aprobación de documento',
    location: 'Quito, Ecuador',
    showQr: true
  }
});

// 3. Validar las firmas encontradas en un PDF
const signatures = await validatePdfSignatures(signedPdf);
```

## Adaptador personalizado (Token USB / PKCS#11)

Puedes implementar la interfaz `SignerAdapter` e inyectarla en `<firma-sign-modal>` o en `signPdf(...)`:

```ts
import type { SignerAdapter } from 'firma-web';

const tokenAdapter: SignerAdapter = {
  kind: 'token',
  async getCertificateInfo() {
    // Retornar CertificateInfo obtenido desde tu agente local
    throw new Error('No implementado');
  },
  async signPkcs7Detached(contentBytes, signingTime) {
    // Retornar firma DER PKCS#7 detached generada por el token
    throw new Error('No implementado');
  }
};

// Inyectar en el modal:
// await modalElement.setSignerAdapter(tokenAdapter);
```
