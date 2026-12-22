import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import {
  createSlugger,
  escapeHtml,
  getExternalLinkHref,
  isRawOpenmdAssetUrl,
  sanitizeMarkdownUrl,
} from './markdownUtils.ts';
import { parseFrontmatter, type FrontmatterField } from './frontmatterUtils.ts';
import { preprocessMdxForPreview, type MdxPreviewSummary } from './mdxUtils.ts';

export type CalloutType = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';

export interface ExportCalloutLabels {
  NOTE?: string;
  TIP?: string;
  IMPORTANT?: string;
  WARNING?: string;
  CAUTION?: string;
}

export interface ExportCardLabels {
  frontmatterTitle?: string;
  mdxSummaryTitle?: string;
  mdxImports?: string;
  mdxExports?: string;
  mdxComponents?: string;
}

export interface ExportRenderOptions {
  baseDir?: string;
  inlineLocalImages?: boolean;
  readImageBase64?: (src: string, baseDir?: string) => Promise<string>;
  renderMermaid?: (code: string) => Promise<string>;
  calloutLabels?: ExportCalloutLabels;
  isMdx?: boolean;
  cardLabels?: ExportCardLabels;
}

const DEFAULT_CALLOUT_LABELS: Record<CalloutType, string> = {
  NOTE: 'Note',
  TIP: 'Tip',
  IMPORTANT: 'Important',
  WARNING: 'Warning',
  CAUTION: 'Caution',
};

const EXTERNAL_OR_NON_LOCAL_IMAGE_RE = /^(?:https?:|data:|blob:|\/\/)/i;
const SAFE_INLINED_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|svg\+xml);base64,/i;
const MERMAID_PLACEHOLDER_RE = /<div class="mermaid-wrapper" data-openmd-mermaid-idx="(\d+)"><\/div>/g;
const IMG_PLACEHOLDER_TAG_RE = /<img\b[^>]*\bdata-openmd-img-idx="(\d+)"[^>]*>/g;
const CALLOUT_MARKER_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s|$)/i;

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (!children) return '';
  if (Array.isArray(children)) return children.map(extractCodeText).join('');
  if (React.isValidElement(children) && (children.props as { children?: React.ReactNode })?.children) {
    return extractCodeText((children.props as { children?: React.ReactNode }).children);
  }
  return '';
}

function detectCalloutType(children: React.ReactNode): CalloutType | null {
  for (const child of React.Children.toArray(children)) {
    if (typeof child === 'string' && !child.trim()) {
      continue;
    }
    if (!React.isValidElement(child)) {
      return null;
    }
    const childProps = child.props as { children?: React.ReactNode };
    if (!childProps?.children) {
      return null;
    }
    const pChildren = React.Children.toArray(childProps.children);
    if (pChildren.length > 0 && typeof pChildren[0] === 'string') {
      const match = pChildren[0].match(CALLOUT_MARKER_RE);
      if (match) {
        return match[1].toUpperCase() as CalloutType;
      }
    }
    return null;
  }
  return null;
}

function cleanCalloutChildren(children: React.ReactNode, tag: CalloutType): React.ReactNode {
  let cleaned = false;
  const tagRe = new RegExp(`^\\s*\\[!${tag}\\]\\s*\\n?`, 'i');

  return React.Children.map(children, (child) => {
    if (cleaned || !React.isValidElement(child)) return child;
    const childProps = (child.props as { children?: React.ReactNode }) || {};
    if (!childProps.children) return child;

    const pChildren = React.Children.toArray(childProps.children);
    if (pChildren.length > 0 && typeof pChildren[0] === 'string' && tagRe.test(pChildren[0])) {
      cleaned = true;
      const newFirst = pChildren[0].replace(tagRe, '');
      const newChildren = [newFirst, ...pChildren.slice(1)].filter((c) => c !== '');
      if (newChildren.length === 0) {
        return null;
      }
      return React.cloneElement(child, { ...childProps, children: newChildren } as any);
    }
    return child;
  });
}

function renderCodeBlockFallback(code: string, lang?: string): string {
  const label = escapeHtml(lang || 'text');
  const codeClass = lang ? `hljs language-${escapeHtml(lang)}` : 'hljs';
  return `<div class="code-block-wrapper"><div class="code-block-header"><span>${label}</span></div><pre><code class="${codeClass}">${escapeHtml(code)}</code></pre></div>`;
}

function stripImgPlaceholderAttr(tag: string): string {
  return tag.replace(/\s+data-openmd-img-idx="\d+"/, '');
}

function renderFrontmatterFieldValueHtml(value: FrontmatterField['value']): string {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '<span class="frontmatter-empty">[]</span>';
    }
    return value
      .map((item) => `<span class="frontmatter-tag">${escapeHtml(item)}</span>`)
      .join('');
  }
  if (typeof value === 'boolean') {
    const cls = value ? 'frontmatter-bool frontmatter-bool-true' : 'frontmatter-bool frontmatter-bool-false';
    return `<span class="${cls}">${value ? 'true' : 'false'}</span>`;
  }
  return `<span>${escapeHtml(String(value))}</span>`;
}

function renderFrontmatterCardHtml(
  fields: FrontmatterField[],
  title: string
): string {
  const rows = fields
    .map(
      (field) =>
        `<div class="frontmatter-key">${escapeHtml(field.key)}</div>` +
        `<div class="frontmatter-value">${renderFrontmatterFieldValueHtml(field.value)}</div>`
    )
    .join('');

  return `<section class="frontmatter-card"><div class="frontmatter-card-header">${escapeHtml(title)}</div><div class="frontmatter-grid">${rows}</div></section>`;
}

function renderMdxSummaryCardHtml(
  summary: MdxPreviewSummary,
  labels: Required<Pick<ExportCardLabels, 'mdxSummaryTitle' | 'mdxImports' | 'mdxExports' | 'mdxComponents'>>
): string {
  const sections: string[] = [];

  if (summary.imports.length > 0) {
    const items = summary.imports
      .map((imp) => `<code>${escapeHtml(imp)}</code>`)
      .join('');
    sections.push(
      `<div class="mdx-summary-section"><div class="mdx-summary-label">${escapeHtml(labels.mdxImports)}</div><div class="mdx-summary-list">${items}</div></div>`
    );
  }

  if (summary.exports.length > 0) {
    const items = summary.exports
      .map((exp) => `<code>${escapeHtml(exp)}</code>`)
      .join('');
    sections.push(
      `<div class="mdx-summary-section"><div class="mdx-summary-label">${escapeHtml(labels.mdxExports)}</div><div class="mdx-summary-list">${items}</div></div>`
    );
  }

  if (summary.components.length > 0) {
    const badges = summary.components
      .map((comp) => `<span class="mdx-component-badge">&lt;${escapeHtml(comp)} /&gt;</span>`)
      .join('');
    sections.push(
      `<div class="mdx-summary-section"><div class="mdx-summary-label">${escapeHtml(labels.mdxComponents)}</div><div class="mdx-summary-badges">${badges}</div></div>`
    );
  }

  return `<section class="mdx-summary-card"><div class="mdx-summary-card-header">${escapeHtml(labels.mdxSummaryTitle)}</div><div class="mdx-summary-body">${sections.join('')}</div></section>`;
}

/**
 * Renders Markdown to standalone static HTML in any environment (browser or Node),
 * independent of whether Preview is mounted.
 */
export async function renderMarkdownForExport(
  markdown: string,
  options: ExportRenderOptions = {}
): Promise<string> {
  const {
    baseDir,
    inlineLocalImages = true,
    readImageBase64,
    renderMermaid,
    calloutLabels,
    isMdx = false,
    cardLabels,
  } = options;

  const frontmatter = parseFrontmatter(markdown);
  const bodyAfterFrontmatter = frontmatter ? frontmatter.body : markdown;
  const mdxPreprocessed = preprocessMdxForPreview(bodyAfterFrontmatter, isMdx);
  const effectiveMarkdown = mdxPreprocessed.markdown;

  const mermaidBlocks: string[] = [];
  const localImages: string[] = [];
  const shouldInlineImages = Boolean(inlineLocalImages && readImageBase64);
  const slugger = createSlugger();

  const makeHeading =
    (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
    ({ node: _node, children, id, ...props }: any) => {
      const computedId = id || slugger(extractCodeText(children)) || undefined;
      return React.createElement(Tag, { ...props, id: computedId }, children);
    };

  const components: Components = {
    h1: makeHeading('h1'),
    h2: makeHeading('h2'),
    h3: makeHeading('h3'),
    h4: makeHeading('h4'),
    h5: makeHeading('h5'),
    h6: makeHeading('h6'),

    a({ node: _node, href, children, ...props }) {
      const safeHref = typeof href === 'string' ? sanitizeMarkdownUrl(href) : '';
      if (!safeHref) {
        return React.createElement('a', props, children);
      }
      if (safeHref.startsWith('#')) {
        return React.createElement('a', { ...props, href: safeHref }, children);
      }
      const externalHref = getExternalLinkHref(safeHref);
      if (externalHref) {
        return React.createElement(
          'a',
          { ...props, href: externalHref, target: '_blank', rel: 'noopener noreferrer' },
          children
        );
      }
      return React.createElement('a', { ...props, href: safeHref }, children);
    },

    input({ node: _node, checked, disabled: _disabled, ...props }) {
      if (props.type === 'checkbox') {
        return React.createElement('input', {
          ...props,
          type: 'checkbox',
          checked: Boolean(checked),
          disabled: true,
          readOnly: true,
          style: { marginRight: 8 },
        });
      }
      return React.createElement('input', props);
    },

    pre({ children }) {
      const codeEl = React.isValidElement(children) ? (children as React.ReactElement<any>) : null;
      const className = codeEl?.props?.className || '';
      const match = /language-([\w-]+)/.exec(className);
      const lang = match ? match[1] : undefined;
      const codeChildren = codeEl ? codeEl.props?.children : children;
      const rawCode = extractCodeText(codeChildren);

      if (lang === 'mermaid') {
        if (renderMermaid) {
          const idx = mermaidBlocks.push(rawCode) - 1;
          return React.createElement('div', {
            className: 'mermaid-wrapper',
            'data-openmd-mermaid-idx': String(idx),
          });
        }
        return React.createElement(
          'div',
          { className: 'code-block-wrapper' },
          React.createElement(
            'div',
            { className: 'code-block-header' },
            React.createElement('span', null, 'mermaid')
          ),
          React.createElement(
            'pre',
            null,
            React.createElement('code', { className: 'hljs language-mermaid' }, rawCode)
          )
        );
      }

      const codeClassName = className || (lang ? `hljs language-${lang}` : 'hljs');
      return React.createElement(
        'div',
        { className: 'code-block-wrapper' },
        React.createElement(
          'div',
          { className: 'code-block-header' },
          React.createElement('span', null, lang || 'text')
        ),
        React.createElement(
          'pre',
          null,
          React.createElement('code', { className: codeClassName }, codeChildren)
        )
      );
    },

    code({ node: _node, className, children, ...props }) {
      return React.createElement('code', { className, ...props }, children);
    },

    img({ node: _node, src, alt, ...props }) {
      if (!src || isRawOpenmdAssetUrl(src)) {
        return null;
      }
      if (shouldInlineImages && !EXTERNAL_OR_NON_LOCAL_IMAGE_RE.test(src.trim())) {
        const idx = localImages.push(src) - 1;
        return React.createElement('img', {
          ...props,
          src,
          alt: alt || '',
          'data-openmd-img-idx': String(idx),
        });
      }
      return React.createElement('img', { ...props, src, alt: alt || '' });
    },

    blockquote({ children }) {
      const type = detectCalloutType(children);
      if (type) {
        const label = calloutLabels?.[type] || DEFAULT_CALLOUT_LABELS[type];
        return React.createElement(
          'div',
          { className: `callout callout-${type.toLowerCase()}` },
          React.createElement(
            'div',
            { className: 'callout-header' },
            React.createElement('span', null, label)
          ),
          React.createElement('div', null, cleanCalloutChildren(children, type))
        );
      }
      return React.createElement('blockquote', null, children);
    },

    table({ children }) {
      return React.createElement(
        'div',
        { style: { overflowX: 'auto', margin: '1.4em 0' } },
        React.createElement('table', null, children)
      );
    },
  };

  let html = renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      {
        urlTransform: sanitizeMarkdownUrl,
        remarkPlugins: [remarkGfm, remarkMath],
        rehypePlugins: [rehypeKatex, rehypeHighlight],
        components,
      },
      effectiveMarkdown
    )
  );

  if (renderMermaid && mermaidBlocks.length > 0) {
    const renderedMermaid: string[] = [];
    for (const code of mermaidBlocks) {
      try {
        const svg = await renderMermaid(code);
        renderedMermaid.push(
          svg ? `<div class="mermaid-wrapper">${svg}</div>` : renderCodeBlockFallback(code, 'mermaid')
        );
      } catch {
        renderedMermaid.push(renderCodeBlockFallback(code, 'mermaid'));
      }
    }
    html = html.replace(MERMAID_PLACEHOLDER_RE, (_match, rawIdx) => {
      const idx = Number(rawIdx);
      return renderedMermaid[idx] ?? '';
    });
  }

  if (shouldInlineImages && readImageBase64 && localImages.length > 0) {
    const cache = new Map<string, Promise<string | null>>();
    const loadImage = (src: string): Promise<string | null> => {
      const cached = cache.get(src);
      if (cached) return cached;
      const promise = readImageBase64(src, baseDir)
        .then((dataUrl) => (SAFE_INLINED_DATA_IMAGE_RE.test(dataUrl) ? dataUrl : null))
        .catch(() => null);
      cache.set(src, promise);
      return promise;
    };

    const resolvedDataUrls = await Promise.all(localImages.map((src) => loadImage(src)));
    html = html.replace(IMG_PLACEHOLDER_TAG_RE, (fullTag, rawIdx) => {
      const idx = Number(rawIdx);
      const dataUrl = resolvedDataUrls[idx];
      const cleanedTag = stripImgPlaceholderAttr(fullTag);
      if (!dataUrl) {
        return cleanedTag;
      }
      return cleanedTag.replace(/\bsrc="[^"]*"/, () => `src="${escapeHtml(dataUrl)}"`);
    });
  }

  const cardPrefixes: string[] = [];
  if (frontmatter) {
    cardPrefixes.push(
      renderFrontmatterCardHtml(frontmatter.fields, cardLabels?.frontmatterTitle || 'Properties')
    );
  }
  if (mdxPreprocessed.summary) {
    cardPrefixes.push(
      renderMdxSummaryCardHtml(mdxPreprocessed.summary, {
        mdxSummaryTitle: cardLabels?.mdxSummaryTitle || 'MDX Summary',
        mdxImports: cardLabels?.mdxImports || 'Imports',
        mdxExports: cardLabels?.mdxExports || 'Exports',
        mdxComponents: cardLabels?.mdxComponents || 'Components',
      })
    );
  }

  return cardPrefixes.length > 0 ? `${cardPrefixes.join('')}${html}` : html;
}
