/** Signed-out, 404 and "Something jammed" (design 3.5, 6.8). */
import { SUITE_NAME } from "@workspace/accounts/apps";
import { useId } from "react";
import { useRouteError, useSearchParams } from "react-router";
import { AuthCard, AuthLayout, CardTitle, homeHref } from "../components/layout";
import { Icon } from "../components/ui";
import { useDocumentTitle } from "../hooks";

export function SignedOutPage() {
  const [params] = useSearchParams();
  const everywhere = params.get("everywhere") === "1";
  const titleId = useId();
  const title = everywhere ? "Signed out everywhere" : "You're signed out";
  useDocumentTitle(title);
  return (
    <AuthLayout>
      <AuthCard pull={false} labelledBy={titleId}>
        <div className="dd-card-head">
          <Icon name="circle-check" className="dd-status-icon" />
          <CardTitle id={titleId}>{title}</CardTitle>
          <p className="dd-lede">
            {everywhere
              ? "Every session on every device has ended. It can take a moment for open tabs to notice."
              : `You're signed out of ${SUITE_NAME} and its tools on this device.`}
          </p>
        </div>
        <div className="dd-row">
          <a className="dd-btn dd-btn--primary" href="/login">
            Sign in again
          </a>
          <a className="dd-btn dd-btn--plain" href={homeHref()}>
            Home
          </a>
        </div>
      </AuthCard>
    </AuthLayout>
  );
}

export function NotFoundPage() {
  useDocumentTitle("Nothing in this compartment");
  return (
    <AuthLayout>
      <div className="dd-handoff">
        <div className="dd-empty-slot" aria-hidden="true">
          EMPTY
        </div>
        <h1 className="dd-title">Nothing in this compartment</h1>
        <p className="dd-lede">There's no page at this address.</p>
        <a className="dd-btn dd-btn--primary" href={homeHref()}>
          Back to the drawer
        </a>
      </div>
    </AuthLayout>
  );
}

/** The router's error boundary: a render error or a failed lazy chunk. */
export function ErrorPage() {
  const error = useRouteError();
  if (error) console.error(error);
  useDocumentTitle("Something jammed");
  return (
    <AuthLayout>
      <AuthCard pull={false}>
        <div className="dd-card-head">
          <Icon name="triangle-exclamation" className="dd-status-icon dd-status-icon--danger" />
          <CardTitle>Something jammed</CardTitle>
          <p className="dd-lede">That's on us. Try again in a moment.</p>
        </div>
        <button
          type="button"
          className="dd-btn dd-btn--primary"
          onClick={() => window.location.reload()}
        >
          <Icon name="rotate-right" />
          Reload
        </button>
      </AuthCard>
    </AuthLayout>
  );
}
