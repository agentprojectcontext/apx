import { safeSignatureHtml } from "@apx/protocol";
import { useApx } from "@apx/ui";

/** Never load active markup, even while the owner is editing an unsaved fragment. */
export function SignaturePreview({ html, title, inline = false }: { html: string; title: string; inline?: boolean }) {
  const { mode } = useApx();
  if (!html.trim() || !safeSignatureHtml(html)) return null;
  // ui: a mismatched frame scheme paints an opaque canvas even over a transparent body.
  const style = inline
    ? `:root{color-scheme:${mode}}body{margin:0;color:CanvasText;overflow-wrap:anywhere}table{max-width:100%}a{pointer-events:none}`
    : ":root{color-scheme:light}body{margin:12px;color:CanvasText;background:Canvas}";
  return (
    <iframe
      className={inline ? "mailcard__preview" : "sig__preview"}
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'"><meta name="referrer" content="no-referrer"><style>${style}body{font:14px/1.45 system-ui,sans-serif}img{max-width:100%}</style>${html}`}
    />
  );
}
