export type DualSpeaker = "sulong" | "pangbao";
export type DualSegmentSpeaker = DualSpeaker | "combined";

export interface DualSegment {
  id: string;
  speaker: DualSegmentSpeaker;
  text: string;
}

// 宽松匹配行首 `[素龙]:`、`【胖宝】：`、`素龙：` 等常见写法。
const LINE_PREFIX = /^\s*(?:[\[【]\s*(素龙|胖宝)\s*[\]】]\s*[:：]?|(素龙|胖宝)\s*[:：])\s*/u;
const GLOBAL_PREFIX = /^\s*(?:[\[【]\s*(素龙|胖宝)\s*[\]】]\s*[:：]?|(素龙|胖宝)\s*[:：])\s*/gmu;

export const DUAL_SPEAKER_NAMES: Record<DualSegmentSpeaker, string> = Object.freeze({
  sulong: "素龙",
  pangbao: "胖宝",
  combined: "双宝",
});

function speakerFor(match: RegExpMatchArray): DualSpeaker {
  return (match[1] || match[2]) === "素龙" ? "sulong" : "pangbao";
}

export function stripDualPrefixes(content: string): string {
  return String(content || "").replace(GLOBAL_PREFIX, "").trim();
}

export function parseDualSegments(content: string): DualSegment[] {
  const raw = String(content || "");
  if (!raw.trim()) {
    return [];
  }
  const lines = raw.split(/\r?\n/);
  const hasPrefix = lines.some((line) => LINE_PREFIX.test(line));
  if (!hasPrefix) {
    // 没命中任何角色前缀时整体兜底渲染，绝不吞字。
    return [{ id: "combined-0", speaker: "combined", text: raw }];
  }

  const segments: DualSegment[] = [];
  for (const line of lines) {
    const match = line.match(LINE_PREFIX);
    if (match) {
      segments.push({
        id: `${speakerFor(match)}-${segments.length}`,
        speaker: speakerFor(match),
        text: line.slice(match[0].length),
      });
      continue;
    }
    if (segments.length > 0) {
      const last = segments[segments.length - 1];
      last.text = last.text ? `${last.text}\n${line}` : line;
    } else if (line.trim()) {
      // 前缀出现前的开场白也保留成合体气泡。
      segments.push({
        id: `combined-${segments.length}`,
        speaker: "combined",
        text: line,
      });
    }
  }

  return segments.map((segment, index) => ({
    ...segment,
    id: `${segment.speaker}-${index}`,
    text: segment.text.trim(),
  }));
}

export function segmentsToSpeechText(segments: readonly DualSegment[]): string {
  return segments
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join("，");
}
