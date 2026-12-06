import forge from 'node-forge';
import type {
  CertificateInfo,
  CertificateSubject,
  SignerAdapter,
  ValidationResult
} from '../types/index.ts';

export function uint8ToBinaryString(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return parts.join('');
}

export function binaryStringToUint8(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function getAttrValue(
  attrs: forge.pki.CertificateField[],
  names: string[]
): string | undefined {
  for (const attr of attrs) {
    const shortName = attr.shortName ?? '';
    const name = attr.name ?? '';
    const type = attr.type ?? '';
    if (
      names.includes(shortName) ||
      names.includes(name) ||
      names.includes(type)
    ) {
      if (typeof attr.value === 'string' && attr.value.trim()) {
        return attr.value.trim();
      }
    }
  }
  return undefined;
}

function extractEcuadorianId(attrs: forge.pki.CertificateField[]): string | undefined {
  // OIDs comunes de CAs ecuatorianas (BCE, Security Data, ANF, CJ, Uanataca)
  const knownOids = [
    '1.3.6.1.4.1.37947.3.1',
    '1.3.6.1.4.1.37746.3.1',
    '1.3.6.1.4.1.37746.3.2',
    '1.3.6.1.4.1.18332.1.1',
    '2.5.4.5' // serialNumber
  ];
  const byOid = getAttrValue(attrs, knownOids);
  if (byOid) {
    const match = byOid.match(/\b\d{10,13}\b/);
    if (match) return match[0];
    return byOid;
  }
  for (const attr of attrs) {
    if (typeof attr.value === 'string') {
      const match = attr.value.match(/\b\d{10}(\d{3})?\b/);
      if (match && (attr.shortName === 'serialNumber' || (attr.type ?? '').startsWith('1.3.6.1.4.1.'))) {
        return match[0];
      }
    }
  }
  return undefined;
}

export function extractSubject(attrs: forge.pki.CertificateField[]): CertificateSubject {
  return {
    commonName: getAttrValue(attrs, ['CN', 'commonName']) ?? 'Desconocido',
    organization: getAttrValue(attrs, ['O', 'organizationName']),
    organizationalUnit: getAttrValue(attrs, ['OU', 'organizationalUnitName']),
    country: getAttrValue(attrs, ['C', 'countryName']),
    locality: getAttrValue(attrs, ['L', 'localityName']),
    state: getAttrValue(attrs, ['ST', 'stateOrProvinceName']),
    serialNumber: getAttrValue(attrs, ['serialNumber', '2.5.4.5']),
    identification: extractEcuadorianId(attrs),
    email: getAttrValue(attrs, ['E', 'emailAddress', '1.2.840.113549.1.9.1'])
  };
}

export function buildCertificateInfo(
  cert: forge.pki.Certificate,
  referenceDate: Date = new Date()
): CertificateInfo {
  const validFrom = new Date(cert.validity.notBefore.getTime());
  const validTo = new Date(cert.validity.notAfter.getTime());
  const nowMs = referenceDate.getTime();
  const isExpired = nowMs > validTo.getTime();
  const isNotYetValid = nowMs < validFrom.getTime();
  const isValidNow = !isExpired && !isNotYetValid;
  const daysRemaining = Math.ceil((validTo.getTime() - nowMs) / (1000 * 60 * 60 * 24));

  const derBytes = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const md = forge.md.sha256.create();
  md.update(derBytes);
  const fingerprintSha256 = md.digest().toHex().toUpperCase();

  const keyUsageExt = cert.getExtension('keyUsage') as Record<string, unknown> | null;
  const keyUsage: string[] = [];
  if (keyUsageExt) {
    const flags = [
      'digitalSignature',
      'nonRepudiation',
      'keyEncipherment',
      'dataEncipherment',
      'keyAgreement',
      'keyCertSign',
      'cRLSign'
    ];
    for (const flag of flags) {
      if (keyUsageExt[flag] === true) {
        keyUsage.push(flag);
      }
    }
  }

  return {
    subject: extractSubject(cert.subject.attributes),
    issuer: extractSubject(cert.issuer.attributes),
    serialHex: cert.serialNumber.toUpperCase(),
    validFrom,
    validTo,
    isExpired,
    isNotYetValid,
    isValidNow,
    daysRemaining,
    fingerprintSha256,
    keyUsage,
    rawPem: forge.pki.certificateToPem(cert)
  };
}

export interface ParsedP12 {
  privateKey: forge.pki.rsa.PrivateKey;
  certificate: forge.pki.Certificate;
  caChain: forge.pki.Certificate[];
  certificateInfo: CertificateInfo;
}

export function parseP12(
  p12Bytes: ArrayBuffer | Uint8Array,
  password: string
): ParsedP12 {
  const bytes = p12Bytes instanceof Uint8Array ? p12Bytes : new Uint8Array(p12Bytes);
  if (bytes.length === 0) {
    throw new Error('El archivo de certificado (.p12/.pfx) está vacío.');
  }

  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const derBuffer = forge.util.createBuffer(uint8ToBinaryString(bytes), 'raw');
    const asn1 = forge.asn1.fromDer(derBuffer);
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/invalid password|mac could not be verified|pkcs#12/i.test(msg)) {
      throw new Error('Contraseña incorrecta o archivo .p12/.pfx inválido.');
    }
    throw new Error(`No se pudo leer el certificado .p12/.pfx: ${msg}`);
  }

  const shroudedBags =
    p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] ?? [];
  const plainKeyBags =
    p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? [];

  const keyBag = shroudedBags[0] ?? plainKeyBags[0];
  if (!keyBag || !keyBag.key) {
    throw new Error('No se encontró una clave privada dentro del archivo .p12/.pfx.');
  }
  const privateKey = keyBag.key as forge.pki.rsa.PrivateKey;

  const certBags =
    p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const certs = certBags
    .map((bag) => bag.cert)
    .filter((c): c is forge.pki.Certificate => Boolean(c));

  if (certs.length === 0) {
    throw new Error('No se encontró ningún certificado X.509 en el archivo .p12/.pfx.');
  }

  // Intentar emparejar el certificado que corresponde a la clave privada
  let leafCert = certs[0];
  const privModulus = (privateKey as unknown as { n?: { toString(radix: number): string } }).n?.toString(16);
  if (privModulus) {
    const matched = certs.find((c) => {
      const pub = c.publicKey as forge.pki.rsa.PublicKey;
      return pub?.n?.toString(16) === privModulus;
    });
    if (matched) {
      leafCert = matched;
    }
  }

  const caChain = certs.filter((c) => c !== leafCert);
  const certificateInfo = buildCertificateInfo(leafCert);

  return {
    privateKey,
    certificate: leafCert,
    caChain,
    certificateInfo
  };
}

export function validateP12(
  p12Bytes: ArrayBuffer | Uint8Array,
  password: string
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    const { certificateInfo } = parseP12(p12Bytes, password);

    if (certificateInfo.isExpired) {
      errors.push(
        `El certificado expiró el ${certificateInfo.validTo.toLocaleDateString()}.`
      );
    } else if (certificateInfo.isNotYetValid) {
      errors.push(
        `El certificado aún no es válido (inicia el ${certificateInfo.validFrom.toLocaleDateString()}).`
      );
    } else if (certificateInfo.daysRemaining <= 30) {
      warnings.push(
        `El certificado está próximo a vencer (${certificateInfo.daysRemaining} días restantes).`
      );
    }

    if (
      certificateInfo.keyUsage.length > 0 &&
      !certificateInfo.keyUsage.includes('digitalSignature') &&
      !certificateInfo.keyUsage.includes('nonRepudiation')
    ) {
      warnings.push(
        'El certificado no declara uso explícito de firma digital (digitalSignature / nonRepudiation).'
      );
    }

    return {
      valid: errors.length === 0,
      certificate: certificateInfo,
      errors,
      warnings
    };
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return {
      valid: false,
      errors,
      warnings
    };
  }
}

export class P12SignerAdapter implements SignerAdapter {
  readonly kind = 'p12' as const;
  private readonly parsed: ParsedP12;

  private constructor(parsed: ParsedP12) {
    this.parsed = parsed;
  }

  static fromBytes(
    p12Bytes: ArrayBuffer | Uint8Array,
    password: string
  ): P12SignerAdapter {
    const parsed = parseP12(p12Bytes, password);
    return new P12SignerAdapter(parsed);
  }

  static async fromFile(file: Blob, password: string): Promise<P12SignerAdapter> {
    const buffer = await file.arrayBuffer();
    return P12SignerAdapter.fromBytes(buffer, password);
  }

  async getCertificateInfo(): Promise<CertificateInfo> {
    return this.parsed.certificateInfo;
  }

  async signPkcs7Detached(
    contentBytes: Uint8Array,
    signingTime: Date = new Date()
  ): Promise<Uint8Array> {
    const p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(uint8ToBinaryString(contentBytes), 'raw');

    p7.addCertificate(this.parsed.certificate);
    for (const ca of this.parsed.caChain) {
      p7.addCertificate(ca);
    }

    p7.addSigner({
      key: this.parsed.privateKey,
      certificate: this.parsed.certificate,
      digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        {
          type: forge.pki.oids.contentType,
          value: forge.pki.oids.data
        },
        {
          type: forge.pki.oids.messageDigest
        },
        {
          type: forge.pki.oids.signingTime,
          value: signingTime as unknown as string
        }
      ]
    });

    p7.sign({ detached: true });

    const asn1 = p7.toAsn1();
    const der = forge.asn1.toDer(asn1).getBytes();
    return binaryStringToUint8(der);
  }
}
