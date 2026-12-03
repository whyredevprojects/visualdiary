import type { Tool } from "../../shared/tools";

/** A tool's mark (20 px) and name in a neutral chip. Registry values only. */
export function ToolChip({ tool, href }: { tool: Tool; href?: string }) {
  const body = (
    <>
      <span className={tool.id === "poker" ? "dd-chip__mark dd-slot--plate" : "dd-chip__mark"}>
        <img src={tool.mark} alt="" width={20} height={20} />
      </span>
      {tool.name}
    </>
  );
  return href ? (
    <a className="dd-chip" href={href}>
      {body}
    </a>
  ) : (
    <span className="dd-chip">{body}</span>
  );
}
