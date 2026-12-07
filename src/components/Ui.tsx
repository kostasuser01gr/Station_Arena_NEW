import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon } from "../design-system/Icon";

export function Button({ children, variant = "primary", icon, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger"; icon?: string }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{icon && <Icon name={icon} size={18}/>}<span>{children}</span></button>;
}

export function Progress({ value, name, label, valueText, tone = "mint" }: { value: number; name: string; label?: string; valueText?: string; tone?: "mint" | "amber" | "blue" }) {
  const percent = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  return <div className="progress-wrap" aria-label={name} role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-valuetext={valueText}><div className="progress-track"><span className={`progress-fill ${tone}`} style={{ width: `${percent}%` }}/></div>{label && <span className="progress-label">{label}</span>}</div>;
}

export function EmptyState({ icon = "learn", title, body, action }: { icon?: string; title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name={icon} size={24}/></span><h3>{title}</h3><p>{body}</p>{action}</div>;
}
