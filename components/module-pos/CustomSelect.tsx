"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";

/** Marks the portalled menu, so a modal dialog can let clicks on it through (see isCustomSelectMenu). */
const MENU_ATTRIBUTE = "data-custom-select-menu";

/** True for an event target inside an open CustomSelect menu (it renders outside any dialog). */
export function isCustomSelectMenu(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest(`[${MENU_ATTRIBUTE}]`);
}

export interface CustomSelectOption {
  value: string;
  label: React.ReactNode;
  /** Shown in the list but can't be picked. */
  disabled?: boolean;
}

export interface CustomSelectProps extends Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "id" | "aria-label" | "aria-invalid" | "aria-describedby"> {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  disabled?: boolean;
  compact?: boolean;
  style?: React.CSSProperties;
  className?: string;
  placeholder?: string;
  /** Size the trigger to the longest option, so picking a shorter one doesn't move what's beside it. */
  fitLongest?: boolean;
}

export function CustomSelect({
  value,
  onChange,
  options,
  disabled = false,
  compact = false,
  style = {},
  className = "",
  placeholder = "Select...",
  fitLongest = false,
  ...triggerProps
}: CustomSelectProps) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const text = dark ? "#f9fafb" : "#111827";
  const cardBg = dark ? "#1a2231" : "#ffffff";
  const border = dark ? "#2d3748" : "#e4e7ec";
  const primary = "#465fff";
  const muted = dark ? "#8899aa" : "#667085";

  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const calculatePosition = useCallback(() => {
    if (!buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const dropdownHeight = Math.min(options.length * 40 + 8, 250);

    // Open above if not enough space below but enough above
    const openAbove = spaceBelow < dropdownHeight && spaceAbove > dropdownHeight;

    setMenuPos({
      left: rect.left,
      width: rect.width,
      ...(openAbove
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
    });
  }, [options.length]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (dropdownRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setIsOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Keep the portalled menu aligned while open (scroll/resize).
  useEffect(() => {
    if (!isOpen) return;
    const reposition = () => calculatePosition();
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [isOpen, calculatePosition]);

  const handleToggle = () => {
    if (disabled) return;
    if (!isOpen) {
      calculatePosition();
    }
    setIsOpen(!isOpen);
  };

  const selectedOption = options.find((opt) => opt.value === value);

  // Keyboard, as on a native select: arrows step through the choices (the menu is outside a
  // dialog's focus trap, so its rows can't be tabbed to); Escape closes the menu.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      setIsOpen(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const enabled = options.filter((opt) => !opt.disabled);
    if (enabled.length === 0) return;
    const at = enabled.findIndex((opt) => opt.value === value);
    const next = event.key === "ArrowDown"
      ? enabled[at < 0 ? 0 : Math.min(at + 1, enabled.length - 1)]
      : enabled[at < 0 ? enabled.length - 1 : Math.max(at - 1, 0)];
    if (next.value !== value) onChange(next.value);
  };

  return (
    <div ref={dropdownRef} style={{ position: "relative", width: compact ? "max-content" : "100%", minWidth: compact ? 0 : 180, ...style }} className={className}>
      <button
        {...triggerProps}
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={compact ? "inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-input px-3 text-xs font-semibold text-foreground disabled:opacity-60" : undefined}
        style={compact ? undefined : {
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          width: "100%",
          padding: "8px 12px",
          borderRadius: 10,
          background: dark ? "#1a2231" : "#ffffff",
          border: `1px solid ${border}`,
          color: disabled ? muted : text,
          fontSize: 13,
          fontWeight: 600,
          cursor: disabled ? "not-allowed" : "pointer",
          opacity: disabled ? 0.6 : 1,
        }}
      >
        {fitLongest ? (
          // Every label sits in the same cell, hidden but for the chosen one, so the cell is as wide as the longest.
          <span style={{ flex: 1, minWidth: 0, display: "grid", textAlign: "left" }}>
            {options.map((opt) => (
              <span key={opt.value} aria-hidden style={{ gridArea: "1 / 1", visibility: "hidden", whiteSpace: "nowrap" }}>
                {opt.label}
              </span>
            ))}
            <span style={{ gridArea: "1 / 1", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {selectedOption ? selectedOption.label : placeholder}
            </span>
          </span>
        ) : (
          <span style={{ flex: 1, minWidth: 0, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        )}
        <ChevronDown
          className={compact ? "text-muted-foreground" : undefined}
          style={{
            width: 16,
            height: 16,
            color: compact ? undefined : muted,
            flexShrink: 0,
            transition: "transform 0.2s",
            transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
          }}
        />
      </button>

      {isOpen && !disabled && menuPos && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          {...{ [MENU_ATTRIBUTE]: "" }}
          style={{
            // A modal dialog turns off pointer events outside itself; the menu sits outside it.
            pointerEvents: "auto",
            position: "fixed",
            left: menuPos.left,
            width: menuPos.width,
            minWidth: compact ? "max-content" : undefined,
            ...(menuPos.top !== undefined ? { top: menuPos.top } : {}),
            ...(menuPos.bottom !== undefined ? { bottom: menuPos.bottom } : {}),
            background: cardBg,
            border: `1px solid ${border}`,
            borderRadius: 12,
            boxShadow: "0 10px 25px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.05)",
            zIndex: 100001,
            overflow: "hidden",
            maxHeight: 250,
            overflowY: "auto",
            padding: 4,
          }}
          className="custom-scrollbar"
        >
          {/* Selected row: light brand tint with the check on the right; others tint grey on hover. */}
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={opt.disabled}
                aria-disabled={opt.disabled || undefined}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={isSelected ? "bg-primary/10" : opt.disabled ? "bg-transparent" : "bg-transparent hover:bg-muted"}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 8,
                  textAlign: "left",
                  color: text,
                  opacity: opt.disabled ? 0.5 : 1,
                  border: "none",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: opt.disabled ? "not-allowed" : "pointer",
                  transition: "background 0.15s",
                }}
              >
                <span style={{ minWidth: 0 }}>{opt.label}</span>
                {isSelected && (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-primary"
                    style={{ flexShrink: 0 }}
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}
