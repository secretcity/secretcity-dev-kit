import { Button as KumoButton, type ButtonProps } from "@cloudflare/kumo";

/** Props for the `secretcity.dev` primary-action button built on Kumo. */
export type BrandButtonProps = ButtonProps;

/** Renders a Kumo button with the `secretcity.dev` primary-action default. */
export function BrandButton({ type = "button", variant = "primary", ...props }: BrandButtonProps) {
  return <KumoButton type={type} variant={variant} {...props} />;
}
