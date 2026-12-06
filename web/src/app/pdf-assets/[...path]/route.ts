import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const contentTypes: Record<string, string> = {
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".icc": "application/octet-stream",
};
const assetFolders = new Set(["cmaps", "standard_fonts", "wasm", "iccs"]);

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const [folder, file, ...rest] = (await params).path;
  const allowed = folder === "build" ? file === "pdf.worker.min.mjs" : assetFolders.has(folder);
  const contentType = contentTypes[extname(file ?? "")];
  if (!allowed || rest.length || !contentType || !/^[\w-]+(?:\.[\w-]+)+$/.test(file)) {
    return new Response(null, { status: 404 });
  }
  try {
    const content = await readFile(join(process.cwd(), "node_modules", "pdfjs-dist", folder, file));
    return new Response(new Uint8Array(content), { headers: {
      "Content-Type": contentType, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return new Response(null, { status: 404 });
  }
}
