import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

// Adapted from shadcn/ui's Button, with kotoba's shared button styles.
export const buttonVariants = cva("btn", {
  variants: {
    variant: { default: "primary", outline: "secondary", destructive: "danger" },
  },
  defaultVariants: { variant: "default" },
});

export function Button({
  className,
  variant,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return <button data-slot="button" className={cn(buttonVariants({ variant }), className)} {...props} />;
}
