import JSZip from "jszip";

export type ExportTextFile = { path: string; content: string };

/**
 * Round-robin split into N parts. Empty parts are preserved.
 */
export function splitIntoParts<T>(items: T[], partCount: number): T[][] {
  const parts: T[][] = Array.from({ length: partCount }, () => []);
  items.forEach((item, i) => {
    parts[i % partCount].push(item);
  });
  return parts;
}

/**
 * Builds a ZIP where each part_XX.txt contains JSON Lines:
 *   {"full/path": "file content"}
 * one object per line. Same format as the original ZIP Selector tool.
 */
export async function createTextPartsZip(
  files: ExportTextFile[],
  partCount: number = 10
): Promise<Blob> {
  const zip = new JSZip();

  if (files.length === 0) {
    zip.file("part_01.txt", "");
    return zip.generateAsync({ type: "blob" });
  }

  const blocks = files.map((f) => JSON.stringify({ [f.path]: f.content }));
  const parts = splitIntoParts(blocks, partCount);

  parts.forEach((chunk, i) => {
    const name = `part_${String(i + 1).padStart(2, "0")}.txt`;
    zip.file(name, chunk.join("\n"));
  });

  return zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}