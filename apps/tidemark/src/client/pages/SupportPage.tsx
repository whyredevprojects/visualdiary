import { useNavigate } from "react-router";
import { SupportCard } from "../components/coach";
import { FocusLayout } from "../components/Shell";

/** The static "Need to talk to someone?" page, available with or without the coach. */
export function SupportPage() {
  const navigate = useNavigate();
  return (
    <FocusLayout label="Need to talk to someone?" onClose={() => navigate(-1)}>
      <div className="tm-write-column wa-stack wa-gap-l">
        <h1 className="tm-prompt">Need to talk to someone?</h1>
        <SupportCard standalone />
      </div>
    </FocusLayout>
  );
}
