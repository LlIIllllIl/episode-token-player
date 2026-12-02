import type { ButtonHTMLAttributes, ComponentChildren } from "preact";

export type ButtonVariant = "default" | "primary" | "foil" | "ghost" | "quiet" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
  block?: boolean;
  loading?: boolean;
  children?: ComponentChildren;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  default: "",
  primary: "btn-primary",
  foil: "btn-foil",
  ghost: "btn-ghost",
  quiet: "btn-quiet",
  danger: "btn-danger",
};

export function Button({
  variant = "default",
  size = "md",
  block = false,
  loading = false,
  class: className,
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  const classes = [
    "btn",
    VARIANT_CLASS[variant],
    size === "sm" ? "btn-sm" : "",
    block ? "btn-block" : "",
    className || "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      {...rest}
      type={type}
      class={classes}
      disabled={disabled || loading}
      aria-busy={loading ? "true" : undefined}
    >
      {loading ? <span class="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
