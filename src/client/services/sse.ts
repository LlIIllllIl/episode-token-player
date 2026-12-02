// SSE 双层解析：先按空行切出数据块，再从块内解析 event/data 行。
// 与 DOM 无关，可独立测试；流式数据只交给调用方回调，不写 HTML。

const MAX_SSE_BUFFER_CHARS = 10 * 1024 * 1024;

export interface SsePacket {
  event: string;
  data: unknown;
}

export type SseHandlers = Record<string, (data: unknown) => void>;

export function parseSseBlock(block: string): SsePacket | null {
  let event = "message";
  const dataLines: string[] = [];
  String(block || "").split("\n").forEach((line) => {
    if (line.startsWith("event:")) {
      event = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  });

  if (dataLines.length === 0) {
    return null;
  }

  let data: unknown;
  try {
    data = JSON.parse(dataLines.join("\n"));
  } catch {
    throw new Error("AI 回应格式不正确，请重试");
  }
  return { event, data };
}

export async function consumeSse(response: Response, handlers: SseHandlers): Promise<void> {
  if (!response.body) {
    throw new Error("浏览器没有收到 AI 回应");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      if (buffer.length > MAX_SSE_BUFFER_CHARS) {
        throw new Error("AI 回应过大，已停止接收");
      }
      buffer = buffer.replace(/\r\n/g, "\n");

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const packet = parseSseBlock(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        if (packet) {
          handlers[packet.event]?.(packet.data);
        }
        boundary = buffer.indexOf("\n\n");
      }

      if (done) {
        break;
      }
    }

    if (buffer.trim()) {
      const packet = parseSseBlock(buffer);
      if (packet) {
        handlers[packet.event]?.(packet.data);
      }
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
