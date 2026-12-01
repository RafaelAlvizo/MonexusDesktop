// Decoding runs outside the workspace UI. Closing the viewer releases the decoder and its memory.
function frame(width, height) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > 48000000
  )
    throw Error('This image exceeds the 48 megapixel preview limit.');
  return new ImageData(width, height);
}
self.onmessage = async ({ data: { blob, mime } }) => {
  try {
    const buffer = await blob.arrayBuffer();
    let pixels;
    if (mime === 'image/tiff') {
      const { default: tiff } = await import('utif2');
      const pages = tiff.decode(buffer),
        page = pages.find((p) => p.t256 && p.t257);
      if (!page) throw Error('No image was found in this TIFF.');
      pixels = frame(Number(page.t256[0]), Number(page.t257[0]));
      tiff.decodeImage(buffer, page, pages);
      pixels.data.set(tiff.toRGBA8(page));
    } else {
      const { default: create } = await import('libheif-js/libheif-wasm/libheif-bundle.mjs');
      const heif = await create(),
        decoder = new heif.HeifDecoder(),
        images = decoder.decode(new Uint8Array(buffer));
      if (!images.length) throw Error('No image was found in this HEIF file.');
      try {
        const image = images[0];
        pixels = frame(image.get_width(), image.get_height());
        await new Promise((resolve, reject) =>
          image.display(pixels, (data) =>
            data ? resolve() : reject(Error('This HEIF image could not be decoded.')),
          ),
        );
      } finally {
        for (const image of images) image.free();
      }
    }
    const canvas = new OffscreenCanvas(pixels.width, pixels.height);
    canvas.getContext('2d').putImageData(pixels, 0, 0);
    self.postMessage({ blob: await canvas.convertToBlob({ type: 'image/png' }) });
  } catch (e) {
    self.postMessage({ error: e.message || 'Image decoding failed.' });
  }
};
