import { useId, useRef, type ReactNode } from "react";
import { Dialog as RadixDialog, ToggleGroup } from "radix-ui";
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
  headerActions,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  children: ReactNode;
  headerActions?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
}) {
  const returnFocus = useRef(document.activeElement as HTMLElement | null);
  const descriptionId = useId();
  return (
    <RadixDialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <RadixDialog.Overlay className="modal-overlay graphite-overlay" />
      <RadixDialog.Content
        className={`dialog ${wide ? "wide" : ""} ${className}`}
        aria-describedby={subtitle ? descriptionId : undefined}
        onEscapeKeyDown={event => { if ((event.target as Element | null)?.closest?.("[data-escape-cancels-edit]")) event.preventDefault(); }}
        onCloseAutoFocus={event => { event.preventDefault(); if (returnFocus.current?.isConnected) returnFocus.current.focus(); }}
      >
        <header>
          <Icon size={16} />
          <div>
            <RadixDialog.Title asChild><h2>{title}</h2></RadixDialog.Title>
            {subtitle && <RadixDialog.Description asChild id={descriptionId}><p>{subtitle}</p></RadixDialog.Description>}
          </div>
          {headerActions && <span className="dialog-header-actions">{headerActions}</span>}
          <IconButton icon={X} label={t("关闭")} onClick={onClose} />
        </header>
        {children}
      </RadixDialog.Content>
    </RadixDialog.Root>
  );
}

export function SegmentedControl<T extends string>({ value, onChange, label, options, disabled, className = "" }: {
  value: T; onChange: (value: T) => void; label: string; disabled?: boolean; className?: string;
  options: { value: T; label: ReactNode; title?: string }[];
}) {
  return <ToggleGroup.Root type="single" value={value} disabled={disabled} aria-label={label}
    className={`segmented graphite-segmented ${className}`} onValueChange={next => { if (next) onChange(next as T); }}>
    {options.map(option => <ToggleGroup.Item key={option.value} value={option.value} title={option.title}
      className={option.value === value ? "selected" : ""}>{option.label}</ToggleGroup.Item>)}
  </ToggleGroup.Root>;
}
