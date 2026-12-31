import { readFile } from "node:fs/promises";
import path from "node:path";

// Serve the SDK's own subsets locally, including the Chinese handwriting font.
export async function GET(
  _: Request,
  context: { params: Promise<{ family: string; file: string }> }
) {
  const { family, file } = await context.params;
  if (/^[A-Za-z]+$/.test(family) && /^[\w-]+\.woff2$/.test(file)) {
    try {
      const font = await readFile(
        path.join(
          process.cwd(),
          "node_modules/@excalidraw/excalidraw/dist/prod/fonts",
          family,
          file
        )
      );
      return new Response(new Uint8Array(font), {
        headers: {
          "Content-Type": "font/woff2",
          "Cache-Control": "public, max-age=86400",
        },
      });
    } catch {
      // Unknown font subset.
    }
  }
  return new Response(null, { status: 404 });
}
