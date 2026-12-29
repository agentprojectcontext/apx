import { safeSignatureHtml } from "@apx/protocol";

/** Never load active markup, even while the owner is editing an unsaved fragment. */
export function SignaturePreview({ html, title }: { html: string; title: string }) {
  if (!html.trim() || !safeSignatureHtml(html)) return null;
  return (
    <iframe
      className="sig__preview"
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      // ui: show mail on white in either panel theme.
      srcDoc={`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'"><meta name="referrer" content="no-referrer"><style>body{margin:12px;font:14px/1.45 system-ui,sans-serif;color:#222;background:#fff}img{max-width:100%}</style>${html}`}
    />
  );
}
