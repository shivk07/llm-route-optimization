import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { Check, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const buttonVariants = cva("ui-button", {
  variants: {
    variant: { default: "ui-primary", outline: "ui-outline", ghost: "ui-ghost" },
    size: { default: "", sm: "ui-sm", icon: "ui-icon" },
  },
  defaultVariants: { variant: "default", size: "default" },
});

export function Button({
  variant,
  size,
  asChild,
  className,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export function Badge({
  className,
  tone = "neutral",
  ...props
}: ComponentProps<"span"> & { tone?: string }) {
  return (
    <span data-slot="badge" className={cn("ui-badge", `tone-${tone}`, className)} {...props} />
  );
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
  className?: string;
  trigger?: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content className={cn("dialog-content", className)}>
          <DialogPrimitive.Title className="dialog-title">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="dialog-description">
            {description}
          </DialogPrimitive.Description>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" className="dialog-close" aria-label="Close dialog">
              <X size={17} />
            </Button>
          </DialogPrimitive.Close>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Menu({
  trigger,
  label,
  align = "end",
  children,
}: {
  trigger: ReactNode;
  label?: string;
  align?: "start" | "center" | "end";
  children: ReactNode;
}) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          className="menu-content"
          align={align}
          sideOffset={7}
          collisionPadding={10}
        >
          {label && <Dropdown.Label className="menu-label">{label}</Dropdown.Label>}
          {children}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function MenuItem({
  children,
  onSelect,
  checked,
  disabled,
}: {
  children: ReactNode;
  onSelect?: () => void;
  checked?: boolean;
  disabled?: boolean;
}) {
  if (checked !== undefined)
    return (
      <Dropdown.CheckboxItem
        className="menu-item"
        checked={checked}
        onSelect={onSelect}
        disabled={disabled}
      >
        {children}
        <Dropdown.ItemIndicator className="menu-check">
          <Check size={14} />
        </Dropdown.ItemIndicator>
      </Dropdown.CheckboxItem>
    );
  return (
    <Dropdown.Item className="menu-item" onSelect={onSelect} disabled={disabled}>
      {children}
    </Dropdown.Item>
  );
}

export const MenuSeparator = () => <Dropdown.Separator className="menu-separator" />;
