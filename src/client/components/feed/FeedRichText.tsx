import { Fragment } from "preact";
import type { ComponentChildren } from "preact";
import {
  parseFeedInline,
  parseFeedRichText,
  type FeedRichInline,
} from "../../services/feedRichText";

export interface FeedRichTextProps {
  text: string;
  class?: string;
  onTagClick?: (tag: string) => void;
}

function renderInlineNodes(
  nodes: FeedRichInline[],
  onTagClick?: (tag: string) => void,
): ComponentChildren[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "link":
        return (
          <a
            key={index}
            class="feed-rich-link"
            href={node.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={(event) => event.stopPropagation()}
          >
            {node.label}
          </a>
        );
      case "strong":
        return <strong key={index}>{renderInlineNodes(node.children, onTagClick)}</strong>;
      case "em":
        return <em key={index}>{renderInlineNodes(node.children, onTagClick)}</em>;
      case "code":
        return <code key={index} class="feed-rich-code">{node.value}</code>;
      case "tag":
        return onTagClick ? (
          <button
            key={index}
            type="button"
            class="feed-rich-tag"
            onClick={(event) => {
              event.stopPropagation();
              onTagClick(node.value);
            }}
          >
            #{node.value}
          </button>
        ) : (
          <span key={index} class="feed-rich-tag">#{node.value}</span>
        );
      case "mention":
        return <span key={index} class="feed-rich-mention">@{node.value}</span>;
      default:
        return node.value;
    }
  });
}

function renderLines(lines: string[], onTagClick?: (tag: string) => void): ComponentChildren[] {
  return lines.map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {renderInlineNodes(parseFeedInline(line), onTagClick)}
    </Fragment>
  ));
}

/**
 * 安全富文本渲染：解析结果只经 Preact VNode 输出，永远不会作为 HTML 注入。
 * 外链统一新窗口打开并阻止冒泡；#话题 在传入 onTagClick 时渲染为可点击按钮。
 */
export function FeedRichText({ text, class: className, onTagClick }: FeedRichTextProps) {
  const blocks = parseFeedRichText(text);
  const classes = ["feed-rich", className || ""].filter(Boolean).join(" ");

  return (
    <div class={classes}>
      {blocks.map((block, index) => {
        if (block.type === "quote") {
          return (
            <blockquote key={index}>
              {renderLines(block.lines, onTagClick)}
            </blockquote>
          );
        }
        if (block.type === "list") {
          const items = block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInlineNodes(parseFeedInline(item), onTagClick)}</li>
          ));
          return block.ordered ? (
            <ol key={index} start={block.start}>{items}</ol>
          ) : (
            <ul key={index}>{items}</ul>
          );
        }
        if (block.type === "hr") {
          return <hr key={index} />;
        }
        return <p key={index}>{renderLines(block.lines, onTagClick)}</p>;
      })}
    </div>
  );
}
