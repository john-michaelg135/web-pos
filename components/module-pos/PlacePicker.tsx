"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Place { code: string; name: string }

export function PlacePicker({ places, value, onValueChange, placeholder, disabled, invalid, className }: {
  places: Place[];
  value: string;
  onValueChange: (code: string) => void;
  placeholder: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const list = useId();
  const [query, setQuery] = useState<string | null>(null);
  const selected = places.find(place => place.code === value);
  return (
    <>
      <Input list={list} aria-label={placeholder} placeholder={placeholder} disabled={disabled}
        aria-invalid={invalid} autoComplete="off" value={query ?? selected?.name ?? ""}
        className={cn("w-full bg-background rounded-xl h-10 border-border text-sm font-semibold", invalid && "border-destructive", className)}
        onFocus={event => event.currentTarget.select()}
        onBlur={() => setQuery(null)}
        onChange={event => {
          const text = event.target.value;
          setQuery(text);
          const match = places.find(place => place.name.toLowerCase() === text.trim().toLowerCase());
          if (match && match.code !== value) onValueChange(match.code);
        }}
      />
      <datalist id={list}>{places.map(place => <option key={place.code} value={place.name} />)}</datalist>
    </>
  );
}
