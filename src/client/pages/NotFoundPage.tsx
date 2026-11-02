import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-24 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-sm text-ink-2">It may have been removed, or you may not have access.</p>
      <Link to="/" className="text-sm font-medium underline">
        Go home
      </Link>
    </div>
  );
}
