export * from './types/index.ts';
export {
  P12SignerAdapter,
  parseP12,
  validateP12,
  buildCertificateInfo,
  extractSubject
} from './core/p12-signer.ts';
export { signPdf } from './core/pdf-signer.ts';
export { validatePdfSignatures } from './core/pdf-validator.ts';

export {
  FirmaCertValidatorElement,
  registerCertValidator
} from './components/firma-cert-validator.ts';
export {
  FirmaPdfValidatorElement,
  registerPdfValidator
} from './components/firma-pdf-validator.ts';
export {
  FirmaSignModalElement,
  registerSignModal
} from './components/firma-sign-modal.ts';
export {
  FirmaStudioElement,
  registerFirmaStudio
} from './components/firma-studio.ts';

import { registerCertValidator } from './components/firma-cert-validator.ts';
import { registerPdfValidator } from './components/firma-pdf-validator.ts';
import { registerSignModal } from './components/firma-sign-modal.ts';
import { registerFirmaStudio } from './components/firma-studio.ts';

/**
 * Registra todos los Web Components (<firma-sign-modal>, <firma-cert-validator>,
 * <firma-pdf-validator> y <firma-studio>) para usarlos en Angular, React o HTML.
 */
export function registerFirmaComponents(): void {
  registerSignModal();
  registerCertValidator();
  registerPdfValidator();
  registerFirmaStudio();
}
