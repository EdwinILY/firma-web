export interface CertificateSubject {
  commonName: string;
  organization?: string;
  organizationalUnit?: string;
  country?: string;
  locality?: string;
  state?: string;
  serialNumber?: string;
  identification?: string;
  email?: string;
}

export interface CertificateInfo {
  subject: CertificateSubject;
  issuer: CertificateSubject;
  serialHex: string;
  validFrom: Date;
  validTo: Date;
  isExpired: boolean;
  isNotYetValid: boolean;
  isValidNow: boolean;
  daysRemaining: number;
  fingerprintSha256: string;
  keyUsage: string[];
  rawPem: string;
}

export interface ValidationResult {
  valid: boolean;
  certificate?: CertificateInfo;
  errors: string[];
  warnings: string[];
}

/**
 * Interfaz extensible para proveedores de firma (.p12/.pfx en navegador,
 * o un futuro adaptador para token USB PKCS#11 mediante puente local).
 */
export interface SignerAdapter {
  readonly kind: 'p12' | 'token' | string;
  getCertificateInfo(): Promise<CertificateInfo>;
  signPkcs7Detached(contentBytes: Uint8Array, signingTime?: Date): Promise<Uint8Array>;
}

export interface SignatureStampOptions {
  /** Número de página (base 1). */
  page: number;
  /** Coordenada X normalizada (0..1) desde el borde izquierdo de la página. */
  xRatio: number;
  /** Coordenada Y normalizada (0..1) desde el borde superior de la página. */
  yRatio: number;
  /** Ancho de la estampa en puntos PDF (por defecto ~148). */
  width?: number;
  /** Alto de la estampa en puntos PDF (por defecto ~44). */
  height?: number;
  /** Razón de la firma (ej. "Aprobación", "Firma electrónica"). */
  reason?: string;
  /** Ubicación (ej. "Quito, Ecuador"). */
  location?: string;
  /** Mostrar código QR en la estampa visual. */
  showQr?: boolean;
  /** Fecha/hora de firma a estampar (por defecto Date.now()). */
  signingTime?: Date;
}

export interface SignPdfOptions {
  stamp?: SignatureStampOptions;
  /** Tamaño reservado en bytes para el bloque PKCS#7 (por defecto 8192). */
  signatureLength?: number;
  /** Nombre del campo de firma en el PDF. */
  fieldName?: string;
}

export interface PdfSignatureValidationResult {
  signatureIndex: number;
  fieldName?: string;
  reason?: string;
  location?: string;
  signingTime?: Date;
  byteRange: [number, number, number, number];
  /** Indica si el hash del documento coincide exactamente con el firmado en PKCS#7. */
  integrityValid: boolean;
  /** Indica si el certificado estaba vigente al momento de la firma (o actualmente si no hay fecha). */
  certificateValid: boolean;
  /** Indica si la firma es válida globalmente (integridad + estructura + vigencia). */
  valid: boolean;
  certificate?: CertificateInfo;
  errors: string[];
  warnings: string[];
}

export interface FirmaSignedEventDetail {
  signedPdf: Uint8Array;
  fileName: string;
  certificate: CertificateInfo;
  stamp: SignatureStampOptions;
}
