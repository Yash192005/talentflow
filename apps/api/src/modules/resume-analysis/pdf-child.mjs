import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const caps = { bytes: 5 * 1024 * 1024, pages: 20, characters: 24_000, rss: 192 * 1024 * 1024 };
const failure = (error) => process.stdout.write(JSON.stringify({ error }));
async function extract() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > caps.bytes) return failure('PDF_LIMIT');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(bytes.subarray(0, 16).toString('ascii')))
    return failure('PDF_INVALID');
  const task = getDocument({
    data: new Uint8Array(bytes),
    stopAtErrors: true,
    enableXfa: false,
    useWasm: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    verbosity: 0,
  });
  const password = new Promise((_, reject) => {
    task.onPassword = () => reject(new Error('PDF_ENCRYPTED'));
  });
  try {
    const document = await Promise.race([task.promise, password]);
    if (document.numPages < 1 || document.numPages > caps.pages) return failure('PDF_LIMIT');
    if (
      (await document.getPermissions()) !== null ||
      (await document.getMetadata()).info.EncryptFilterName
    )
      return failure('PDF_ENCRYPTED');
    const pages = [];
    let length = 0;
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const reader = page.streamTextContent().getReader();
      let content = '';
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          if (process.memoryUsage.rss() > caps.rss) return failure('PDF_LIMIT');
          for (const item of next.value.items) {
            if (typeof item.str !== 'string') continue;
            const line = item.str + (item.hasEOL ? '\n' : ' ');
            length += line.length;
            if (length > caps.characters) return failure('PDF_LIMIT');
            content += line;
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        page.cleanup();
      }
      pages.push(content.trim());
    }
    if (!pages.some((page) => /[\p{L}\p{N}]/u.test(page))) return failure('PDF_NO_TEXT');
    process.stdout.write(JSON.stringify({ pages }));
  } catch (error) {
    failure(
      error?.name === 'PasswordException' || error?.message === 'PDF_ENCRYPTED'
        ? 'PDF_ENCRYPTED'
        : 'PDF_INVALID',
    );
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

await extract().catch(() => failure('PDF_INVALID'));
