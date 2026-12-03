import type { CSSProperties } from "react";
import { TOOLS, type Tool } from "../../shared/tools";

/**
 * The tray (design.md §5.3): a recessed panel divided into compartments,
 * one per tool, plus an empty one. Each compartment is a single link to the
 * tool's own landing page; the tool decides whether sign-in is needed.
 */
export function Tray({ tools = TOOLS }: { tools?: readonly Tool[] }) {
  return (
    <ul className="dd-tray">
      {tools.map((tool, index) => (
        <Compartment key={tool.id} tool={tool} index={index} />
      ))}
      <li className="dd-compartment dd-compartment--empty" aria-hidden="true">
        <span className="dd-label">Room for more</span>
      </li>
    </ul>
  );
}

type ToolStyle = CSSProperties & Record<`--${string}`, string | number>;

function Compartment({ tool, index }: { tool: Tool; index: number }) {
  const style: ToolStyle = {
    "--dd-tool": tool.color,
    "--dd-tool-text-light": tool.textLight,
    "--dd-tool-text-dark": tool.textDark,
    "--dd-i": index,
  };
  const noteId = tool.note ? `dd-note-${tool.id}` : undefined;
  return (
    <li className="dd-compartment" style={style}>
      <a
        className="dd-compartment__link"
        href={tool.origin}
        aria-label={`${tool.name}. ${tool.blurb}`}
        aria-describedby={noteId}
      >
        <span className="dd-tab dd-label" aria-hidden="true">
          {tool.label}
        </span>
        <span className={tool.id === "poker" ? "dd-slot dd-slot--plate" : "dd-slot"}>
          <img src={tool.mark} alt="" width={48} height={48} />
        </span>
        <h3 className="dd-compartment__name">{tool.name}</h3>
        <p className="dd-compartment__blurb">{tool.blurb}</p>
        {tool.note ? (
          <p className="dd-compartment__note" id={noteId}>
            {tool.note}
          </p>
        ) : null}
        <span className="dd-compartment__open" aria-hidden="true">
          Open <wa-icon name="arrow-right"></wa-icon>
        </span>
      </a>
    </li>
  );
}
