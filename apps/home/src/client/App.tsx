import { useEffect } from "react";
import { type PageId, titleFor } from "../shared/pages";
import type { BootData } from "../shared/viewer";
import { About } from "./pages/About";
import { Home } from "./pages/Home";
import { NotFound } from "./pages/NotFound";
import { Privacy } from "./pages/Privacy";
import { Terms } from "./pages/Terms";

/** The page this document is, signed-in (with `boot`) or signed-out. */
export function App({ page, boot }: { page: PageId; boot: BootData | null }) {
  useEffect(() => {
    document.title = titleFor(page, boot !== null);
  }, [page, boot]);
  switch (page) {
    case "home":
      return <Home boot={boot} />;
    case "about":
      return <About boot={boot} />;
    case "privacy":
      return <Privacy boot={boot} />;
    case "terms":
      return <Terms boot={boot} />;
    default:
      return <NotFound boot={boot} />;
  }
}
