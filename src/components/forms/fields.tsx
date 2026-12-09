"use client";

import { Controller, type Control, type FieldValues, type Path } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MoneyInput } from "./money-input";
import { DatePicker } from "./date-picker";

/**
 * Form fields bound to react-hook-form. Each one renders label, control, help text and
 * validation error the same way everywhere, with aria-invalid for screen readers.
 */
type BaseProps<T extends FieldValues> = {
  control: Control<T>;
  name: Path<T>;
  label: string;
  description?: string;
  disabled?: boolean;
};

export function TextField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  type = "text",
  placeholder,
  autoComplete,
  autoFocus,
  inputMode,
}: BaseProps<T> & {
  type?: "text" | "email" | "password" | "tel" | "number";
  placeholder?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <Input
            id={name}
            type={type}
            placeholder={placeholder}
            autoComplete={autoComplete}
            autoFocus={autoFocus}
            inputMode={inputMode}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
            {...field}
            value={field.value ?? ""}
            onChange={(e) =>
              field.onChange(type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)
            }
          />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

/** A calendar day (YYYY-MM-DD) chosen from a calendar. `clearable` for optional dates. */
export function DateField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  min,
  max,
  today,
  clearable,
  placeholder,
}: BaseProps<T> & { min?: string; max?: string; today?: string; clearable?: boolean; placeholder?: string }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <DatePicker
            id={name}
            value={field.value ?? ""}
            onChange={field.onChange}
            onBlur={field.onBlur}
            min={min}
            max={max}
            today={today}
            clearable={clearable}
            placeholder={placeholder}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
          />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

export function TextareaField<T extends FieldValues>({ control, name, label, description, disabled, rows = 3 }: BaseProps<T> & { rows?: number }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <Textarea id={name} rows={rows} disabled={disabled} aria-invalid={fieldState.invalid} {...field} value={field.value ?? ""} />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

export function SelectField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  options,
  placeholder = "Select…",
  labelAction,
}: BaseProps<T> & { options: { value: string; label: string }[]; placeholder?: string; labelAction?: React.ReactNode }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined}>
          {labelAction ? (
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor={name}>{label}</FieldLabel>
              {labelAction}
            </div>
          ) : (
            <FieldLabel htmlFor={name}>{label}</FieldLabel>
          )}
          <Select value={field.value ?? ""} onValueChange={field.onChange} disabled={disabled}>
            <SelectTrigger id={name} aria-invalid={fieldState.invalid} className="w-full" onBlur={field.onBlur}>
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

export function SwitchField<T extends FieldValues>({ control, name, label, description, disabled }: BaseProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field orientation="horizontal" data-invalid={fieldState.invalid || undefined}>
          <Switch id={name} checked={!!field.value} onCheckedChange={field.onChange} disabled={disabled} />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor={name}>{label}</FieldLabel>
            {description && <FieldDescription>{description}</FieldDescription>}
          </div>
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

/** An amount: shown as "12,345.50", stored in the form as "12345.50". */
export function MoneyField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  placeholder = "0.00",
  autoFocus,
}: BaseProps<T> & { placeholder?: string; autoFocus?: boolean }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <MoneyInput
            id={name}
            name={field.name}
            ref={field.ref}
            placeholder={placeholder}
            autoFocus={autoFocus}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
            value={field.value as string | null | undefined}
            onValueChange={field.onChange}
            onBlur={field.onBlur}
          />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}
