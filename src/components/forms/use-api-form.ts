"use client";

import { useForm, type DefaultValues, type FieldValues, type Path, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { ApiError, errorMessage } from "@/lib/api/client";

/**
 * react-hook-form + zod, wired to our API error format:
 *   * the same zod schema validates in the browser (instant feedback) and on the server (authority)
 *   * server field errors (422) are shown under the matching inputs
 *   * other errors become a toast
 */
export function useApiForm<TSchema extends z.ZodType<FieldValues, FieldValues>>(
  schema: TSchema,
  defaultValues: DefaultValues<z.input<TSchema>>,
) {
  const form = useForm<z.input<TSchema>, unknown, z.output<TSchema>>({
    resolver: zodResolver(schema) as unknown as Resolver<z.input<TSchema>, unknown, z.output<TSchema>>,
    defaultValues,
    mode: "onTouched",
  });

  /** Wraps a submit function: maps ApiError field errors onto the form, toasts the rest. */
  function submit(fn: (values: z.output<TSchema>) => Promise<void>) {
    return form.handleSubmit(async (values) => {
      try {
        await fn(values);
      } catch (error) {
        if (error instanceof ApiError && Object.keys(error.fieldErrors).length) {
          for (const [field, messages] of Object.entries(error.fieldErrors)) {
            form.setError(field as Path<z.input<TSchema>>, { type: "server", message: messages[0] });
          }
        } else {
          toast.error(errorMessage(error));
        }
      }
    });
  }

  return { form, submit };
}
