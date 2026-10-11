import type { ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";
import { t } from "../i18n";

export function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  active = false,
  className = "",
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      className={`icon-button ${active ? "active" : ""} ${className}`}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={17} />
    </button>
  );
}

export function Dialog({
  title,
  className = "",
  subtitle,
  icon: Icon,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
}) {
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        className={`dialog ${wide ? "wide" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <Icon size={27} />
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton icon={X} label={t("关闭")} onClick={onClose} />
        </header>
        {children}
      </section>
    </div>
  );
}
