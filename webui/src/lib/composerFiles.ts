export function hasFileTransfer(data: DataTransfer) {
  return data.types.includes("Files") || data.files.length > 0 ||
    Array.from(data.items).some((item) => item.kind === "file");
}

export function transferredFiles(data: DataTransfer): File[] {
  if (data.files.length) return Array.from(data.files);
  return Array.from(data.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}
