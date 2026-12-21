import React from 'react';
import { ExternalLink } from 'lucide-react';

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    const token = match[0];
    if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        const href = m[2];
        const safe = href.startsWith('/') || href.startsWith('https://') || href.startsWith('http://');
        if (safe) {
          nodes.push(
            <a
              key={key++}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-brand-teal hover:underline font-medium"
            >
              {m[1]}
              <ExternalLink className="w-3 h-3" />
            </a>
          );
        } else {
          nodes.push(m[1]);
        }
      }
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key++} className="font-mono text-[12px] px-1.5 py-0.5 rounded bg-stone-soft text-navy-900 border border-stone-line">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*')) {
      nodes.push(
        <em key={key++} className="italic text-ink-secondary">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

export const MarkdownView: React.FC<{ content: string }> = ({ content }) => {
  const lines = (content || '').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];

  const flushList = (keyBase: number) => {
    if (listItems.length > 0) {
      blocks.push(
        <ul key={`ul-${keyBase}`} className="list-disc pl-5 space-y-1 text-sm text-ink-secondary my-2">
          {listItems}
        </ul>
      );
      listItems = [];
    }
  };

  lines.forEach((raw, idx) => {
    const trimmed = raw.trim();
    if (/^---+$/.test(trimmed)) {
      flushList(idx);
      blocks.push(<hr key={`hr-${idx}`} className="border-stone-line my-3" />);
      return;
    }
    if (trimmed.startsWith('### ')) {
      flushList(idx);
      blocks.push(
        <h3 key={`h3-${idx}`} className="font-display text-sm font-bold text-navy-900 mt-3 mb-1">
          {renderInline(trimmed.slice(4))}
        </h3>
      );
      return;
    }
    if (trimmed.startsWith('## ')) {
      flushList(idx);
      blocks.push(
        <h2 key={`h2-${idx}`} className="font-display text-base font-bold text-navy-900 mt-4 mb-1.5 pb-1 border-b border-stone-line">
          {renderInline(trimmed.slice(3))}
        </h2>
      );
      return;
    }
    if (trimmed.startsWith('# ')) {
      flushList(idx);
      blocks.push(
        <h1 key={`h1-${idx}`} className="font-display text-lg font-bold text-navy-900 mt-3 mb-2">
          {renderInline(trimmed.slice(2))}
        </h1>
      );
      return;
    }
    if (/^(\*|-|\d+\.)\s+/.test(trimmed)) {
      listItems.push(
        <li key={`li-${idx}`} className="leading-relaxed">
          {renderInline(trimmed.replace(/^(\*|-|\d+\.)\s+/, ''))}
        </li>
      );
      return;
    }
    if (!trimmed) {
      flushList(idx);
      return;
    }
    flushList(idx);
    blocks.push(
      <p key={`p-${idx}`} className="text-sm text-ink-secondary leading-relaxed my-1.5">
        {renderInline(raw)}
      </p>
    );
  });
  flushList(lines.length);

  return <div className="space-y-0.5">{blocks}</div>;
};
