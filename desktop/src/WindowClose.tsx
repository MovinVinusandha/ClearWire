import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon } from "./AppTree";

export function WindowClose({ name, onError }: { name: string; onError: (message: string) => void }) {
  const label = `Close ${name} Window`;
  return (
    <button type="button" className="icon-button window-close" title={label} aria-label={label}
      onClick={() => {
        void getCurrentWindow().close().catch(() => onError(`Could not close the ${name} window. Try again.`));
      }}>
      <Icon name="close" />
    </button>
  );
}
