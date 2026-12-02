import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { paths } from "../paths";

/** Last-resort error screen. Calm, and never loses the way back. */
export function RouteError() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  // A new deploy can remove the chunk a lazy route needs: reload once.
  const staleChunk =
    error instanceof TypeError &&
    /dynamically imported module|Importing a module/i.test(error.message);
  return (
    <div className="sg-boot">
      <div className="sg-column wa-stack wa-gap-l">
        <h1 className="wa-heading-xl">{notFound ? "Nothing here" : "Something went wrong"}</h1>
        <p>
          {staleChunk
            ? "Sandglass was updated. Reload to get the new version."
            : notFound
              ? "This page doesn't exist, or it has moved."
              : "Your punches are safe. Try again in a moment."}
        </p>
        <div className="wa-cluster wa-gap-s">
          <wa-button variant="brand" onClick={() => window.location.reload()}>
            Reload
          </wa-button>
          <Link to={paths.now()}>Go to Now</Link>
        </div>
      </div>
    </div>
  );
}
