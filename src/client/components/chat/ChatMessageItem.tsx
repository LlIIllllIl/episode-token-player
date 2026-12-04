import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { ChevronLeft, ChevronRight, Sparkles, Volume2, VolumeX } from "lucide-preact";
import { parseMarkdown } from "../../services/markdown";
import {
  PERSONAS,
  activeChatMode,
  activePersona,
  chatPageBusy,
  loadChatSearchPage,
  speakingMessageId,
  speechSupported,
  toggleSpeakMessage,
} from "../../stores/chat";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import type { ChatMessage, ChatSearchGroup, SearchResultItem } from "../../types";

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\n]+\*)/g;

function safeHref(raw: string): string | null {
  const value = String(raw || "").trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value, globalThis.location?.href || "https://starlight.local/");
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function renderInline(text: string): ComponentChildren[] {
  const nodes: ComponentChildren[] = [];
  const source = String(text || "");
  let cursor = 0;
  let key = 0;
  for (const match of source.matchAll(INLINE_PATTERN)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > cursor) {
      nodes.push(source.slice(cursor, start));
    }
    cursor = start + token.length;
    key += 1;

    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("[") && token.includes("](")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const href = linkMatch ? safeHref(linkMatch[2]) : null;
      if (linkMatch && href) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow">
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(token);
    }
  }
  if (cursor < source.length) {
    nodes.push(source.slice(cursor));
  }
  return nodes;
}

function MarkdownContent({ source }: { source: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div class="chat-markdown">
      {blocks.map((block, index) => {
        if (block.type === "paragraph") {
          return (
            <p key={index}>
              {block.lines.map((line, lineIndex) => (
                <span key={lineIndex}>
                  {lineIndex > 0 ? <br /> : null}
                  {renderInline(line)}
                </span>
              ))}
            </p>
          );
        }
        if (block.type === "heading") {
          const HeadingTag = (block.level <= 2 ? "h3" : "h4") as "h3" | "h4";
          return <HeadingTag key={index}>{renderInline(block.inline)}</HeadingTag>;
        }
        if (block.type === "code") {
          return (
            <pre key={index}>
              <code>{block.lines.join("\n")}</code>
            </pre>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote key={index}>
              {block.lines.map((line, lineIndex) => (
                <span key={lineIndex}>
                  {lineIndex > 0 ? <br /> : null}
                  {renderInline(line)}
                </span>
              ))}
            </blockquote>
          );
        }
        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          return (
            <ListTag key={index} start={block.ordered ? block.start : undefined}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item)}</li>
              ))}
            </ListTag>
          );
        }
        return <hr key={index} />;
      })}
    </div>
  );
}

export interface ChatMessageItemProps {
  message: ChatMessage;
  onPickResult: (item: SearchResultItem) => void;
}

function SearchGroup({
  messageId,
  group,
  groupIndex,
  onPickResult,
}: {
  messageId: string;
  group: ChatSearchGroup;
  groupIndex: number;
  onPickResult: (item: SearchResultItem) => void;
}) {
  const pagination = group.pagination;
  const busy = chatPageBusy.value;
  return (
    <section class="chat-result-group" aria-label={`${group.keyword || "片库"} 搜索结果`}>
      <header>
        <strong>{group.keyword || "片库结果"}</strong>
        <small class="numeric">{group.results.length} 条</small>
      </header>
      <div class="chat-result-list">
        {group.results.map((item, index) => {
          const metaText = [item.channelName || item.sourceName, item.meta, item.remark]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={`${item.detailUrl}-${index}`}
              type="button"
              class="chat-result-card"
              onClick={() => onPickResult(item)}
            >
              {item.cover ? (
                <span class="chat-result-cover" aria-hidden="true">
                  <ImageWithFallback src={item.cover} alt="" fallbackLabel={item.title} width={48} height={64} />
                </span>
              ) : (
                <span class="chat-result-cover is-empty" aria-hidden="true">
                  <Sparkles size={18} strokeWidth={1.5} />
                </span>
              )}
              <span class="chat-result-info">
                <strong>{item.title}</strong>
                {metaText ? <small>{metaText}</small> : null}
                {item.actors ? <span>主演：{item.actors.replace(/^主演[：:]\s*/, "")}</span> : null}
              </span>
              <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {pagination && (pagination.previous || pagination.next) ? (
        <nav class="chat-result-pagination" aria-label="搜索结果分页">
          <span class="numeric">
            第 {pagination.currentPage || 1} / {pagination.totalPages || 1} 页
          </span>
          <span>
            <button
              type="button"
              aria-label="上一页搜索结果"
              disabled={busy || !pagination.previous}
              onClick={() => {
                if (pagination.previous) {
                  void loadChatSearchPage(messageId, groupIndex, pagination.previous);
                }
              }}
            >
              <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="下一页搜索结果"
              disabled={busy || !pagination.next}
              onClick={() => {
                if (pagination.next) {
                  void loadChatSearchPage(messageId, groupIndex, pagination.next);
                }
              }}
            >
              <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </span>
        </nav>
      ) : null}
    </section>
  );
}

export function ChatMessageItem({ message, onPickResult }: ChatMessageItemProps) {
  const assistant = message.role === "assistant";
  const speaker = message.speaker === "pangbao"
    ? "胖宝"
    : message.speaker === "dual"
      ? "双宝"
      : PERSONAS[activePersona.value].name;
  const label = assistant
    ? activeChatMode.value === "dual_theater" ? "双宝" : speaker
    : "你";
  const speaking = speakingMessageId.value === message.id;
  const canSpeak = assistant && Boolean(message.content.trim()) && speechSupported.value;
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // 流式更新时让最新内容保持在可视区。
    if (message.streaming && bubbleRef.current) {
      bubbleRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [message.content, message.streaming]);

  return (
    <article
      class={`chat-message is-${message.role}${message.error ? " is-error" : ""}${message.streaming ? " is-streaming" : ""}`}
      aria-label={assistant ? `${label} 的回复` : "你的消息"}
    >
      <div class="chat-message-rail" aria-hidden="true">
        <span class={`chat-message-avatar is-${message.role}`}>
          {assistant ? <Sparkles size={15} strokeWidth={1.5} /> : "你"}
        </span>
      </div>
      <div class="chat-message-main">
        {assistant ? (
          <div class="chat-message-head">
            <span class="chat-message-label">{label}</span>
            {canSpeak ? (
              <button
                type="button"
                class={`chat-speak-btn${speaking ? " is-speaking" : ""}`}
                aria-label={speaking ? "停止朗读" : "朗读这条回复"}
                aria-pressed={speaking ? "true" : "false"}
                onClick={() => toggleSpeakMessage(message.id, message.content)}
              >
                {speaking
                  ? <VolumeX size={14} strokeWidth={1.5} aria-hidden="true" />
                  : <Volume2 size={14} strokeWidth={1.5} aria-hidden="true" />}
              </button>
            ) : null}
          </div>
        ) : null}

        {message.content.trim() ? (
          <div ref={bubbleRef} class="chat-message-bubble">
            {message.error ? <p>{message.content}</p> : <MarkdownContent source={message.content} />}
            {message.streaming ? <span class="chat-stream-cursor" aria-hidden="true" /> : null}
          </div>
        ) : null}

        {message.images && message.images.length > 0 ? (
          <div class="chat-message-images">
            {message.images.map((src, index) => (
              <img
                key={`${message.id}-image-${index}`}
                src={src}
                alt={assistant ? "AI 生成的图片" : "上传的图片"}
                loading="lazy"
                decoding="async"
              />
            ))}
          </div>
        ) : null}

        {message.searches && message.searches.length > 0 ? (
          <div class="chat-message-results">
            {message.searches.map((group, groupIndex) => (
              <SearchGroup
                key={`${message.id}-search-${groupIndex}`}
                messageId={message.id}
                group={group}
                groupIndex={groupIndex}
                onPickResult={onPickResult}
              />
            ))}
          </div>
        ) : null}

        {message.noteText ? (
          <p class="chat-message-note" role="status">{message.noteText}</p>
        ) : null}
      </div>
    </article>
  );
}
