import { Link } from "react-router";
import { EmptyState } from "../components/ui";
import { paths } from "../paths";

export function NotFoundPage() {
  return (
    <div className="sg-column sg-notfound wa-stack wa-gap-l">
      <h1 className="wa-heading-xl">Nothing here</h1>
      <EmptyState icon="hourglass-half">This page doesn't exist, or it has moved.</EmptyState>
      <p className="sg-center">
        <Link to={paths.now()}>Go to Now</Link>
      </p>
    </div>
  );
}
