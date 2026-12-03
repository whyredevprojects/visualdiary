import type { BootData } from "../../shared/viewer";
import { ButtonLink, Layout } from "../components/Layout";

/** Any path that isn't a page (design.md §6.8). */
export function NotFound({ boot }: { boot: BootData | null }) {
  return (
    <Layout boot={boot} className="dd-not-found">
      <div className="dd-not-found__slot" aria-hidden="true">
        <span className="dd-label">Empty</span>
      </div>
      <h1 className="dd-h1">Nothing in this compartment</h1>
      <p className="dd-not-found__text">There's no page at this address.</p>
      <ButtonLink href="/">Back to the drawer</ButtonLink>
    </Layout>
  );
}
