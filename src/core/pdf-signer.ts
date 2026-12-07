import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb
} from 'pdf-lib';
import QRCode from 'qrcode';
import type {
  CertificateInfo,
  SignPdfOptions,
  SignatureStampOptions,
  SignerAdapter
} from '../types/index.ts';

const DEFAULT_SIGNATURE_LENGTH = 8192;
const BYTERANGE_PLACEHOLDER_NUM = 9999999999;

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function formatLocalIsoDate(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const h = pad(date.getHours());
  const min = pad(date.getMinutes());
  const s = pad(date.getSeconds());
  const ms = pad(date.getMilliseconds(), 3);
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);
  return `${y}-${m}-${d}T${h}:${min}:${s}.${ms}${sign}${offH}:${offM}`;
}
function formatPdfDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const h = pad(date.getUTCHours());
  const min = pad(date.getUTCMinutes());
  const s = pad(date.getUTCSeconds());
  return `D:${y}${m}${d}${h}${min}${s}Z`;
}

function asciiIndexOf(
  haystack: Uint8Array,
  needle: string,
  fromIndex = 0
): number {
  const nLen = needle.length;
  if (nLen === 0) return fromIndex;
  const first = needle.charCodeAt(0);
  outer: for (let i = fromIndex; i <= haystack.length - nLen; i++) {
    if (haystack[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    target[offset + i] = text.charCodeAt(i) & 0xff;
  }
}

function wrapTextByWidth(
  text: string,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          current = '';
          break;
        }
      }
      current = word;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

async function drawVisualStamp(
  pdfDoc: PDFDocument,
  cert: CertificateInfo,
  stamp: SignatureStampOptions,
  signingTime: Date
): Promise<{ pageIndex: number; rect: [number, number, number, number] }> {
  const pages = pdfDoc.getPages();
  const pageIndex = Math.max(0, Math.min(pages.length - 1, stamp.page - 1));
  const page = pages[pageIndex];
  const { width: pageW, height: pageH } = page.getSize();

  const boxW = stamp.width ?? 115;
  const boxH = stamp.height ?? 32;

  const rawX = stamp.xRatio * pageW;
  const rawYFromTop = stamp.yRatio * pageH;
  const x = Math.max(0, Math.min(pageW - boxW, rawX));
  const y = Math.max(0, Math.min(pageH - boxH, pageH - rawYFromTop - boxH));

  const reason = stamp.reason?.trim() ?? '';
  const location = stamp.location?.trim() ?? '';

  let textStartX = x + 2;
  if (stamp.showQr !== false) {
    const qrSize = Math.min(boxH - 2, 30);
    const qrPayload = [
      `FIRMADO POR: ${cert.subject.commonName}`,
      `RAZON: ${reason}`,
      `LOCALIZACION: ${location}`,
      `FECHA: ${formatLocalIsoDate(signingTime)}`
    ].join('\n');

    const dataUrl = await QRCode.toDataURL(qrPayload, {
      margin: 1,
      width: 140,
      errorCorrectionLevel: 'M'
    });
    const base64 = dataUrl.split(',')[1] ?? '';
    const qrImage = await pdfDoc.embedPng(base64ToUint8(base64));
    page.drawImage(qrImage, {
      x,
      y: y + (boxH - qrSize) / 2,
      width: qrSize,
      height: qrSize
    });
    textStartX = x + qrSize + 5;
  }

  const fontBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fontSize = 6.2;
  const availW = Math.max(40, x + boxW - textStartX - 2);
  const nameLines = wrapTextByWidth(cert.subject.commonName, fontBold, fontSize, availW, 3);
  const lineHeight = 7.4;
  const totalTextHeight = nameLines.length * lineHeight;
  let cursorY = y + (boxH + totalTextHeight) / 2 - fontSize;

  for (const line of nameLines) {
    page.drawText(line, {
      x: textStartX,
      y: cursorY,
      size: fontSize,
      font: fontBold,
      color: rgb(0, 0, 0)
    });
    cursorY -= lineHeight;
  }

  return { pageIndex, rect: [x, y, x + boxW, y + boxH] };
}

export async function signPdf(
  pdfBytes: ArrayBuffer | Uint8Array,
  signer: SignerAdapter,
  options: SignPdfOptions = {}
): Promise<Uint8Array> {
  const inputBytes =
    pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const pdfDoc = await PDFDocument.load(inputBytes, { ignoreEncryption: true });
  const certInfo = await signer.getCertificateInfo();
  const signingTime = options.stamp?.signingTime ?? new Date();
  const signatureLength = options.signatureLength ?? DEFAULT_SIGNATURE_LENGTH;

  let targetPageIndex = 0;
  let widgetRect: [number, number, number, number] = [0, 0, 0, 0];

  if (options.stamp) {
    const stamped = await drawVisualStamp(pdfDoc, certInfo, options.stamp, signingTime);
    targetPageIndex = stamped.pageIndex;
    widgetRect = stamped.rect;
  }

  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();
  const targetPage = pages[targetPageIndex];

  // Crear diccionario de firma (/Type /Sig) con placeholder de ByteRange y Contents
  const byteRangeArray = PDFArray.withContext(context);
  byteRangeArray.push(PDFNumber.of(0));
  byteRangeArray.push(PDFNumber.of(BYTERANGE_PLACEHOLDER_NUM));
  byteRangeArray.push(PDFNumber.of(BYTERANGE_PLACEHOLDER_NUM));
  byteRangeArray.push(PDFNumber.of(BYTERANGE_PLACEHOLDER_NUM));

  const contentsHex = PDFHexString.of('0'.repeat(signatureLength * 2));

  const sigDict = PDFDict.withContext(context);
  sigDict.set(PDFName.of('Type'), PDFName.of('Sig'));
  sigDict.set(PDFName.of('Filter'), PDFName.of('Adobe.PPKLite'));
  sigDict.set(PDFName.of('SubFilter'), PDFName.of('adbe.pkcs7.detached'));
  sigDict.set(PDFName.of('ByteRange'), byteRangeArray);
  sigDict.set(PDFName.of('Contents'), contentsHex);
  sigDict.set(PDFName.of('M'), PDFString.of(formatPdfDate(signingTime)));
  sigDict.set(PDFName.of('Name'), PDFString.of(certInfo.subject.commonName));
  const reason = options.stamp?.reason?.trim() ?? '';
  const location = options.stamp?.location?.trim() ?? '';
  sigDict.set(PDFName.of('Reason'), PDFString.of(reason));
  sigDict.set(PDFName.of('Location'), PDFString.of(location));

  const sigRef = context.register(sigDict);

  // Widget Annotation de firma vinculado a la página y AcroForm
  const fieldName = options.fieldName ?? `Firma_${Date.now()}`;
  const rectArray = PDFArray.withContext(context);
  for (const coord of widgetRect) {
    rectArray.push(PDFNumber.of(coord));
  }

  const widgetDict = PDFDict.withContext(context);
  widgetDict.set(PDFName.of('Type'), PDFName.of('Annot'));
  widgetDict.set(PDFName.of('Subtype'), PDFName.of('Widget'));
  widgetDict.set(PDFName.of('FT'), PDFName.of('Sig'));
  widgetDict.set(PDFName.of('Rect'), rectArray);
  widgetDict.set(PDFName.of('V'), sigRef);
  widgetDict.set(PDFName.of('T'), PDFString.of(fieldName));
  widgetDict.set(PDFName.of('F'), PDFNumber.of(132));
  widgetDict.set(PDFName.of('P'), targetPage.ref);

  const widgetRef = context.register(widgetDict);

  // Registrar widget en /Annots de la página
  const existingAnnots = targetPage.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (existingAnnots) {
    existingAnnots.push(widgetRef);
  } else {
    const newAnnots = PDFArray.withContext(context);
    newAnnots.push(widgetRef);
    targetPage.node.set(PDFName.of('Annots'), newAnnots);
  }

  // Registrar campo en /AcroForm
  let acroForm = pdfDoc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (!acroForm) {
    acroForm = PDFDict.withContext(context);
    pdfDoc.catalog.set(PDFName.of('AcroForm'), acroForm);
  }
  acroForm.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  const fields = acroForm.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (fields) {
    fields.push(widgetRef);
  } else {
    const newFields = PDFArray.withContext(context);
    newFields.push(widgetRef);
    acroForm.set(PDFName.of('Fields'), newFields);
  }

  const pdfWithPlaceholder = await pdfDoc.save({ useObjectStreams: false });

  // Localizar /ByteRange [ 0 9999999999 9999999999 9999999999 ]
  const placeholderNeedle = `9999999999 9999999999 9999999999`;
  const brInnerIdx = asciiIndexOf(pdfWithPlaceholder, placeholderNeedle);
  if (brInnerIdx === -1) {
    throw new Error('No se pudo localizar el placeholder /ByteRange en el PDF generado.');
  }

  const brOpenIdx = (() => {
    for (let i = brInnerIdx; i >= Math.max(0, brInnerIdx - 32); i--) {
      if (pdfWithPlaceholder[i] === 91 /* '[' */) return i;
    }
    return -1;
  })();
  const brCloseIdx = asciiIndexOf(pdfWithPlaceholder, ']', brInnerIdx);
  if (brOpenIdx === -1 || brCloseIdx === -1) {
    throw new Error('Formato inesperado de /ByteRange en el PDF.');
  }

  // Localizar /Contents <0000...> buscando la secuencia larga de ceros del placeholder
  const zeroNeedle = '<' + '0'.repeat(64);
  const searchStart = Math.max(0, brOpenIdx - 2048);
  let hexOpenIdx = asciiIndexOf(pdfWithPlaceholder, zeroNeedle, searchStart);
  if (hexOpenIdx === -1) {
    hexOpenIdx = asciiIndexOf(pdfWithPlaceholder, zeroNeedle, 0);
  }
  const hexCloseIdx = hexOpenIdx !== -1 ? asciiIndexOf(pdfWithPlaceholder, '>', hexOpenIdx + 1) : -1;

  if (hexOpenIdx === -1 || hexCloseIdx === -1) {
    throw new Error('No se pudo localizar el placeholder /Contents en el PDF generado.');
  }

  const byteRange: [number, number, number, number] = [
    0,
    hexOpenIdx,
    hexCloseIdx + 1,
    pdfWithPlaceholder.length - (hexCloseIdx + 1)
  ];

  // Reemplazar exactamente el bloque [...] manteniendo longitud idéntica con espacios
  const totalBracketLen = brCloseIdx - brOpenIdx + 1;
  const newByteRangeStr = `[${byteRange[0]} ${byteRange[1]} ${byteRange[2]} ${byteRange[3]}]`;
  if (newByteRangeStr.length > totalBracketLen) {
    throw new Error('El tamaño calculado de ByteRange excede el espacio reservado.');
  }
  const paddedByteRange = newByteRangeStr.padEnd(totalBracketLen, ' ');
  writeAscii(pdfWithPlaceholder, brOpenIdx, paddedByteRange);

  // Construir el buffer exacto a firmar (excluyendo <hex>)
  const part1 = pdfWithPlaceholder.subarray(0, byteRange[1]);
  const part2 = pdfWithPlaceholder.subarray(byteRange[2], byteRange[2] + byteRange[3]);
  const contentToSign = new Uint8Array(part1.length + part2.length);
  contentToSign.set(part1, 0);
  contentToSign.set(part2, part1.length);

  const pkcs7Der = await signer.signPkcs7Detached(contentToSign, signingTime);
  const pkcs7Hex = bytesToHex(pkcs7Der);
  const availableHexChars = hexCloseIdx - hexOpenIdx - 1;

  if (pkcs7Hex.length > availableHexChars) {
    throw new Error(
      `La firma PKCS#7 (${pkcs7Hex.length / 2} bytes) excede el espacio reservado (${
        availableHexChars / 2
      } bytes). Aumente signatureLength.`
    );
  }

  const paddedHex = pkcs7Hex.padEnd(availableHexChars, '0');
  writeAscii(pdfWithPlaceholder, hexOpenIdx + 1, paddedHex);

  return pdfWithPlaceholder;
}
