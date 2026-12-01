export type ParsedSseFrame = {
  event: string;
  data: unknown;
};

export function parseSseFrame(rawFrame: string): ParsedSseFrame | null {
  let eventName = "message";
  const dataLines: string[] = [];

  for (const line of rawFrame.split("\n")) {
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return null;

  const rawData = dataLines.join("\n");
  try {
    return { event: eventName, data: JSON.parse(rawData) };
  } catch {
    return null;
  }
}

export function drainSseBuffer(
  buffer: string,
  isFinal: boolean,
): { frames: ParsedSseFrame[]; remainder: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const rawFrames = normalized.split("\n\n");
  const remainder = isFinal ? "" : (rawFrames.pop() ?? "");

  const frames: ParsedSseFrame[] = [];
  for (const rawFrame of rawFrames) {
    const trimmed = rawFrame.trim();
    if (!trimmed) continue;
    const parsed = parseSseFrame(trimmed);
    if (parsed) {
      frames.push(parsed);
    }
  }

  return { frames, remainder };
}
