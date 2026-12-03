import { BOOT_ELEMENT_ID, type BootData } from "../shared/viewer";

/**
 * Turns a prerendered public page into the signed-in shell: the signed-out
 * markup inside #root is dropped (the client renders the signed-in page
 * there), and the viewer is inlined as a JSON data block. No flash of the
 * signed-out page, no extra request for the session.
 */
export function signedInPage(page: Response, boot: BootData): Response {
  const json = serializeBoot(boot);
  const rewritten = new HTMLRewriter()
    .on("div#root", {
      element(el) {
        el.setInnerContent("");
      },
    })
    .on("head", {
      element(el) {
        el.append(`<script type="application/json" id="${BOOT_ELEMENT_ID}">${json}</script>`, {
          html: true,
        });
      },
    })
    .transform(page);
  const res = new Response(rewritten.body, rewritten);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Vary", "Cookie");
  res.headers.delete("ETag");
  res.headers.delete("Last-Modified");
  res.headers.delete("Content-Length");
  return res;
}

/** The same page for a signed-out visitor; it still depends on the cookie. */
export function signedOutPage(page: Response): Response {
  const res = new Response(page.body, page);
  res.headers.set("Cache-Control", "private, no-cache");
  res.headers.set("Vary", "Cookie");
  return res;
}

/**
 * JSON that is safe inside a <script> element: `<` is escaped so no value
 * can close the element or open a comment.
 */
export function serializeBoot(boot: BootData): string {
  return JSON.stringify(boot).replace(/</g, "\\u003c");
}

export function isHtml(res: Response): boolean {
  return (res.headers.get("Content-Type") ?? "").startsWith("text/html");
}
