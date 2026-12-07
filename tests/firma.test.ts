import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  P12SignerAdapter,
  signPdf,
  validateP12,
  validatePdfSignatures
} from '../src/index.ts';

function createTestP12(options: {
  password: string;
  commonName?: string;
  expired?: boolean;
}): Uint8Array {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '0123456789ABCDEF';

  const now = new Date();
  if (options.expired) {
    cert.validity.notBefore = new Date(now.getTime() - 1000 * 60 * 60 * 24 * 365 * 2);
    cert.validity.notAfter = new Date(now.getTime() - 1000 * 60 * 60 * 24 * 10);
  } else {
    cert.validity.notBefore = new Date(now.getTime() - 1000 * 60 * 60 * 24);
    cert.validity.notAfter = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 365);
  }

  const attrs = [
    { name: 'commonName', value: options.commonName ?? 'Juan Perez' },
    { name: 'organizationName', value: 'Entidad de Prueba' },
    { name: 'countryName', value: 'EC' },
    { type: '2.5.4.5', value: '1712345678' }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    {
      name: 'keyUsage',
      digitalSignature: true,
      nonRepudiation: true
    }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], options.password, {
    algorithm: '3des'
  });
  const der = forge.asn1.toDer(p12Asn1).getBytes();
  const out = new Uint8Array(der.length);
  for (let i = 0; i < der.length; i++) {
    out[i] = der.charCodeAt(i);
  }
  return out;
}

async function createSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText('Documento de prueba para firma electronica', {
    x: 50,
    y: 760,
    size: 16
  });
  return doc.save();
}

describe('firma-web core', () => {
  it('valida un .p12 correcto y rechaza contraseña incorrecta', () => {
    const p12 = createTestP12({ password: 'secreto123', commonName: 'Maria Lopez' });

    const ok = validateP12(p12, 'secreto123');
    expect(ok.valid).toBe(true);
    expect(ok.certificate?.subject.commonName).toBe('Maria Lopez');
    expect(ok.certificate?.subject.identification).toBe('1712345678');

    const bad = validateP12(p12, 'clave-erronea');
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it('detecta certificados expirados', () => {
    const expiredP12 = createTestP12({ password: '123', expired: true });
    const res = validateP12(expiredP12, '123');
    expect(res.valid).toBe(false);
    expect(res.certificate?.isExpired).toBe(true);
  });

  it('estampa, firma criptográficamente un PDF y valida la firma encontrada', async () => {
    const p12 = createTestP12({ password: 'firma123', commonName: 'Carlos Andrade' });
    const signer = P12SignerAdapter.fromBytes(p12, 'firma123');
    const pdfBytes = await createSamplePdf();

    const signedPdf = await signPdf(pdfBytes, signer, {
      stamp: {
        page: 1,
        xRatio: 0.55,
        yRatio: 0.75,
        reason: 'Aprobación de contrato',
        location: 'Quito, Ecuador',
        showQr: true
      }
    });

    const signatures = await validatePdfSignatures(signedPdf);
    expect(signatures).toHaveLength(1);
    expect(signatures[0].valid).toBe(true);
    expect(signatures[0].integrityValid).toBe(true);
    expect(signatures[0].certificateValid).toBe(true);
    expect(signatures[0].certificate?.subject.commonName).toBe('Carlos Andrade');
    expect(signatures[0].reason).toBe('Aprobación de contrato');
    expect(signatures[0].location).toBe('Quito, Ecuador');
  });

  it('detecta alteraciones en un PDF firmado', async () => {
    const p12 = createTestP12({ password: 'firma123' });
    const signer = P12SignerAdapter.fromBytes(p12, 'firma123');
    const pdfBytes = await createSamplePdf();
    const signedPdf = await signPdf(pdfBytes, signer);

    // Alterar un byte del contenido firmado (antes de /Contents)
    const tampered = signedPdf.slice();
    tampered[20] = tampered[20] ^ 0xff;

    const signatures = await validatePdfSignatures(tampered);
    expect(signatures).toHaveLength(1);
    expect(signatures[0].reason).toBe('');
    expect(signatures[0].location).toBe('');
    expect(signatures[0].integrityValid).toBe(false);
    expect(signatures[0].valid).toBe(false);
  });
});
