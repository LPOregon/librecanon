// Shared Markdown renderer: external links open in a new tab with rel
// hardening, and raw HTML is never rendered (no rehype-raw).
import ReactMarkdown from "react-markdown";

export function isExternalHref(href: string | undefined): boolean {
  return /^https?:\/\//i.test(href ?? "");
}

export function isSafeHref(href: string | undefined): boolean {
  if (!href) return true;
  if (isExternalHref(href)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href);
}

export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown
      components={{
        a: ({ href, children: linkChildren }) => {
          if (!href || !isSafeHref(href)) return <span>{linkChildren}</span>;
          if (!isExternalHref(href)) return <a href={href}>{linkChildren}</a>;
          return (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {linkChildren}
            </a>
          );
        },
      }}
    >
      {children}
    </ReactMarkdown>
  );
}
