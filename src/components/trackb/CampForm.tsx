import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/trackb/ui";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { createCamp } from "@/lib/trackb/queries";
import type { HealthCamp } from "@/lib/trackb/types";

const EMPTY = { name: "", code: "", location: "", heldOn: "" };

/** Camp creation: name, code, location and date (spec §5.4). */
export function CampForm({
  onCreated,
  disabled,
}: {
  onCreated?: (camp: HealthCamp) => void;
  disabled?: boolean;
}) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<
    Partial<Record<keyof typeof EMPTY, string>>
  >({});
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: () => createCamp(form),
    onSuccess: async (camp) => {
      toast.success(`Camp ${camp.code} created`);
      setForm(EMPTY);
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
      onCreated?.(camp);
    },
    onError: (e) =>
      toast.error("Camp not created", { description: errorMessage(e) }),
  });

  function validate() {
    const next: typeof errors = {};
    if (!form.name.trim()) next.name = "Enter a camp name.";
    if (!/^[A-Za-z0-9-]{3,12}$/.test(form.code.trim()))
      next.code = "3–12 letters, numbers or dashes.";
    if (!form.location.trim()) next.location = "Enter a location.";
    if (!form.heldOn) next.heldOn = "Choose a date.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  const set =
    (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value }));

  const err = (k: keyof typeof EMPTY) =>
    errors[k] ? (
      <p id={`camp-${k}-err`} className="text-xs text-destructive">
        {errors[k]}
      </p>
    ) : null;

  return (
    <form
      noValidate
      className="grid gap-4 p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (validate()) create.mutate();
      }}
    >
      <Field label="Camp name" htmlFor="camp-name">
        <Input
          id="camp-name"
          value={form.name}
          onChange={set("name")}
          aria-invalid={Boolean(errors.name)}
          aria-describedby="camp-name-err"
        />
        {err("name")}
      </Field>
      <Field
        label="Camp code"
        htmlFor="camp-code"
        hint="Used on booking links, e.g. RIV-1121"
      >
        <Input
          id="camp-code"
          value={form.code}
          onChange={set("code")}
          className="uppercase"
          aria-invalid={Boolean(errors.code)}
          aria-describedby="camp-code-err"
        />
        {err("code")}
      </Field>
      <Field label="Location" htmlFor="camp-location">
        <Input
          id="camp-location"
          value={form.location}
          onChange={set("location")}
          aria-invalid={Boolean(errors.location)}
          aria-describedby="camp-location-err"
        />
        {err("location")}
      </Field>
      <Field label="Date" htmlFor="camp-date">
        <Input
          id="camp-date"
          type="date"
          value={form.heldOn}
          onChange={set("heldOn")}
          aria-invalid={Boolean(errors.heldOn)}
          aria-describedby="camp-heldOn-err"
        />
        {err("heldOn")}
      </Field>
      <div className="sm:col-span-2 flex justify-end">
        <Button
          type="submit"
          variant="gold"
          disabled={disabled || create.isPending}
        >
          <Plus /> {create.isPending ? "Creating…" : "Create camp"}
        </Button>
      </div>
    </form>
  );
}
