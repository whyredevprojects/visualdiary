import { Link } from "react-router";
import { EmptyState } from "../components/ui";
import { paths } from "../paths";

export function NotFoundPage() {
  return (
    <div className="tm-column tm-notfound wa-stack wa-gap-l">
      <h1 className="wa-heading-xl">Nothing here</h1>
      <EmptyState icon="water">This page doesn't exist, or it has moved.</EmptyState>
      <p className="tm-center">
        <Link to={paths.today()}>Go to Today</Link>
      </p>
    </div>
  );
}
