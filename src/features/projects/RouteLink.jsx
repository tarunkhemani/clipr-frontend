import { mayLeave } from "../../leaving.js";
import { navigateProject } from "../../projectRoutes.js";

export function RouteLink({ href, children, onClick, ...props }) {
  return <a href={href} {...props} onClick={event => {
    onClick?.(event);
    if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (mayLeave()) navigateProject(href);
    }
  }}>{children}</a>;
}
