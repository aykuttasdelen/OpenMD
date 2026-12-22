import React, {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Copy, Check, Info, Lightbulb, AlertTriangle, ShieldAlert, AlertCircle, ChevronDown, ChevronRight, Code2, Tags } from 'lucide-react';
import {
  createSlugger,
  getDirname,
  getExternalLinkHref,
  hasMathSyntax,
  parseRelativeMarkdownLink,
  resolvePreviewImageSrc,
  sanitizeMarkdownUrl
} from '../utils/markdownUtils';
import { parseFrontmatter, type FrontmatterField } from '../utils/frontmatterUtils';
import { preprocessMdxForPreview, type MdxPreviewSummary } from '../utils/mdxUtils';
import { splitMarkdownBlocks } from '../utils/previewBlocks';
import { collectPreviewScrollAnchors, mapPreviewScrollTopToLine } from '../utils/scrollSync';
import { useTranslation } from '../i18n/LanguageContext';

interface PreviewProps {
  content: string;
  theme: 'dark' | 'light' | 'auto';
  fontSize?: number;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  activeFilePath?: string;
  rootPath?: string;
  baseDir?: string;
  onToggleTask?: (taskIndex: number, checked: boolean) => void;
  onNavigateRelativeLink?: (targetPath: string, hash: string | null) => void;
  onPreviewScroll?: (topLine: number) => void;
}

const MAX_MERMAID_CACHE = 50;
const mermaidSvgCache = new Map<string, string>();
const BASE_REMARK_PLUGINS = [remarkGfm];
const BASE_REHYPE_PLUGINS = [rehypeHighlight];

type MermaidApi = typeof import('mermaid')['default'];
type MathPlugins = {
  remarkMath: typeof import('remark-math')['default'];
  rehypeKatex: typeof import('rehype-katex')['default'];
};

let mermaidPromise: Promise<MermaidApi> | null = null;
let mathPluginsPromise: Promise<MathPlugins> | null = null;
let loadedMathPlugins: MathPlugins | null = null;

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((mod) => mod.default)
      .catch((err) => {
        mermaidPromise = null;
        throw err;
      });
  }
  return mermaidPromise;
}

function loadMathPlugins(): Promise<MathPlugins> {
  if (!mathPluginsPromise) {
    mathPluginsPromise = Promise.all([
      import('remark-math'),
      import('rehype-katex'),
      import('katex/dist/katex.min.css'),
    ])
      .then(([remarkMathMod, rehypeKatexMod]) => {
        const plugins: MathPlugins = {
          remarkMath: remarkMathMod.default,
          rehypeKatex: rehypeKatexMod.default,
        };
        loadedMathPlugins = plugins;
        return plugins;
      })
      .catch((err) => {
        mathPluginsPromise = null;
        throw err;
      });
  }
  return mathPluginsPromise;
}

function getCachedMermaidSvg(key: string): string | undefined {
  const cached = mermaidSvgCache.get(key);
  if (cached !== undefined) {
    mermaidSvgCache.delete(key);
    mermaidSvgCache.set(key, cached);
  }
  return cached;
}

function setCachedMermaidSvg(key: string, svg: string): void {
  if (mermaidSvgCache.has(key)) {
    mermaidSvgCache.delete(key);
  } else if (mermaidSvgCache.size >= MAX_MERMAID_CACHE) {
    const oldestKey = mermaidSvgCache.keys().next().value;
    if (oldestKey !== undefined) {
      mermaidSvgCache.delete(oldestKey);
    }
  }
  mermaidSvgCache.set(key, svg);
}

// Mermaid diagram renderer
const MermaidDiagram: React.FC<{ code: string; isDark: boolean }> = ({ code, isDark }) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const cacheKey = `${isDark ? 'd' : 'l'}:${code}`;
  const [svgContent, setSvgContent] = useState<string>(() => getCachedMermaidSvg(cacheKey) ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cached = getCachedMermaidSvg(cacheKey);
    if (cached !== undefined) {
      setSvgContent(cached);
      setError(null);
      return;
    }

    let cancelled = false;
    loadMermaid()
      .then((mermaid) => {
        if (cancelled) return;
        mermaid.initialize({
          startOnLoad: false,
          theme: isDark ? 'dark' : 'default',
          securityLevel: 'strict',
          fontFamily: 'var(--font-ui)'
        });

        const id = `mermaid-${Math.random().toString(36).substring(2, 9)}`;
        return mermaid.render(id, code);
      })
      .then((result) => {
        if (cancelled || !result) return;
        setCachedMermaidSvg(cacheKey, result.svg);
        setSvgContent(result.svg);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('Mermaid render error:', err);
        setError(t('preview.diagramError'));
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, code, isDark, t]);

  if (error) {
    return (
      <div className="mermaid-wrapper" style={{ color: 'var(--danger-color)', fontSize: 13 }}>
        {error}
      </div>
    );
  }

  return (
    <div 
      className="mermaid-wrapper" 
      ref={containerRef}
      dangerouslySetInnerHTML={{ __html: svgContent }}
    />
  );
};

// Helper to recursively extract plain text from React children (rehype-highlight token trees)
function extractCodeText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (!children) return '';
  if (Array.isArray(children)) return children.map(extractCodeText).join('');
  if (React.isValidElement(children) && (children.props as any)?.children) {
    return extractCodeText((children.props as any).children);
  }
  return '';
}

// Code block with Copy button
interface CodeBlockProps {
  language?: string;
  className?: string;
  rawCode: string;
  isDark: boolean;
  children: React.ReactNode;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ language, className, rawCode, isDark, children }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(rawCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (language === 'mermaid') {
    return <MermaidDiagram code={rawCode} isDark={isDark} />;
  }

  const codeClassName = className || (language ? `hljs language-${language}` : 'hljs');

  return (
    <div className="code-block-wrapper">
      <div className="code-block-header">
        <span>{language || 'text'}</span>
        <button className="copy-code-btn" onClick={handleCopy} title={t('preview.copy')}>
          {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
          <span>{copied ? t('preview.copied') : t('preview.copy')}</span>
        </button>
      </div>
      <pre>
        <code className={codeClassName}>
          {children}
        </code>
      </pre>
    </div>
  );
};

// Helper to remove [!TAG] tag from callout body
function cleanCalloutChildren(children: React.ReactNode, tag: string): React.ReactNode {
  let cleaned = false;
  return React.Children.map(children, (child) => {
    if (cleaned || !React.isValidElement(child)) return child;
    const childProps = (child.props as any) || {};
    if (!childProps.children) return child;

    const pChildren = React.Children.toArray(childProps.children);
    if (pChildren.length > 0 && typeof pChildren[0] === 'string') {
      const regex = new RegExp(`^\\s*\\[!${tag}\\]\\s*\\n?`, 'i');
      if (regex.test(pChildren[0])) {
        cleaned = true;
        const newFirst = pChildren[0].replace(regex, '');
        const newChildren = [newFirst, ...pChildren.slice(1)].filter(c => c !== '');
        if (newChildren.length === 0) {
          return null;
        }
        return React.cloneElement(child, { ...childProps, children: newChildren });
      }
    }
    return child;
  });
}

// Renders preview images via zero-copy openmd-asset:// in Tauri mode or relative path fallback on web
const PreviewImage: React.FC<{
  src?: string;
  alt?: string;
  effectiveBaseDir?: string;
  searchDirs?: string;
  onImageClick?: (src: string, alt: string) => void;
  [key: string]: any;
}> = ({ node: _node, src = '', alt = '', effectiveBaseDir, searchDirs, onImageClick, style, ...props }) => {
  const { t } = useTranslation();
  const resolvedSrc = resolvePreviewImageSrc(src, effectiveBaseDir, searchDirs);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!resolvedSrc || failedSrc === resolvedSrc) {
    return null;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      onClick={() => onImageClick?.(resolvedSrc, alt || '')}
      onError={() => {
        if (!resolvedSrc.startsWith('data:')) {
          setFailedSrc(resolvedSrc);
        }
      }}
      title={t('preview.clickToZoom')}
      style={{
        maxWidth: '100%',
        maxHeight: '360px',
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
        borderRadius: 'var(--radius-sm)',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
        margin: '12px auto',
        display: 'block',
        cursor: 'zoom-in',
        ...style
      }}
      {...props}
    />
  );
};

const FrontmatterCard: React.FC<{
  fields: FrontmatterField[];
  title: string;
  expanded: boolean;
  endLine?: number;
  onToggle: () => void;
}> = ({ fields, title, expanded, endLine = 1, onToggle }) => (
  <section className="frontmatter-card" data-line-start="1" data-line-end={endLine}>
    <button
      type="button"
      className="frontmatter-card-header frontmatter-card-toggle"
      onClick={onToggle}
      aria-expanded={expanded}
    >
      <span className="frontmatter-card-title">
        <Tags size={14} />
        <span>{title}</span>
        <span className="frontmatter-card-count">{fields.length}</span>
      </span>
      {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
    </button>
    {expanded && (
      <div className="frontmatter-grid">
        {fields.map((field, idx) => (
          <React.Fragment key={`${field.key}-${idx}`}>
            <div className="frontmatter-key">{field.key}</div>
            <div className="frontmatter-value">
              {Array.isArray(field.value) ? (
                field.value.length > 0 ? (
                  field.value.map((item, idx) => (
                    <span key={`${field.key}-${idx}`} className="frontmatter-tag">
                      {item}
                    </span>
                  ))
                ) : (
                  <span className="frontmatter-empty">[]</span>
                )
              ) : typeof field.value === 'boolean' ? (
                <span
                  className={`frontmatter-bool ${
                    field.value ? 'frontmatter-bool-true' : 'frontmatter-bool-false'
                  }`}
                >
                  {field.value ? 'true' : 'false'}
                </span>
              ) : (
                <span>{String(field.value)}</span>
              )}
            </div>
          </React.Fragment>
        ))}
      </div>
    )}
  </section>
);

const MdxSummaryCard: React.FC<{
  summary: MdxPreviewSummary;
  title: string;
  importsLabel: string;
  exportsLabel: string;
  componentsLabel: string;
  dataLineStart?: string;
}> = ({ summary, title, importsLabel, exportsLabel, componentsLabel, dataLineStart }) => (
  <section className="mdx-summary-card" data-line-start={dataLineStart}>
    <div className="mdx-summary-card-header">
      <Code2 size={14} />
      <span>{title}</span>
    </div>
    <div className="mdx-summary-body">
      {summary.imports.length > 0 && (
        <div className="mdx-summary-section">
          <div className="mdx-summary-label">{importsLabel}</div>
          <div className="mdx-summary-list">
            {summary.imports.map((imp, idx) => (
              <code key={`imp-${idx}`}>{imp}</code>
            ))}
          </div>
        </div>
      )}
      {summary.exports.length > 0 && (
        <div className="mdx-summary-section">
          <div className="mdx-summary-label">{exportsLabel}</div>
          <div className="mdx-summary-list">
            {summary.exports.map((exp, idx) => (
              <code key={`exp-${idx}`}>{exp}</code>
            ))}
          </div>
        </div>
      )}
      {summary.components.length > 0 && (
        <div className="mdx-summary-section">
          <div className="mdx-summary-label">{componentsLabel}</div>
          <div className="mdx-summary-badges">
            {summary.components.map((comp) => (
              <span key={comp} className="mdx-component-badge">
                {`<${comp} />`}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  </section>
);

type MarkdownComponents = React.ComponentProps<typeof ReactMarkdown>['components'];
type RemarkPlugins = React.ComponentProps<typeof ReactMarkdown>['remarkPlugins'];
type RehypePlugins = React.ComponentProps<typeof ReactMarkdown>['rehypePlugins'];

const HeadingSlugContext = createContext<((node?: object) => string | undefined) | null>(null);

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface PreviewBlockMarkdownProps {
  markdown: string;
  headingSlugs: readonly string[];
  remarkPlugins: RemarkPlugins;
  rehypePlugins: RehypePlugins;
  components: MarkdownComponents;
}

const PreviewBlockMarkdown = React.memo<PreviewBlockMarkdownProps>(
  ({ markdown, headingSlugs, remarkPlugins, rehypePlugins, components }) => {
    const cursorRef = useRef(0);
    const cacheRef = useRef(new WeakMap<object, string>());
    const prevHeadingSlugsRef = useRef(headingSlugs);
    if (prevHeadingSlugsRef.current !== headingSlugs) {
      cacheRef.current = new WeakMap<object, string>();
      prevHeadingSlugsRef.current = headingSlugs;
    }
    const slugsRef = useRef(headingSlugs);
    slugsRef.current = headingSlugs;
    cursorRef.current = 0;

    const resolveHeadingSlug = useCallback((node?: object): string | undefined => {
      const slugs = slugsRef.current;
      if (slugs.length === 0) return undefined;
      if (node) {
        const cached = cacheRef.current.get(node);
        if (cached !== undefined) return cached;
      }
      const idx = cursorRef.current;
      if (idx >= slugs.length) return undefined;
      const slug = slugs[idx];
      cursorRef.current = idx + 1;
      if (node) {
        cacheRef.current.set(node, slug);
      }
      return slug;
    }, []);

    return (
      <HeadingSlugContext.Provider value={resolveHeadingSlug}>
        <ReactMarkdown
          urlTransform={sanitizeMarkdownUrl}
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={components}
        >
          {markdown}
        </ReactMarkdown>
      </HeadingSlugContext.Provider>
    );
  },
  (prev, next) =>
    prev.markdown === next.markdown &&
    arraysEqual(prev.headingSlugs, next.headingSlugs) &&
    prev.remarkPlugins === next.remarkPlugins &&
    prev.rehypePlugins === next.rehypePlugins &&
    prev.components === next.components
);

interface PreviewBlockProps extends PreviewBlockMarkdownProps {
  startLine: number;
  endLine: number;
}

const PreviewBlock = React.memo<PreviewBlockProps>(
  ({ markdown, startLine, endLine, headingSlugs, remarkPlugins, rehypePlugins, components }) => (
    <div className="preview-block" data-line-start={startLine} data-line-end={endLine}>
      <PreviewBlockMarkdown
        markdown={markdown}
        headingSlugs={headingSlugs}
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
      />
    </div>
  ),
  (prev, next) =>
    prev.markdown === next.markdown &&
    prev.startLine === next.startLine &&
    prev.endLine === next.endLine &&
    arraysEqual(prev.headingSlugs, next.headingSlugs) &&
    prev.remarkPlugins === next.remarkPlugins &&
    prev.rehypePlugins === next.rehypePlugins &&
    prev.components === next.components
);

export const Preview: React.FC<PreviewProps> = React.memo(({ 
  content, 
  theme, 
  fontSize = 14,
  scrollRef,
  activeFilePath,
  rootPath,
  baseDir,
  onToggleTask,
  onNavigateRelativeLink,
  onPreviewScroll
}) => {
  const { t } = useTranslation();
  const isDark = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const [lightboxImg, setLightboxImg] = useState<{ src: string; alt: string } | null>(null);
  const [frontmatterExpanded, setFrontmatterExpanded] = useState(true);
  const sluggerRef = useRef(createSlugger());
  const onPreviewScrollRef = useRef(onPreviewScroll);
  onPreviewScrollRef.current = onPreviewScroll;
  const onToggleTaskRef = useRef(onToggleTask);
  onToggleTaskRef.current = onToggleTask;
  const onNavigateRelativeLinkRef = useRef(onNavigateRelativeLink);
  onNavigateRelativeLinkRef.current = onNavigateRelativeLink;
  const hasToggleTask = Boolean(onToggleTask);
  const hasNavigateRelativeLink = Boolean(onNavigateRelativeLink);
  const scrollRafRef = useRef<number | null>(null);
  const deferredContent = useDeferredValue(content);
  const isMdx = activeFilePath?.toLowerCase().endsWith('.mdx') ?? false;

  // For MDX files, preprocessing strips top-level imports/exports before splitting blocks,
  // so lineOffset remains exact for standard Markdown + frontmatter documents.
  const { frontmatter, lineOffset, mdxPreprocessed, renderedMarkdown, blocks } = useMemo(() => {
    const fm = parseFrontmatter(deferredContent);
    const body = fm ? fm.body : deferredContent;
    let fmLineOffset = 0;
    if (fm) {
      const prefixLen = deferredContent.length - fm.body.length;
      for (let i = 0; i < prefixLen; i++) {
        if (deferredContent.charCodeAt(i) === 10) fmLineOffset++;
      }
    }
    const mdx = preprocessMdxForPreview(body, isMdx);
    const md = mdx.markdown;
    const split = splitMarkdownBlocks(md, fmLineOffset);
    return {
      frontmatter: fm,
      lineOffset: fmLineOffset,
      mdxPreprocessed: mdx,
      renderedMarkdown: md,
      blocks: split.blocks,
    };
  }, [deferredContent, isMdx]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!lightboxImg) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightboxImg(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [lightboxImg]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (!onPreviewScrollRef.current || scrollRafRef.current !== null) return;
    const container = e.currentTarget;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!container.isConnected) return;
      const anchors = collectPreviewScrollAnchors(container);
      const topLine = mapPreviewScrollTopToLine(container.scrollTop, anchors);
      onPreviewScrollRef.current?.(topLine);
    });
  }, []);
  const mathNeeded = useMemo(() => hasMathSyntax(renderedMarkdown), [renderedMarkdown]);
  const [mathPlugins, setMathPlugins] = useState<MathPlugins | null>(() => loadedMathPlugins);

  useEffect(() => {
    if (!mathNeeded || mathPlugins) return;
    let cancelled = false;
    loadMathPlugins()
      .then((plugins) => {
        if (!cancelled) {
          setMathPlugins(plugins);
        }
      })
      .catch((err) => {
        console.warn('Failed to load math/KaTeX plugins:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [mathNeeded, mathPlugins]);

  const remarkPlugins = useMemo(
    () => (mathNeeded && mathPlugins ? [remarkGfm, mathPlugins.remarkMath] : BASE_REMARK_PLUGINS),
    [mathNeeded, mathPlugins]
  );

  const rehypePlugins = useMemo(
    () => (mathNeeded && mathPlugins ? [mathPlugins.rehypeKatex, rehypeHighlight] : BASE_REHYPE_PLUGINS),
    [mathNeeded, mathPlugins]
  );

  const components = useMemo(() => {
    const activeDir = activeFilePath ? getDirname(activeFilePath) : undefined;
    const effectiveBaseDir = activeDir || baseDir || rootPath;
    const searchDirs = [activeDir, baseDir, rootPath].filter(Boolean).join('\n') || undefined;

    const makeHeading =
      (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
      ({ node, children, id, ...props }: any) => {
        const resolveSlug = useContext(HeadingSlugContext);
        const computedId =
          id || resolveSlug?.(node) || sluggerRef.current(extractCodeText(children)) || undefined;
        return (
          <Tag id={computedId} {...props}>
            {children}
          </Tag>
        );
      };

    return {
      h1: makeHeading('h1'),
      h2: makeHeading('h2'),
      h3: makeHeading('h3'),
      h4: makeHeading('h4'),
      h5: makeHeading('h5'),
      h6: makeHeading('h6'),

      // Safe link handling: internal #hash scroll, external opener, relative markdown links, block unsafe navigation
      a({ node: _node, href, children, ...props }: any) {
        if (typeof href === 'string' && href.startsWith('#')) {
          return (
            <a
              {...props}
              href={href}
              onClick={(e) => {
                e.preventDefault();
                const container = e.currentTarget.closest('.preview-scroll-container') as HTMLElement | null;
                if (!container) return;
                const rawId = href.slice(1);
                if (!rawId) {
                  container.scrollTo({ top: 0, behavior: 'smooth' });
                  return;
                }
                let targetId = rawId;
                try {
                  targetId = decodeURIComponent(rawId);
                } catch {
                  targetId = rawId;
                }
                const targetLower = targetId.toLowerCase();
                const elements = Array.from(container.querySelectorAll<HTMLElement>('[id]'));
                const target =
                  elements.find((el) => el.id === targetId) ||
                  elements.find((el) => el.id === targetLower);
                if (target) {
                  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }}
            >
              {children}
            </a>
          );
        }

        const safeHref = getExternalLinkHref(href);
        if (safeHref) {
          return (
            <a
              {...props}
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                if (window.electronAPI?.openExternalUrl) {
                  void window.electronAPI.openExternalUrl(safeHref).catch((err) => {
                    console.warn('Failed to open external URL:', err);
                  });
                } else {
                  window.open(safeHref, '_blank', 'noopener,noreferrer');
                }
              }}
            >
              {children}
            </a>
          );
        }

        const relativeLink =
          typeof href === 'string' && hasNavigateRelativeLink
            ? parseRelativeMarkdownLink(href, activeFilePath)
            : null;
        if (relativeLink) {
          return (
            <a
              {...props}
              href={href}
              onClick={(e) => {
                e.preventDefault();
                onNavigateRelativeLinkRef.current?.(relativeLink.targetPath, relativeLink.hash);
              }}
            >
              {children}
            </a>
          );
        }

        return (
          <a
            {...props}
            href={undefined}
            onClick={(e) => e.preventDefault()}
          >
            {children}
          </a>
        );
      },

      // Interactive Task Checkboxes (indexed from DOM order so memoized components stay accurate)
      input({ node: _node, checked, disabled: _disabled, ...props }: any) {
        if (props.type === 'checkbox') {
          return (
            <input
              {...props}
              type="checkbox"
              checked={Boolean(checked)}
              onChange={(e) => {
                if (!onToggleTaskRef.current) return;
                const container = e.currentTarget.closest('.preview-scroll-container');
                const checkboxes = container
                  ? Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
                  : [];
                const currentIndex = checkboxes.indexOf(e.currentTarget);
                if (currentIndex >= 0) {
                  onToggleTaskRef.current(currentIndex, e.target.checked);
                }
              }}
              style={{ cursor: hasToggleTask ? 'pointer' : 'default', marginRight: 8 }}
            />
          );
        }
        return <input {...props} />;
      },

      // Custom code block renderer (wrapped inside pre)
      pre({ children }: any) {
        const codeEl = React.isValidElement(children) ? (children as React.ReactElement<any>) : null;
        if (codeEl) {
          const className = codeEl.props?.className || '';
          const match = /language-(\w+)/.exec(className);
          const lang = match ? match[1] : undefined;
          const codeChildren = codeEl.props?.children;
          const rawCode = extractCodeText(codeChildren);

          return (
            <CodeBlock
              language={lang}
              className={className}
              rawCode={rawCode}
              isDark={isDark}
            >
              {codeChildren}
            </CodeBlock>
          );
        }

        const rawCode = extractCodeText(children);
        return (
          <CodeBlock
            rawCode={rawCode}
            isDark={isDark}
          >
            {children}
          </CodeBlock>
        );
      },

      // Standard inline code tags
      code({ node: _node, className, children, ...props }: any) {
        return (
          <code className={className} {...props}>
            {children}
          </code>
        );
      },

      // Responsive image renderer with local asset resolution & auto-fallback
      img({ node: _node, src, alt, ...props }: any) {
        return (
          <PreviewImage
            src={src}
            alt={alt}
            effectiveBaseDir={effectiveBaseDir}
            searchDirs={searchDirs}
            onImageClick={(imgSrc, imgAlt) => setLightboxImg({ src: imgSrc, alt: imgAlt })}
            {...props}
          />
        );
      },

      // Custom blockquote / GitHub alerts with tag cleanup
      blockquote({ children }: any) {
        const textContent = React.Children.toArray(children)
          .map(child => (typeof child === 'object' && child !== null && 'props' in (child as any) ? (child as any).props.children : ''))
          .join(' ');

        if (typeof textContent === 'string') {
          const match = textContent.match(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i);
          if (match) {
            const type = match[1].toUpperCase();
            switch (type) {
              case 'NOTE':
                return (
                  <div className="callout callout-note">
                    <div className="callout-header">
                      <Info size={16} />
                      <span>{t('preview.calloutNote')}</span>
                    </div>
                    <div>{cleanCalloutChildren(children, 'NOTE')}</div>
                  </div>
                );
              case 'TIP':
                return (
                  <div className="callout callout-tip">
                    <div className="callout-header">
                      <Lightbulb size={16} />
                      <span>{t('preview.calloutTip')}</span>
                    </div>
                    <div>{cleanCalloutChildren(children, 'TIP')}</div>
                  </div>
                );
              case 'IMPORTANT':
                return (
                  <div className="callout callout-important">
                    <div className="callout-header">
                      <AlertCircle size={16} />
                      <span>{t('preview.calloutImportant')}</span>
                    </div>
                    <div>{cleanCalloutChildren(children, 'IMPORTANT')}</div>
                  </div>
                );
              case 'WARNING':
                return (
                  <div className="callout callout-warning">
                    <div className="callout-header">
                      <AlertTriangle size={16} />
                      <span>{t('preview.calloutWarning')}</span>
                    </div>
                    <div>{cleanCalloutChildren(children, 'WARNING')}</div>
                  </div>
                );
              case 'CAUTION':
                return (
                  <div className="callout callout-caution">
                    <div className="callout-header">
                      <ShieldAlert size={16} />
                      <span>{t('preview.calloutCaution')}</span>
                    </div>
                    <div>{cleanCalloutChildren(children, 'CAUTION')}</div>
                  </div>
                );
            }
          }
        }

        return <blockquote>{children}</blockquote>;
      },

      // Table wrapper
      table({ children }: any) {
        return <div className="preview-table-wrapper"><table>{children}</table></div>;
      }
    };
  }, [isDark, activeFilePath, baseDir, rootPath, hasToggleTask, hasNavigateRelativeLink, t]);

  sluggerRef.current = createSlugger();

  return (
    <div className="preview-scroll-container" ref={scrollRef} onScroll={handleScroll}>
      <div className="preview-content" style={{ fontSize: `${fontSize}px` }}>
        {frontmatter && (
          <FrontmatterCard
            fields={frontmatter.fields}
            title={t('preview.frontmatterTitle')}
            expanded={frontmatterExpanded}
            endLine={Math.max(1, lineOffset)}
            onToggle={() => setFrontmatterExpanded((prev) => !prev)}
          />
        )}
        {mdxPreprocessed.summary && (
          <MdxSummaryCard
            summary={mdxPreprocessed.summary}
            title={t('preview.mdxSummaryTitle')}
            importsLabel={t('preview.mdxImports')}
            exportsLabel={t('preview.mdxExports')}
            componentsLabel={t('preview.mdxComponents')}
            dataLineStart={frontmatter ? undefined : '1'}
          />
        )}
        {blocks.map((block) => (
          <PreviewBlock
            key={block.key}
            markdown={block.markdown}
            startLine={block.startLine}
            endLine={block.endLine}
            headingSlugs={block.headingSlugs}
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypePlugins}
            components={components}
          />
        ))}
      </div>

      {lightboxImg && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImg(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            backgroundColor: 'rgba(0, 0, 0, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            backdropFilter: 'blur(5px)',
            cursor: 'zoom-out'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              maxWidth: '90vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center'
            }}
          >
            <img
              src={lightboxImg.src}
              alt={lightboxImg.alt}
              style={{
                maxWidth: '100%',
                maxHeight: '82vh',
                objectFit: 'contain',
                borderRadius: '8px',
                boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)'
              }}
            />
            {lightboxImg.alt && (
              <span
                style={{
                  marginTop: '10px',
                  color: '#f8fafc',
                  fontSize: '13px',
                  background: 'rgba(15, 23, 42, 0.75)',
                  padding: '4px 12px',
                  borderRadius: '12px',
                  letterSpacing: '0.01em'
                }}
              >
                {lightboxImg.alt}
              </span>
            )}
            <button
              type="button"
              onClick={() => setLightboxImg(null)}
              style={{
                position: 'absolute',
                top: -12,
                right: -12,
                background: '#334155',
                color: '#ffffff',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                borderRadius: '50%',
                width: 28,
                height: 28,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                fontSize: 16,
                lineHeight: 1,
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)'
              }}
              title={t('preview.close')}
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
