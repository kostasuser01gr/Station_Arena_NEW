import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon } from "../design-system/Icon";

export function Button({ children, variant = "primary", icon, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger"; icon?: string }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{icon && <Icon name={icon} size={18}/>}<span>{children}</span></button>;
}

export function Progress({ value, label, tone = "mint" }: { value: number; label?: string; tone?: "mint" | "amber" | "blue" }) {
  return <div className="progress-wrap" aria-label={label} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><div className="progress-track"><span className={`progress-fill ${tone}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }}/></div>{label && <span className="progress-label">{label}</span>}</div>;
}

export function EmptyState({ icon = "learn", title, body, action }: { icon?: string; title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name={icon} size={24}/></span><h3>{title}</h3><p>{body}</p>{action}</div>;
}

export function DemoBadge({ locale }: { locale: "el" | "en" }) {
  return <span className="demo-badge">{locale === "el" ? "ΥΠΟΨΗΦΙΑ ΕΚΔΟΣΗ" : "RELEASE CANDIDATE"}</span>;
}
