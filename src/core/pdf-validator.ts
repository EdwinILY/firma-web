import forge from 'node-forge';
import type {
  CertificateInfo,
  PdfSignatureValidationResult
} from '../types/index.ts';
import {
  binaryStringToUint8,
  buildCertificateInfo,
  uint8ToBinaryString
} from './p12-signer.ts';

function hexToUint8(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Recorta el relleno de ceros (0x00) al final de un bloque DER leyendo
 * la longitud exacta de la secuencia ASN.1 raíz.
 */
function trimDerSequence(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 2 || bytes[0] !== 0x30) {
    return bytes;
  }
  const lenByte = bytes[1];
  let headerLen = 2;
  let contentLen = 0;

  if ((lenByte & 0x80) === 0) {
    contentLen = lenByte;
  } else {
    const numOctets = lenByte & 0x7f;
    if (numOctets === 0 || numOctets > 4 || 2 + numOctets > bytes.length) {
      return bytes;
    }
    headerLen = 2 + numOctets;
    for (let i = 0; i < numOctets; i++) {
      contentLen = (contentLen << 8) | bytes[2 + i];
    }
  }

  const totalLen = headerLen + contentLen;
  if (totalLen > 0 && totalLen <= bytes.length) {
    return bytes.subarray(0, totalLen);
  }
  return bytes;
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function parsePdfDateString(raw?: string): Date | undefined {
  if (!raw) return undefined;
  const m = raw.match(
    /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}'?\d{2}'?)?/
  );
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2] ?? '01') - 1;
  const day = Number(m[3] ?? '01');
  const hour = Number(m[4] ?? '00');
  const min = Number(m[5] ?? '00');
  const sec = Number(m[6] ?? '00');
  return new Date(Date.UTC(year, month, day, hour, min, sec));
}

function getDigestAlgorithm(oid: string): forge.md.MessageDigest {
  switch (oid) {
    case forge.pki.oids.sha256:
    case '2.16.840.1.101.3.4.2.1':
      return forge.md.sha256.create();
    case forge.pki.oids.sha384:
    case '2.16.840.1.101.3.4.2.2':
      return forge.md.sha384.create();
    case forge.pki.oids.sha512:
    case '2.16.840.1.101.3.4.2.3':
      return forge.md.sha512.create();
    case forge.pki.oids.sha1:
    case '1.3.14.3.2.26':
    default:
      return forge.md.sha1.create();
  }
}

interface RawPdfSignatureBlock {
  byteRange: [number, number, number, number];
  contentsHex: string;
  reason?: string;
  location?: string;
  pdfDate?: Date;
}

function extractRawSignatureBlocks(pdfText: string): RawPdfSignatureBlock[] {
  const blocks: RawPdfSignatureBlock[] = [];
  const brRegex = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let match: RegExpExecArray | null;

  while ((match = brRegex.exec(pdfText)) !== null) {
    const byteRange: [number, number, number, number] = [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4])
    ];

    // Buscar el diccionario << ... >> que envuelve este /ByteRange
    const dictStart = pdfText.lastIndexOf('<<', match.index);
    const dictEnd = pdfText.indexOf('>>', match.index);
    const sliceStart = dictStart !== -1 && match.index - dictStart < 4096 ? dictStart : Math.max(0, match.index - 1024);
    const sliceEnd = dictEnd !== -1 && dictEnd - match.index < 65536 ? dictEnd + 2 : Math.min(pdfText.length, match.index + 32768);
    const dictSlice = pdfText.slice(sliceStart, sliceEnd);

    const contentsMatch = dictSlice.match(/\/Contents\s*<([0-9a-fA-F\s]+)>/);
    if (!contentsMatch) {
      continue;
    }

    const reasonMatch = dictSlice.match(/\/Reason\s*\(([^)]*)\)/);
    const locationMatch = dictSlice.match(/\/Location\s*\(([^)]*)\)/);
    const dateMatch = dictSlice.match(/\/M\s*\(([^)]*)\)/);

    blocks.push({
      byteRange,
      contentsHex: contentsMatch[1],
      reason: reasonMatch ? decodePdfLiteralString(reasonMatch[1]) : undefined,
      location: locationMatch ? decodePdfLiteralString(locationMatch[1]) : undefined,
      pdfDate: parsePdfDateString(dateMatch?.[1])
    });
  }

  return blocks;
}

interface RawSignerInfo {
  digestAlgorithmOid: string;
  authenticatedAttributes: Array<{ type: string; value: forge.asn1.Asn1 }>;
  authenticatedAttributesAsn1: forge.asn1.Asn1 | null;
  signatureBytes: string;
  signingTime?: Date;
  messageDigestBytes?: string;
}

function parseSignerInfoFromAsn1(p7Asn1: forge.asn1.Asn1): RawSignerInfo | null {
  try {
    // SignedData ::= SEQUENCE { version, digestAlgorithms, contentInfo, [0] certs, [1] crls, signerInfos }
    const contentSeq = (p7Asn1.value as forge.asn1.Asn1[])[1];
    const signedData = (contentSeq.value as forge.asn1.Asn1[])[0];
    const sdFields = signedData.value as forge.asn1.Asn1[];
    const signerInfosSet = sdFields[sdFields.length - 1];
    const signerInfos = signerInfosSet.value as forge.asn1.Asn1[];
    if (!signerInfos || signerInfos.length === 0) return null;

    const siFields = signerInfos[0].value as forge.asn1.Asn1[];
    // siFields: [version, sid, digestAlgorithm, [0] authenticatedAttrs?, digestEncryptionAlgorithm, encryptedDigest]
    let idx = 2;
    const digestAlgSeq = siFields[idx++];
    const digestOid = forge.asn1.derToOid(
      ((digestAlgSeq.value as forge.asn1.Asn1[])[0].value as string)
    );

    let authAttrsAsn1: forge.asn1.Asn1 | null = null;
    const authAttrs: Array<{ type: string; value: forge.asn1.Asn1 }> = [];
    let signingTime: Date | undefined;
    let messageDigestBytes: string | undefined;

    if (
      siFields[idx] &&
      siFields[idx].tagClass === forge.asn1.Class.CONTEXT_SPECIFIC &&
      siFields[idx].type === 0
    ) {
      const ctxZero = siFields[idx++];
      // Para verificar firma sobre authenticatedAttributes, el tag implícito [0] se reemplaza por SET (0x31)
      authAttrsAsn1 = forge.asn1.create(
        forge.asn1.Class.UNIVERSAL,
        forge.asn1.Type.SET,
        true,
        ctxZero.value as forge.asn1.Asn1[]
      );

      for (const attr of ctxZero.value as forge.asn1.Asn1[]) {
        const attrFields = attr.value as forge.asn1.Asn1[];
        const oid = forge.asn1.derToOid(attrFields[0].value as string);
        const valSet = attrFields[1];
        const firstVal = (valSet.value as forge.asn1.Asn1[])[0];
        authAttrs.push({ type: oid, value: firstVal });

        if (oid === forge.pki.oids.messageDigest && firstVal) {
          messageDigestBytes = firstVal.value as string;
        } else if (oid === forge.pki.oids.signingTime && firstVal) {
          const rawTime = firstVal.value as string;
          if (firstVal.type === forge.asn1.Type.UTCTIME) {
            signingTime = forge.asn1.utcTimeToDate(rawTime);
          } else if (firstVal.type === forge.asn1.Type.GENERALIZEDTIME) {
            signingTime = forge.asn1.generalizedTimeToDate(rawTime);
          }
        }
      }
    }

    // digestEncryptionAlgorithm
    idx++;
    const encryptedDigest = siFields[idx];
    const signatureBytes = encryptedDigest.value as string;

    return {
      digestAlgorithmOid: digestOid,
      authenticatedAttributes: authAttrs,
      authenticatedAttributesAsn1: authAttrsAsn1,
      signatureBytes,
      signingTime,
      messageDigestBytes
    };
  } catch {
    return null;
  }
}

export async function validatePdfSignatures(
  pdfBytes: ArrayBuffer | Uint8Array
): Promise<PdfSignatureValidationResult[]> {
  const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  // Decodificación latin1 byte-a-byte para mantener índices exactos 1:1 con offsets de bytes
  const pdfText = uint8ToBinaryString(bytes);
  const rawBlocks = extractRawSignatureBlocks(pdfText);
  const results: PdfSignatureValidationResult[] = [];

  for (let i = 0; i < rawBlocks.length; i++) {
    const block = rawBlocks[i];
    const errors: string[] = [];
    const warnings: string[] = [];
    const [b0, b1, b2, b3] = block.byteRange;

    if (
      b0 < 0 ||
      b1 < 0 ||
      b2 < b0 + b1 ||
      b2 + b3 > bytes.length
    ) {
      errors.push('El rango de bytes (/ByteRange) de la firma es inválido o está corrupto.');
      results.push({
        signatureIndex: i,
        reason: block.reason,
        location: block.location,
        signingTime: block.pdfDate,
        byteRange: block.byteRange,
        integrityValid: false,
        certificateValid: false,
        valid: false,
        errors,
        warnings
      });
      continue;
    }

    let certInfo: CertificateInfo | undefined;
    let integrityValid = false;
    let certificateValid = false;
    let signingTime = block.pdfDate;

    try {
      const derRaw = hexToUint8(block.contentsHex);
      const derTrimmed = trimDerSequence(derRaw);
      const derBinary = uint8ToBinaryString(derTrimmed);
      const asn1 = forge.asn1.fromDer(forge.util.createBuffer(derBinary, 'raw'));
      const p7 = forge.pkcs7.messageFromAsn1(asn1) as forge.pkcs7.PkcsSignedData;

      const certs = (p7 as unknown as { certificates?: forge.pki.Certificate[] }).certificates ?? [];
      const signerCert = certs[0];

      const signerInfo = parseSignerInfoFromAsn1(asn1);
      if (signerInfo?.signingTime) {
        signingTime = signerInfo.signingTime;
      }

      if (!signerCert) {
        errors.push('No se encontró el certificado del firmante dentro del bloque PKCS#7.');
      } else {
        certInfo = buildCertificateInfo(signerCert, signingTime ?? new Date());
        certificateValid = certInfo.isValidNow;
        if (certInfo.isExpired) {
          errors.push(`El certificado había expirado (${certInfo.validTo.toLocaleDateString()}).`);
        } else if (certInfo.isNotYetValid) {
          errors.push(`El certificado aún no era válido en la fecha de firma.`);
        }
      }

      // Verificar integridad del documento (hash de ByteRange == messageDigest + firma RSA)
      const signedSlice = new Uint8Array(b1 + b3);
      signedSlice.set(bytes.subarray(b0, b0 + b1), 0);
      signedSlice.set(bytes.subarray(b2, b2 + b3), b1);

      if (!signerInfo) {
        errors.push('No se pudo leer la estructura SignerInfo de la firma PKCS#7.');
      } else {
        const md = getDigestAlgorithm(signerInfo.digestAlgorithmOid);
        md.update(uint8ToBinaryString(signedSlice), 'raw');
        const computedDigest = md.digest().getBytes();

        if (signerInfo.messageDigestBytes) {
          const digestMatch = computedDigest === signerInfo.messageDigestBytes;
          if (!digestMatch) {
            errors.push('El documento fue modificado después de ser firmado (el hash no coincide).');
          } else if (signerCert && signerInfo.authenticatedAttributesAsn1) {
            const attrDer = forge.asn1
              .toDer(signerInfo.authenticatedAttributesAsn1)
              .getBytes();
            const attrMd = getDigestAlgorithm(signerInfo.digestAlgorithmOid);
            attrMd.update(attrDer, 'raw');
            const pubKey = signerCert.publicKey as forge.pki.rsa.PublicKey;
            const sigOk = pubKey.verify(
              attrMd.digest().getBytes(),
              binaryStringToUint8(signerInfo.signatureBytes).length
                ? signerInfo.signatureBytes
                : ''
            );
            if (!sigOk) {
              errors.push('La firma criptográfica RSA no corresponde al certificado.');
            } else {
              integrityValid = true;
            }
          } else {
            integrityValid = digestMatch;
          }
        } else if (signerCert) {
          const pubKey = signerCert.publicKey as forge.pki.rsa.PublicKey;
          integrityValid = pubKey.verify(computedDigest, signerInfo.signatureBytes);
          if (!integrityValid) {
            errors.push('La firma criptográfica no coincide con el contenido del documento.');
          }
        }
      }
    } catch (err) {
      errors.push(
        `Error al analizar la firma PKCS#7: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    results.push({
      signatureIndex: i,
      reason: block.reason,
      location: block.location,
      signingTime,
      byteRange: block.byteRange,
      integrityValid,
      certificateValid,
      valid: integrityValid && certificateValid && errors.length === 0,
      certificate: certInfo,
      errors,
      warnings
    });
  }

  return results;
}
