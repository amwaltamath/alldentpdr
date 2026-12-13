const VIN_FORMATS = ['CODE_39', 'CODE_128', 'DATA_MATRIX', 'QR_CODE', 'PDF_417'];

export async function scanVinBarcodeNative() {
  const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
  const perm = await BarcodeScanner.requestPermissions();
  if (perm.camera !== 'granted' && perm.camera !== 'limited') {
    throw new Error('Camera permission is required to scan a VIN.');
  }
  const { barcodes } = await BarcodeScanner.scan({ formats: VIN_FORMATS });
  return (barcodes || []).map((code) => ({
    text: code.rawValue || code.displayValue || '',
    format: String(code.format || '').replace(/_/g, ' ').toLowerCase(),
  }));
}

/** Rear camera or library photo, then native barcode read and Latin OCR. */
export async function readVinFromNativePhoto() {
  const { Camera, CameraDirection, CameraResultType, CameraSource } = await import('@capacitor/camera');
  const photo = await Camera.getPhoto({
    quality: 95,
    allowEditing: false,
    resultType: CameraResultType.Uri,
    source: CameraSource.Prompt,
    direction: CameraDirection.Rear,
    width: 1920,
    saveToGallery: false,
    promptLabelHeader: 'VIN photo',
    promptLabelPhoto: 'Choose a photo',
    promptLabelPicture: 'Take photo of VIN',
  });
  const path = photo.path;
  if (!path) throw new Error('Could not read that photo.');

  const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
  const { barcodes } = await BarcodeScanner.readBarcodesFromImage({
    path,
    formats: VIN_FORMATS,
  });
  const reads = (barcodes || []).map((code) => ({
    text: code.rawValue || code.displayValue || '',
    format: String(code.format || '').replace(/_/g, ' ').toLowerCase(),
  }));

  let text = '';
  if (!reads.length) {
    const { TextRecognition } = await import('@capacitor-mlkit/text-recognition');
    const result = await TextRecognition.processImage({ path });
    text = result?.text || '';
  }

  return { barcodes: reads, text };
}
